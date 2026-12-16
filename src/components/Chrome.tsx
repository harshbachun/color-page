// The floating chrome around the grading screen: top bar, the target-node picker, settings sheet, toast.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Cable, Film, Layers, Minus, Monitor, Plus, Redo2, Settings, Undo2, Wifi, WifiOff, X } from 'lucide-react';
import type { Bridge, BridgeStatus } from '../bridge/bridge';
import type { LinkRoute } from '../shared/protocol';
import { redo, revertToPushed, undo, updateSettings, useStore } from '../state/store';

const ROUTE_HINT: Record<LinkRoute | 'none', string> = {
  usb: 'Connected to the PC by the USB cable (adb).',
  'wireless-debugging': 'Connected to the PC through wireless debugging (adb over Wi-Fi).',
  wifi: "Connected to the PC over Wi-Fi, at the PC's network address. Plug in USB for faster frames.",
  pc: 'Running on the PC itself (the preview).',
  none: 'Tablet ↔ PC link',
};

function RouteIcon({ route, connected }: { route?: LinkRoute; connected: boolean }) {
  if (!connected) return <WifiOff size={15} />;
  if (route === 'usb') return <Cable size={15} />;
  if (route === 'pc') return <Monitor size={15} />;
  return <Wifi size={15} />;
}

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
        <span className={`chip link-${st.link}`} title={ROUTE_HINT[st.route ?? 'none']}>
          <RouteIcon route={st.route} connected={st.link === 'connected'} /> {st.linkLabel}
        </span>
        <span className={`chip ${r.connected ? 'ok' : 'off'}`} title={r.connected ? r.product : r.hint}>
          <span className="dot" /> {r.connected ? (r.page === 'color' ? 'Resolve · Color' : `Resolve · ${r.page ?? '…'}`) : 'Resolve not linked'}
        </span>
      </div>

      <div className="context">
        {r.connected && <>
          <span className="ctx-item"><Layers size={15} /><span className="ctx-k">Project</span>{r.project ?? '—'}</span>
          <span className="ctx-item"><Film size={15} /><span className="ctx-k">In Resolve</span>
            {r.clip ? <>{r.clip.index}/{r.clip.count} · {r.clip.name}</> : '—'}</span>
          {target && <span className="ctx-item node">Node {target.index}{target.label ? ` · ${target.label}` : ''}</span>}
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
          {st.route && <p className="note">{ROUTE_HINT[st.route]}</p>}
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
          <p className="note">Send a frame: on Resolve's Color page, right-click the viewer › Grab Still (or Get frame here).
            Grade it here; Push to Resolve writes Lift, Gamma, Gain, Offset and Saturation to this node of the frame's clip,
            as an ASC CDL (the only grade Resolve's scripting API can write). Resolve shows them as that node's Lift, Gamma,
            Gain and Saturation; Offset arrives folded into Lift and Gain. A push replaces those values on the node, so keep
            a node for Color Page, ideally the last one: the tablet's preview applies the grade on top of the frame.</p>
          <div className="row-actions">
            <button className="pill" onClick={() => { revertToPushed(); close(); }}>Back to the grade in Resolve</button>
          </div>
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
    const id = window.setTimeout(() => setShown(null), t.error ? 4000 : 1300);
    return () => window.clearTimeout(id);
  }, [t]);
  return <div className={`toast ${shown ? 'show' : ''} ${shown?.error ? 'error' : ''}`} aria-live="polite">{shown?.text ?? t?.text}</div>;
}
