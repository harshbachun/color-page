// The floating chrome around the workspaces: top bar, workspace switcher, utility toolbar, the clip
// image from Resolve, the target-node picker, settings sheet and toast.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Aperture, Circle, Film, Focus, Gauge, Layers, Minus, MonitorOff, Plus, Redo2, RotateCcw, Settings, Undo2, Wifi, X,
} from 'lucide-react';
import type { Bridge, BridgeStatus } from '../bridge/bridge';
import {
  redo, resetAll, setWorkspace, toggleBypass, togglePrecision, undo, updateSettings, useStore,
  type WorkspaceId,
} from '../state/store';

// ---- Top bar ----------------------------------------------------------------------------------------

export function TopBar({ bridge, onSettings }: { bridge: Bridge; onSettings: () => void }) {
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const r = st.resolve;
  const target = targetNode(st);
  return (
    <header className="topbar float">
      <div className="brand">
        <img src="./icons/glyph.svg" alt="" width={26} height={26} />
        <span>Color Page</span>
      </div>

      <div className="status-group">
        <span className={`chip link-${st.link}`} title="Tablet ↔ PC link">
          <Wifi size={15} /> {st.linkLabel}
        </span>
        <span className={`chip ${r.connected ? 'ok' : 'off'}`} title={r.connected ? r.product : r.hint}>
          <span className="dot" /> {r.connected ? (r.page === 'color' ? 'Resolve · Color' : `Resolve · ${r.page ?? '…'}`) : 'Resolve not linked'}
        </span>
      </div>

      <div className="context">
        {r.connected && <>
          <span className="ctx-item"><Layers size={15} /><span className="ctx-k">Project</span>{r.project ?? '—'}</span>
          <span className="ctx-item"><Film size={15} /><span className="ctx-k">Clip</span>
            {r.clip ? <>{r.clip.index}/{r.clip.count} · {r.clip.name}</> : '—'}</span>
          {target && <span className={`ctx-item node ${st.session.bypass ? 'off' : ''}`}>Node {target.index}{target.label ? ` · ${target.label}` : ''}</span>}
        </>}
      </div>

      <div className="topbar-actions">
        <button className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo"><Undo2 size={21} /></button>
        <button className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo"><Redo2 size={21} /></button>
        <button className="icon-btn" onClick={onSettings} aria-label="Settings"><Settings size={21} /></button>
      </div>
    </header>
  );
}

/** The node Color Page writes to on the current clip, with what Resolve says about it. */
function targetNode(st: BridgeStatus) {
  const nodes = st.resolve.nodes;
  if (!st.resolve.connected || !nodes?.length) return null;
  const index = Math.min(st.session.node, nodes.length);
  return { index, count: nodes.length, ...nodes[index - 1] };
}

/** Picks the node Color Page writes to (same node number on every clip). */
export function NodeTarget({ bridge, compact = false }: { bridge: Bridge; compact?: boolean }) {
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const t = targetNode(st);
  return (
    <div className={`node-target ${compact ? 'compact' : ''}`}>
      <div className="nt-text">
        <span className="nt-k">Writes to</span>
        <b>{t ? `Node ${t.index}${t.label ? ` · ${t.label}` : ''}` : '—'}</b>
        {!compact && t && <span className="nt-tools">{t.tools.length ? `Uses: ${t.tools.join(', ')}` : 'Empty node'}</span>}
      </div>
      <div className="stepper">
        <button className="icon-btn" aria-label="Previous node" disabled={!t || t.index <= 1} onClick={() => t && bridge.setTarget(t.index - 1)}><Minus size={18} /></button>
        <button className="icon-btn" aria-label="Next node" disabled={!t || t.index >= t.count} onClick={() => t && bridge.setTarget(t.index + 1)}><Plus size={18} /></button>
      </div>
    </div>
  );
}

// ---- Workspace switcher -----------------------------------------------------------------------------

export const WORKSPACES: { id: WorkspaceId; label: string; icon: typeof Circle }[] = [
  { id: 'primaries', label: 'Primaries', icon: Aperture },
  { id: 'scopes', label: 'Image & Scopes', icon: Gauge },
];

export function WorkspaceNav() {
  const ws = useStore((s) => s.workspace);
  const idx = WORKSPACES.findIndex((w) => w.id === ws);
  return (
    <nav className="ws-nav float" role="tablist" style={{ ['--i' as string]: idx, ['--n' as string]: WORKSPACES.length }}>
      <div className="ws-highlight" aria-hidden />
      {WORKSPACES.map(({ id, label, icon: Icon }) => (
        <button key={id} role="tab" aria-selected={ws === id} className={`ws-tab ${ws === id ? 'on' : ''}`} onClick={() => setWorkspace(id)}>
          <Icon size={18} /> {label}
        </button>
      ))}
    </nav>
  );
}

// ---- Clip image from Resolve -----------------------------------------------------------------------

/** Draws the current clip's thumbnail from Resolve into a canvas; null when there is none. */
export function FrameCanvas({ className }: { className?: string }) {
  const frame = useStore((s) => s.frame);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !frame) return;
    c.width = frame.w; c.height = frame.h;
    c.getContext('2d')!.putImageData(new ImageData(frame.pixels, frame.w, frame.h), 0, 0);
  }, [frame]);
  return frame ? <canvas ref={ref} className={className} /> : null;
}

/** Why there is no clip image yet, in words. */
export function frameHint(st: BridgeStatus): string {
  if (!st.resolve.connected) return 'Resolve is not linked';
  if (st.resolve.page !== 'color') return 'Open the Color page in Resolve';
  if (!st.resolve.clip) return 'No clip selected';
  return 'Loading the clip image…';
}

