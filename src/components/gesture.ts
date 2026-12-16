// One pointer-gesture helper for every control: relative drag, double-tap and long-press, for touch,
// mouse and pen alike (Pointer Events). Each control tracks its own pointer, so two fingers can work
// two controls at once. Controls set `touch-action: none` so the browser never scrolls or zooms.
import { useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

export interface DragInfo {
  /** Movement since the last move event, in CSS px. */
  dx: number;
  dy: number;
  /** Position relative to the element's top-left, in CSS px. */
  x: number;
  y: number;
  rect: DOMRect;
  event: PointerEvent | ReactPointerEvent;
}

export interface GestureHandlers {
  onStart?: (info: DragInfo) => void;
  onMove?: (info: DragInfo) => void;
  onEnd?: () => void;
  onDoubleTap?: () => void;
  onLongPress?: () => void;
  /** Movement (px) before a press counts as a drag rather than a tap / long-press. */
  slop?: number;
}

const DOUBLE_TAP_MS = 320;
const LONG_PRESS_MS = 520;

export function useGesture(h: GestureHandlers) {
  const ref = useRef(h);
  ref.current = h;
  const st = useRef({ id: -1, lastX: 0, lastY: 0, startX: 0, startY: 0, dragging: false, lastTap: 0, timer: 0, longFired: false });

  const info = (e: PointerEvent | ReactPointerEvent, el: Element, dx: number, dy: number): DragInfo => {
    const rect = el.getBoundingClientRect();
    // the preview frame scales the app with a CSS transform: convert screen px back to CSS px
    const scale = rect.width / ((el as HTMLElement).offsetWidth || rect.width);
    return { dx: dx / scale, dy: dy / scale, x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale, rect, event: e };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    const s = st.current;
    if (s.id !== -1 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    s.id = e.pointerId; s.lastX = s.startX = e.clientX; s.lastY = s.startY = e.clientY;
    s.dragging = false; s.longFired = false;
    const el = e.currentTarget;
    window.clearTimeout(s.timer);
    if (ref.current.onLongPress) {
      s.timer = window.setTimeout(() => {
        if (!s.dragging && s.id !== -1) { s.longFired = true; ref.current.onLongPress?.(); }
      }, LONG_PRESS_MS);
    }
    ref.current.onStart?.(info(e, el, 0, 0));
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const s = st.current;
    if (e.pointerId !== s.id || s.longFired) return;
    const slop = ref.current.slop ?? 4;
    if (!s.dragging && Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < slop) return;
    if (!s.dragging) { s.dragging = true; window.clearTimeout(s.timer); }
    const dx = e.clientX - s.lastX, dy = e.clientY - s.lastY;
    s.lastX = e.clientX; s.lastY = e.clientY;
    ref.current.onMove?.(info(e, e.currentTarget, dx, dy));
  };

  const finish = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const s = st.current;
    if (e.pointerId !== s.id) return;
    window.clearTimeout(s.timer);
    s.id = -1;
    ref.current.onEnd?.();
    if (cancelled || s.dragging || s.longFired) return;
    const now = performance.now();
    if (now - s.lastTap < DOUBLE_TAP_MS) { s.lastTap = 0; ref.current.onDoubleTap?.(); }
    else s.lastTap = now;
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => finish(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => finish(e, true),
    onContextMenu: (e: ReactMouseEvent) => e.preventDefault(),
  };
}
