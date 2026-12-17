// The frame from Resolve, graded live on the GPU (src/render/renderer.ts). Pinch or double-tap to zoom
// (double-tap again to fit), drag to pan while zoomed; the mouse wheel zooms in the PC preview.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Aperture, Download, Focus, RotateCcw, SplitSquareHorizontal } from 'lucide-react';
import type { Bridge } from '../bridge/bridge';
import { renderer } from '../render/renderer';
import { IDENTITY_CDL, cdlFromGrade } from '../shared/cdl';
import { clipGradeOf, resetAll, toggleBefore, togglePrecision, useStore } from '../state/store';

interface View { s: number; tx: number; ty: number }
const FIT: View = { s: 1, tx: 0, ty: 0 };

export function Viewer({ bridge }: { bridge: Bridge }) {
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const frame = useStore((s) => s.frame);
  const loading = useStore((s) => s.loading);
  const capturing = useStore((s) => s.capturing);
  const grade = useStore((s) => s.grade);
  const before = useStore((s) => s.before);
  const precision = useStore((s) => s.precision);
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ w: 0, h: 0, bw: 0, bh: 0 });
  const [view, setView] = useState<View>(FIT);
  const viewRef = useRef(view);
  viewRef.current = view;

  // the renderer's canvas lives here
  useLayoutEffect(() => {
    holder.current?.appendChild(renderer.canvas);
  }, []);

  // what the viewer shows: the tablet's grade, or none (Before)
  useEffect(() => {
    renderer.setCdl(before ? IDENTITY_CDL : cdlFromGrade(clipGradeOf(grade)));
  }, [grade, before, frame]);

  // fit the frame in the box
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const size = renderer.size;
      const bw = el.clientWidth, bh = el.clientHeight;
      if (!size) { setFit({ w: 0, h: 0, bw, bh }); return; }
      const k = Math.min(bw / size.w, bh / size.h);
      setFit({ w: size.w * k, h: size.h * k, bw, bh });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame]);
  useEffect(() => setView(FIT), [frame?.id]);

  const maxScale = () => Math.max(4, ((renderer.size?.w ?? 1) / Math.max(1, fit.w)) * 3);
  const clampView = (v: View): View => {
    const s = Math.min(maxScale(), Math.max(1, v.s));
    const mx = Math.max(0, (fit.w * s - fit.bw) / 2), my = Math.max(0, (fit.h * s - fit.bh) / 2);
    return { s, tx: Math.min(mx, Math.max(-mx, v.tx)), ty: Math.min(my, Math.max(-my, v.ty)) };
  };
  /** Zoom to scale s keeping point (px, py) (relative to the box centre) where it is. */
  const zoomAt = (v: View, s: number, px: number, py: number): View =>
    clampView({ s, tx: px - ((px - v.tx) * s) / v.s, ty: py - ((py - v.ty) * s) / v.s });

  // gestures: pointers by id
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; v: View; cx: number; cy: number } | null>(null);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const centre = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const onDown = (e: React.PointerEvent) => {
    if (!frame) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      const c = centre({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), v: viewRef.current, cx: c.x, cy: c.y };
    } else if (pts.current.size === 1) {
      const now = performance.now(), p = centre(e);
      const t = lastTap.current;
      if (now - t.t < 300 && Math.hypot(p.x - t.x, p.y - t.y) < 30) {
        const v = viewRef.current;
        const oneToOne = (renderer.size?.w ?? 0) / Math.max(1, fit.w);
        setView(v.s > 1.05 ? FIT : zoomAt(v, oneToOne > 1.5 ? oneToOne : 2.5, p.x, p.y));
        lastTap.current = { t: 0, x: 0, y: 0 };
      } else lastTap.current = { t: now, ...p };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size >= 2 && pinch.current) {
      const [a, b] = [...pts.current.values()];
      const p = pinch.current;
      const c = centre({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      const zoomed = zoomAt(p.v, p.v.s * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, p.d)), p.cx, p.cy);
      setView(clampView({ ...zoomed, tx: zoomed.tx + c.x - p.cx, ty: zoomed.ty + c.y - p.cy }));
    } else if (viewRef.current.s > 1) {
      const v = viewRef.current;
      setView(clampView({ ...v, tx: v.tx + e.clientX - prev.x, ty: v.ty + e.clientY - prev.y }));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
  };
  const onWheel = (e: React.WheelEvent) => {
    if (!frame) return;
    const p = centre(e);
    setView(zoomAt(viewRef.current, viewRef.current.s * Math.exp(-e.deltaY * 0.0015), p.x, p.y));
  };

  const r = st.resolve;
  const canGrab = st.link === 'connected' && r.connected && !capturing;
  const zoomPct = renderer.size && fit.w ? Math.round((fit.w * view.s / renderer.size.w) * 100) : 0;

  return (
    <div className={`viewer ${before ? 'before' : ''}`}>
      <div ref={box} className="viewer-box" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}>
        <div ref={holder} className="viewer-holder"
          style={{ width: fit.w, height: fit.h, visibility: frame ? 'visible' : 'hidden', transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.s})` }} />
        {!frame && (
          <div className="viewer-empty">
            <Aperture size={34} />
            <h2>{loading ? 'Receiving the frame…' : capturing ? 'Resolve is exporting the frame…' : 'Send a frame from Resolve'}</h2>
            {!loading && !capturing && <p>On Resolve's <b>Color page</b>, right-click the viewer and choose <b>Grab Still</b>.
              The frame arrives here at full resolution, to grade with the wheels; nothing changes in Resolve until you push.</p>}
            {!loading && !capturing && !r.connected && <p className="warn-text">{r.hint ?? 'Resolve is not linked.'}</p>}
            {!loading && !capturing && <button className="pill" disabled={!canGrab} onClick={() => bridge.action('grabFrame')}><Download size={16} /> Get the current frame</button>}
          </div>
        )}
        {renderer.error && <div className="viewer-empty"><p className="warn-text">{renderer.error}</p></div>}
      </div>

      {frame && (
        <div className="viewer-info">
          <span className="vi-clip">{frame.index ? `${frame.index}/${frame.count} · ` : ''}{frame.clipName}</span>
          {frame.timecode && <span className="tnum">{frame.timecode}</span>}
          <span className="tnum">{frame.width}×{frame.height} · {frame.bitDepth ?? 8}-bit</span>
          {before && <span className="vi-before">Before</span>}
        </div>
      )}
      {(loading || capturing) && frame && (
        <div className="viewer-info right">{capturing ? 'Exporting in Resolve…' : `Receiving ${Math.round((loading?.progress ?? 0) * 100)}%`}</div>
      )}
      {loading && <div className="viewer-progress" style={{ ['--p' as string]: loading.progress }} />}

      {frame && (
        <div className="viewer-tools float" role="toolbar" aria-label="Viewer">
          <button className="tool" disabled={!canGrab} onClick={() => bridge.action('grabFrame')} title="Get the frame under Resolve's playhead"><Download size={19} /><span>Get frame</span></button>
          <span className="tool-sep" />
          <button className={`tool toggle ${before ? 'on warn' : ''}`} aria-pressed={before} onClick={toggleBefore}><SplitSquareHorizontal size={19} /><span>Before</span></button>
          <button className="tool" onClick={resetAll}><RotateCcw size={19} /><span>Reset</span></button>
          <button className={`tool toggle ${precision ? 'on' : ''}`} aria-pressed={precision} onClick={togglePrecision}><Focus size={19} /><span>Precision</span></button>
          <span className="tool-sep" />
          <button className="tool zoom" onClick={() => setView(FIT)} disabled={view.s <= 1.001}><span className="tnum">{zoomPct}%</span><span>{view.s > 1.001 ? 'Fit' : 'Zoom'}</span></button>
        </div>
      )}
    </div>
  );
}
