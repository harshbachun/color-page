// App state: the current clip's grade, undo/redo history and UI toggles. A tiny external store used
// through useSyncExternalStore, no state library. One gesture (a whole drag) is one undo step.
// History is per clip: switching clips in Resolve loads that clip's grade and starts a new history.
import { useSyncExternalStore } from 'react';
import { defaultGrade, type Grade } from '../shared/grade';
import { ROUTED_PARAMS, ROUTED_WHEELS, type ControlChange, type Session } from '../shared/protocol';
import type { Bridge, Frame } from '../bridge/bridge';

export type WorkspaceId = 'primaries' | 'scopes';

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
  workspace: WorkspaceId;
  precision: boolean;
  /** Bypass: Color Page's node is switched off in Resolve (the grade is kept). */
  bypass: boolean;
  /** Resolve's thumbnail of the current clip (Color page only). */
  frame: Frame | null;
  /** The clip the grade belongs to (Resolve timeline/item ids). */
  clipId: string | null;
  settings: Settings;
  /** Short-lived label for the toast ("Lift reset", "Undo"...). */
  toast: { id: number; text: string } | null;
}

const HISTORY_LIMIT = 200;

let state: State = {
  grade: defaultGrade(),
  past: [],
  future: [],
  workspace: 'primaries',
  precision: false,
  bypass: false,
  frame: null,
  clipId: null,
  settings: { haptics: true, sensitivity: 1, precisionFactor: 0.2 },
  toast: null,
};

const listeners = new Set<() => void>();
let bridge: Bridge | null = null;
let gestureStart: Grade | null = null;
let openGestures = 0; // several fingers can drag several controls at once
let toastId = 0;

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

// ---- Gestures --------------------------------------------------------------------------------------

/** Start of a drag: remembers the grade so the whole drag (or overlapping drags) undoes in one step. */
export function beginGesture() {
  if (openGestures++ === 0) gestureStart = state.grade;
}

/** A live change during a drag (or a one-off change when no gesture is open). */
export function updateGrade(change: ControlChange, recipe: (g: Grade) => Grade) {
  const next = recipe(state.grade);
  if (gestureStart) {
    set({ grade: next });
    bridge?.send(change, 'update');
  } else {
    set({ grade: next, past: pushHistory(state.grade), future: [] });
    bridge?.send(change, 'end');
  }
}

export function endGesture() {
  if (openGestures === 0 || --openGestures > 0) return;
  const start = gestureStart;
  gestureStart = null;
  if (start && start !== state.grade) set({ past: pushHistory(start), future: [] });
}

// ---- Whole-grade actions ---------------------------------------------------------------------------

/** Sends every wheel and parameter to the bridge (after undo/redo/resets, or when a link starts). */
export function syncGrade() {
  if (!bridge) return;
  const g = state.grade;
  for (const id of ROUTED_WHEELS) bridge.send({ kind: 'wheel', id, value: g.wheels[id] }, 'end');
  for (const id of ROUTED_PARAMS) bridge.send({ kind: 'param', id, value: g.params[id] }, 'end');
}

/** A clip came up in Resolve: show what Color Page wrote there (neutral if nothing yet). */
export function loadSession(s: Session) {
  const g = defaultGrade();
  if (s.grade) {
    g.wheels = { ...g.wheels, ...s.grade.wheels };
    g.params = { ...g.params, saturation: s.grade.saturation };
  }
  const sameClip = s.clipId === state.clipId;
  if (sameClip && s.bypass === state.bypass) return; // e.g. the target node changed: keep history
  set({
    clipId: s.clipId, bypass: s.bypass,
    ...(sameClip ? {} : { grade: g, past: [], future: [], frame: state.frame?.clipId === s.clipId ? state.frame : null }),
  });
}

export function setFrame(f: Frame) { if (f.clipId === state.clipId) set({ frame: f }); }

export function undo() {
  const prev = state.past.at(-1);
  if (!prev) return;
  set({ grade: prev, past: state.past.slice(0, -1), future: [state.grade, ...state.future] });
  syncGrade();
  toast('Undo');
}

export function redo() {
  const next = state.future[0];
  if (!next) return;
  set({ grade: next, past: pushHistory(state.grade), future: state.future.slice(1) });
  syncGrade();
  toast('Redo');
}

/** Replace part of the grade as one undo step (resets, numeric entry). */
export function commitGrade(recipe: (g: Grade) => Grade, label?: string) {
  const next = recipe(state.grade);
  set({ grade: next, past: pushHistory(state.grade), future: [] });
  syncGrade();
  if (label) toast(label);
}

export function resetAll() { commitGrade(() => defaultGrade(), 'Grade reset'); }

export const setWorkspace = (workspace: WorkspaceId) => set({ workspace });
export const togglePrecision = () => { set({ precision: !state.precision }); toast(state.precision ? 'Precision on' : 'Precision off'); };
export const toggleBypass = () => {
  const on = !state.bypass;
  set({ bypass: on });
  bridge?.setBypass(on);
  toast(on ? 'Node switched off in Resolve' : 'Node switched on');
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
