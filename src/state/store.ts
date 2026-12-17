// App state: the frame being graded, its grade with undo/redo, and UI toggles. A tiny external store
// used through useSyncExternalStore, no state library. One gesture (a whole drag) is one undo step.
//
// Grading is local: the controls change the grade here and the viewer shows it on the frame; nothing
// reaches Resolve until push(). Each clip keeps its own grade and history on the tablet, so going back
// to a clip's frame picks up where you were, pushed or not.
import { useSyncExternalStore } from 'react';
import { defaultGrade, type Grade } from '../shared/grade';
import type { ClipGrade, ControlChange, FrameInfo, Session } from '../shared/protocol';
import type { Bridge, PushResult } from '../bridge/bridge';

export type ScopeId = 'parade' | 'waveform' | 'vector' | 'histogram';

export interface Settings {
  haptics: boolean;
  /** Multiplier on all drag sensitivities. */
  sensitivity: number;
  /** Fraction of normal speed while Precision is on. */
  precisionFactor: number;
}

export interface State {
  grade: Grade;
  past: Grade[];
  future: Grade[];
  precision: boolean;
  /** Show the frame without the tablet's grade. */
  before: boolean;
  /** The frame in the viewer. */
  frame: FrameInfo | null;
  /** A frame being downloaded, with progress 0..1. */
  loading: { info: FrameInfo; progress: number } | null;
  /** What Color Page last pushed to the frame's clip (null: nothing yet). */
  pushed: ClipGrade | null;
  pushing: boolean;
  /** Resolve is exporting a frame. */
  capturing: boolean;
  scopes: [ScopeId, ScopeId];
  settings: Settings;
  /** Short-lived label for the toast ("Lift reset", "Undo"...). */
  toast: { id: number; text: string; error?: boolean } | null;
}

const HISTORY_LIMIT = 200;

let state: State = {
  grade: defaultGrade(),
  past: [],
  future: [],
  precision: false,
  before: false,
  frame: null,
  loading: null,
  pushed: null,
  pushing: false,
  capturing: false,
  scopes: ['parade', 'vector'],
  settings: { haptics: true, sensitivity: 1, precisionFactor: 0.2 },
  toast: null,
};

const listeners = new Set<() => void>();
let bridge: Bridge | null = null;
let gestureStart: Grade | null = null;
let openGestures = 0; // several fingers can drag several controls at once
let toastId = 0;
/** Per clip: the grade and history the tablet had when it moved to another clip's frame. */
const memory = new Map<string, Pick<State, 'grade' | 'past' | 'future'> & { dirty: boolean }>();
/** Clips whose grade came back from saved work (after a reload), not yet shown. */
const restored = new Set<string>();

function emit() { for (const l of listeners) l(); }
function set(patch: Partial<State>) { state = { ...state, ...patch }; emit(); }

export const store = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  attachBridge(b: Bridge) { bridge = b; },
};

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(state));
}

const pushHistory = (prev: Grade) => [...state.past, prev].slice(-HISTORY_LIMIT);

export function toast(text: string) { set({ toast: { id: ++toastId, text } }); }
export function errorToast(text: string) { set({ toast: { id: ++toastId, text, error: true } }); }

// ---- Grade <-> what reaches Resolve -----------------------------------------------------------------

export function clipGradeOf(g: Grade): ClipGrade {
  const { lift, gamma, gain, offset } = g.wheels;
  return { wheels: { lift, gamma, gain, offset }, saturation: g.params.saturation };
}

export function gradeFromClip(c: ClipGrade | null): Grade {
  const g = defaultGrade();
  if (!c) return g;
  return { ...g, wheels: { ...g.wheels, ...c.wheels }, params: { ...g.params, saturation: c.saturation } };
}

const sameGrade = (a: ClipGrade, b: ClipGrade) => JSON.stringify(a) === JSON.stringify(b);

/** The tablet's grade differs from what is in Resolve (what was pushed, or nothing). */
export const isDirty = (s: State) => !!s.frame && !sameGrade(clipGradeOf(s.grade), clipGradeOf(gradeFromClip(s.pushed)));

