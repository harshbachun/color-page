import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Bridge } from '../bridge/bridge';
import { PreviewThumb, SettingsSheet, Toast, Toolbar, TopBar, WORKSPACES, WorkspaceNav } from '../components/Chrome';
import { NumericPadHost } from '../components/NumericPad';
import { OneTimeCode } from '../components/OneTimeCode';
import { redo, togglePrecision, undo, useStore, type WorkspaceId } from '../state/store';
import { Primaries } from '../workspaces/Primaries';
import { Scopes } from '../workspaces/Scopes';

const VIEWS: Record<WorkspaceId, (p: { bridge: Bridge }) => React.JSX.Element> = { primaries: Primaries, scopes: Scopes };

/** How long the "Connected" capsule stays before the app replaces the pairing screen (as in CodeDeck):
 *  the fuse settles in ~600 ms, then the word gets about half a second to be read. */
const VERIFIED_HOLD_MS = 1100;

// Pairing, CodeDeck's screen and card: one 6-digit field (OneTimeCode) that pairs by itself when the
// sixth digit lands. A right code fuses into a green "Connected", a wrong one shivers and clears.
function PairScreen({ error, verify }: { error?: string; verify: (code: string) => Promise<boolean> }) {
  return (
    <main className="pair">
      <section className="pair-card" aria-labelledby="pair-title">
        <h1 id="pair-title">Pair with Color Page</h1>
        <p className="pair-lead">On the PC, run <b>npm run companion</b>. Type the 6-digit code it shows.</p>
        <OneTimeCode length={6} verify={verify} autoFocus label="6-digit pairing code" okText="Connected" />
        <p className={error ? 'pair-msg error' : 'pair-msg'} role="status" aria-live="polite">{error ?? ''}</p>
        <p className="evidence">The code expires after two minutes. A new one appears in the companion window.</p>
      </section>
    </main>
  );
}

export function App({ bridge }: { bridge: Bridge }) {
  const link = useSyncExternalStore(bridge.subscribe, bridge.status);
  // Keeps the pairing screen up for the "Connected" capsule after a right code.
  const [pairHold, setPairHold] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);
  const verify = async (code: string) => {
    setPairHold(true); // before pairing, so the screen cannot unmount mid-answer
    const ok = await bridge.pair(code);
    window.clearTimeout(holdTimer.current);
    if (ok) holdTimer.current = window.setTimeout(() => setPairHold(false), VERIFIED_HOLD_MS);
    else setPairHold(false);
    return ok;
  };
  const ws = useStore((s) => s.workspace);
  const bypass = useStore((s) => s.bypass);
  const [settings, setSettings] = useState(false);
  // slide direction follows the tab order, like a paged view
  const prev = useRef(ws);
  const idx = (id: WorkspaceId) => WORKSPACES.findIndex((w) => w.id === id);
  const dir = idx(ws) >= idx(prev.current) ? 'fwd' : 'back';
  useEffect(() => { prev.current = ws; }, [ws]);

  // keyboard shortcuts for the PC preview (the tablet has none)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? redo : undo)(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (e.key === 'p' && !e.ctrlKey && !(e.target instanceof HTMLInputElement)) togglePrecision();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  if (!link.paired || pairHold) return <div className="app"><PairScreen error={link.pairError} verify={verify} /></div>;

  const View = VIEWS[ws];
  const r = link.resolve;
  const notReady = link.link !== 'connected' ? { title: link.linkLabel, text: 'Waiting for the Color Page companion on the PC (npm run companion).' }
    : !r.connected ? { title: 'Resolve is not linked', text: r.hint ?? 'In Resolve: Workspace › Scripts › Color Page Link.' }
    : !r.clip ? { title: 'No clip', text: 'Open a timeline in Resolve and select a clip.' }
    : null;
  return (
    <div className={`app app-enter ${bypass ? 'bypassed' : ''} ${notReady ? 'not-ready' : ''}`}>
      <TopBar bridge={bridge} onSettings={() => setSettings(true)} />
      <WorkspaceNav />
      <main className="workspace" key={ws} data-dir={dir}>
        <View bridge={bridge} />
      </main>
      <PreviewThumb bridge={bridge} />
      <Toolbar />
      {notReady && (
        <div className="ready-card" role="status">
          <h2>{notReady.title}</h2>
          <p>{notReady.text}</p>
          {r.connected && r.page !== 'color' && <p><button className="pill" onClick={() => bridge.action('openColorPage')}>Open the Color page</button></p>}
        </div>
      )}
      <Toast />
      <NumericPadHost />
      {settings && <SettingsSheet bridge={bridge} onClose={() => setSettings(false)} />}
    </div>
  );
}
