// The floating chrome around the grading screen: top bar, the target-node picker, toast.
// Settings lives in ./settings/SettingsSheet.tsx (Material 3, loaded lazily).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Cable, Film, Layers, Minus, Monitor, Plus, Redo2, Settings, Undo2, Wifi, WifiOff } from 'lucide-react';
import type { Bridge, BridgeStatus } from '../bridge/bridge';
import type { LinkRoute } from '../shared/protocol';
import { redo, undo, useStore } from '../state/store';

export const ROUTE_HINT: Record<LinkRoute | 'none', string> = {
  usb: 'Connected to the PC by the USB cable (adb).',
  'wireless-debugging': 'Connected to the PC through wireless debugging (adb over Wi-Fi).',
  emulator: 'Running in an Android emulator on the PC (adb).',
  wifi: "Connected to the PC over Wi-Fi, at the PC's network address. Plug in USB for faster frames.",
  pc: 'Running on the PC itself (the preview).',
  none: 'Tablet ↔ PC link',
};

export function RouteIcon({ route, connected, size = 15 }: { route?: LinkRoute; connected: boolean; size?: number }) {
  if (!connected) return <WifiOff size={size} />;
  if (route === 'usb') return <Cable size={size} />;
  if (route === 'pc' || route === 'emulator') return <Monitor size={size} />;
  return <Wifi size={size} />;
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
export function targetNode(st: BridgeStatus) {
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