// ---- Gestures --------------------------------------------------------------------------------------

/** Start of a drag: remembers the grade so the whole drag (or overlapping drags) undoes in one step. */
export function beginGesture() {
  if (openGestures++ === 0) gestureStart = state.grade;
}

/** A live change during a drag (or a one-off change when no gesture is open). */
export function updateGrade(_change: ControlChange, recipe: (g: Grade) => Grade) {
  const next = recipe(state.grade);
  if (gestureStart) set({ grade: next });
  else set({ grade: next, past: pushHistory(state.grade), future: [] });
}

export function endGesture() {
  if (openGestures === 0 || --openGestures > 0) return;
  const start = gestureStart;
  gestureStart = null;
  if (start && start !== state.grade) set({ past: pushHistory(start), future: [] });
}

// ---- Whole-grade actions ---------------------------------------------------------------------------

export function undo() {
  const prev = state.past.at(-1);
  if (!prev) return;
  set({ grade: prev, past: state.past.slice(0, -1), future: [state.grade, ...state.future] });
  toast('Undo');
}

export function redo() {
  const next = state.future[0];
  if (!next) return;
  set({ grade: next, past: pushHistory(state.grade), future: state.future.slice(1) });
  toast('Redo');
}

/** Replace part of the grade as one undo step (resets, numeric entry). */
export function commitGrade(recipe: (g: Grade) => Grade, label?: string) {
  const next = recipe(state.grade);
  set({ grade: next, past: pushHistory(state.grade), future: [] });
  if (label) toast(label);
}

export function resetAll() { commitGrade(() => defaultGrade(), 'Grade reset'); }

/** Back to what is in Resolve for this clip (the last push, or neutral). */
export function revertToPushed() { commitGrade(() => gradeFromClip(state.pushed), 'Back to the grade in Resolve'); }

// ---- Frames and Resolve ----------------------------------------------------------------------------

/** The companion's session: the frame it has for the tablet, what was pushed to that clip. */
export function applySession(s: Session) {
  const patch: Partial<State> = { capturing: s.capturing };
  if (state.frame && s.frame?.clipId === state.frame.clipId) patch.pushed = s.pushed;
  set(patch);
}

export function setLoading(info: FrameInfo | null, progress = 0) { set({ loading: info ? { info, progress } : null }); }

/** A new frame is in the viewer. Another clip's frame brings that clip's grade: what the tablet had for
 *  it before, else what was pushed to it, else neutral. Another frame of the same clip keeps the grade. */
export function showFrame(info: FrameInfo, pushed: ClipGrade | null) {
  const prev = state.frame;
  const sameClip = prev?.clipId === info.clipId;
  if (prev && !sameClip) memory.set(prev.clipId, { grade: state.grade, past: state.past, future: state.future, dirty: isDirty(state) });
  const stored = sameClip ? undefined : memory.get(info.clipId);
  const kept = stored ? { grade: stored.grade, past: stored.past, future: stored.future } : null;
  set({
    frame: info, loading: null, pushed, before: false,
    ...(sameClip ? {} : kept ?? { grade: gradeFromClip(pushed), past: [], future: [] }),
  });
  if (kept && restored.delete(info.clipId)) toast('Your unpushed grade for this clip is back');
}

/** Whether the app can be reloaded on another route now (the Android shell moves it to USB, or to a
 *  route that answers when this one died): no drag, push or download under way. Unpushed grades are
 *  not lost by a reload: they are saved first (saveWork) and come back with their clip's frame. */
export function canMove(): boolean {
  if (openGestures > 0 || state.pushing || state.loading) return false;
  saveWork();
  return true;
}

// ---- Unpushed work survives a reload ---------------------------------------------------------------
// The app reloads when the Android shell moves it to another route (each route is its own address,
// so it also has its own localStorage), and when the companion is updated. Unpushed grades, with
// some undo history, are kept outside the page (WorkStore: the shell's storage, or localStorage in a
// browser) and given back when that clip's frame is shown again.