export function PreviewThumb({ bridge }: { bridge: Bridge }) {
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const has = useStore((s) => !!s.frame);
  return (
    <button className="preview-thumb float" onClick={() => setWorkspace('scopes')} title="Resolve's thumbnail of the current clip">
      <FrameCanvas />
      {!has && <span className="thumb-empty">{frameHint(st)}</span>}
      {st.session.bypass && <span className="thumb-tag">Node off</span>}
    </button>
  );
}

// ---- Floating utility toolbar -----------------------------------------------------------------------

export function Toolbar() {
  // one selector per value: useSyncExternalStore needs stable snapshots, not a fresh object
  const s = {
    precision: useStore((st) => st.precision), bypass: useStore((st) => st.bypass), clip: useStore((st) => !!st.clipId),
    u: useStore((st) => st.past.length), r: useStore((st) => st.future.length),
  };
  return (
    <div className="toolbar float" role="toolbar" aria-label="Grade tools">
      <button className="tool" onClick={resetAll} disabled={!s.clip}><RotateCcw size={20} /><span>Reset</span></button>
      <span className="tool-sep" />
      <button className="tool" onClick={undo} disabled={!s.u}><Undo2 size={20} /><span>Undo</span></button>
      <button className="tool" onClick={redo} disabled={!s.r}><Redo2 size={20} /><span>Redo</span></button>
      <span className="tool-sep" />
      <button className={`tool toggle ${s.bypass ? 'on warn' : ''}`} onClick={toggleBypass} disabled={!s.clip} aria-pressed={s.bypass}><MonitorOff size={20} /><span>Bypass</span></button>
      <button className={`tool toggle ${s.precision ? 'on' : ''}`} onClick={togglePrecision} aria-pressed={s.precision}><Focus size={20} /><span>Precision</span></button>
    </div>
  );
}

// ---- Settings sheet ---------------------------------------------------------------------------------

export function SettingsSheet({ bridge, onClose }: { bridge: Bridge; onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const [closing, setClosing] = useState(false);
  const close = () => { setClosing(true); window.setTimeout(onClose, 180); };
  return (
    <div className={`sheet-scrim ${closing ? 'closing' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="settings" role="dialog" aria-label="Settings">
        <div className="settings-head">
          <h2>Settings</h2>
          <button className="icon-btn" onClick={close} aria-label="Close"><X size={20} /></button>
        </div>
        <section className="group">
          <h3>Connection</h3>
          <div className="row"><span>PC</span><b>{st.linkLabel}</b></div>
          <div className="row"><span>DaVinci Resolve</span><b>{st.resolve.connected ? st.resolve.product ?? 'Connected' : 'Not linked'}</b></div>
          {!st.resolve.connected && <p className="note">{st.resolve.hint ?? 'Waiting for the PC.'}</p>}
          <div className="row-actions">
            <button className="pill" disabled={!st.resolve.connected} onClick={() => bridge.action('openColorPage')}>Open Color page in Resolve</button>
            <button className="pill danger" onClick={() => { bridge.action('unpair'); close(); }}>Unpair this tablet</button>
          </div>
        </section>
        <section className="group">
          <h3>Grading in Resolve</h3>
          <NodeTarget bridge={bridge} />
          <p className="note">Color Page writes Lift, Gamma, Gain, Offset and Saturation to this node of each clip, as an ASC
            CDL (the only grade Resolve's scripting API can write). Resolve shows it as that node's Lift, Gamma, Gain and
            Saturation; Offset arrives folded into Lift and Gain. It replaces those values on the node, so pick a node
            you keep for Color Page. Resolve cannot report its grade back, so the tablet shows what it wrote to each clip.</p>
        </section>
        <section className="group">
          <h3>Controls</h3>
          <label className="row">
            <span>Drag sensitivity</span>
            <input type="range" min={0.4} max={2} step={0.1} value={settings.sensitivity}
              onChange={(e) => updateSettings({ sensitivity: Number(e.target.value) })} />
            <b className="tnum">{settings.sensitivity.toFixed(1)}×</b>
          </label>
          <label className="row">
            <span>Precision speed</span>
            <input type="range" min={0.05} max={0.5} step={0.05} value={settings.precisionFactor}
              onChange={(e) => updateSettings({ precisionFactor: Number(e.target.value) })} />
            <b className="tnum">{Math.round(settings.precisionFactor * 100)}%</b>
          </label>
          <label className="row">
            <span>Haptic ticks</span>
            <input type="checkbox" className="switch" checked={settings.haptics} onChange={(e) => updateSettings({ haptics: e.target.checked })} />
          </label>
        </section>
        <section className="group">
          <h3>Gestures</h3>
          <ul className="help">
            <li><b>Drag</b> a wheel or a value to adjust it</li>
            <li><b>Double-tap</b> a wheel, jog strip or value to reset it</li>
            <li><b>Long-press</b> a value to type an exact number</li>
            <li><b>Precision</b> slows every control down for fine work</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

// ---- Toast ------------------------------------------------------------------------------------------

export function Toast() {
  const t = useStore((s) => s.toast);
  const [shown, setShown] = useState<typeof t>(null);
  useEffect(() => {
    if (!t) return;
    setShown(t);
    const id = window.setTimeout(() => setShown(null), 1300);
    return () => window.clearTimeout(id);
  }, [t]);
  return <div className={`toast ${shown ? 'show' : ''}`} aria-live="polite">{shown?.text ?? t?.text}</div>;
}