export interface WorkStore { load(): string | null; save(json: string): void }
interface SavedClip { grade: Grade; past: Grade[]; future: Grade[] }
const SAVED_HISTORY = 30, SAVED_CLIPS = 40;
let workStore: WorkStore | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let savedJson = '';

/** Every clip with unpushed changes, the one in the viewer included. */
export function unpushedWork(): Record<string, SavedClip> {
  const out: Record<string, SavedClip> = {};
  const keep = (g: Pick<State, 'grade' | 'past' | 'future'>): SavedClip =>
    ({ grade: g.grade, past: g.past.slice(-SAVED_HISTORY), future: g.future.slice(0, SAVED_HISTORY) });
  for (const [clip, m] of memory) if (m.dirty) out[clip] = keep(m);
  if (state.frame && isDirty(state)) out[state.frame.clipId] = keep(state);
  else if (state.frame) delete out[state.frame.clipId];
  return Object.fromEntries(Object.entries(out).slice(-SAVED_CLIPS));
}

export function saveWork() {
  if (!workStore) return;
  clearTimeout(saveTimer);
  const json = JSON.stringify({ v: 1, clips: unpushedWork() });
  if (json === savedJson) return;
  savedJson = json;
  try { workStore.save(json); } catch { /* storage full or gone: the grade is still on screen */ }
}

/** Restores saved work into the per-clip memory and keeps saving it as it changes. */
export function attachWorkStore(w: WorkStore) {
  workStore = w;
  try {
    const saved = JSON.parse(w.load() || 'null') as { v: number; clips: Record<string, SavedClip> } | null;
    if (saved?.v === 1) {
      for (const [clip, c] of Object.entries(saved.clips)) {
        if (!c?.grade?.wheels || !c.grade.params) continue;
        memory.set(clip, { grade: c.grade, past: c.past ?? [], future: c.future ?? [], dirty: true });
        restored.add(clip);
      }
    }
  } catch { /* nothing usable saved */ }
  let last = state;
  listeners.add(() => {
    if (state.grade === last.grade && state.frame === last.frame && state.pushed === last.pushed) return;
    last = state;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveWork, 400);
  });
  if (typeof document === 'undefined') return; // the tests
  window.addEventListener('pagehide', saveWork);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveWork(); });
}

export function push() {
  const f = state.frame;
  if (!f || !bridge || state.pushing) return;
  if (!bridge.push(f.id, clipGradeOf(state.grade))) { errorToast('Not connected to the PC'); return; }
  set({ pushing: true });
  window.setTimeout(() => { if (state.pushing) { set({ pushing: false }); errorToast('Resolve did not answer the push'); } }, 10_000);
}

export function onPushResult(r: PushResult) {
  set({ pushing: false });
  if (r.ok) toast(`Pushed to ${r.clipName} · node ${r.node}`);
  else errorToast(`Not pushed: ${r.error ?? 'Resolve refused it'}`);
}

// ---- Toggles ---------------------------------------------------------------------------------------

export const togglePrecision = () => { set({ precision: !state.precision }); toast(state.precision ? 'Precision on' : 'Precision off'); };
export const toggleBefore = () => set({ before: !state.before });
export const setScope = (slot: 0 | 1, id: ScopeId) => {
  const scopes: [ScopeId, ScopeId] = [...state.scopes];
  scopes[slot] = id;
  set({ scopes });
};
export const updateSettings = (patch: Partial<Settings>) => set({ settings: { ...state.settings, ...patch } });

/** Drag multiplier for the current mode. */
export function dragScale() {
  const s = state.settings;
  return s.sensitivity * (state.precision ? s.precisionFactor : 1);
}

/** Light haptic tick on Android (navigator.vibrate); silently nothing elsewhere. */
export function haptic(ms = 8) {
  if (!state.settings.haptics || !navigator.userActivation?.hasBeenActive) return; // vibrate needs a prior tap
  try { navigator.vibrate?.(ms); } catch { /* not allowed (e.g. no user gesture yet) */ }
}
