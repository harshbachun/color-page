// Live scopes of the graded frame: waveform, RGB parade, vectorscope and histogram, drawn from a
// 480-pixel-wide copy of the frame that the GPU grades with the tablet's grade (src/render/renderer.ts),
// so they move with the wheels. They show the tablet's preview, not Resolve's own scopes.
import { useEffect, useRef } from 'react';
import { renderer } from '../render/renderer';
import { setScope, useStore, type ScopeId } from '../state/store';

const SCOPES: { id: ScopeId; label: string }[] = [
  { id: 'parade', label: 'Parade' },
  { id: 'waveform', label: 'Waveform' },
  { id: 'vector', label: 'Vector' },
  { id: 'histogram', label: 'Histogram' },
];

export function ScopePane({ slot }: { slot: 0 | 1 }) {
  const id = useStore((s) => s.scopes[slot]);
  const has = useStore((s) => !!s.frame);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    let last: { px: Uint8ClampedArray; w: number; h: number } | null = null;
    const paint = () => {
      if (!last) return;
      const w = Math.max(1, Math.round(c.clientWidth)), h = Math.max(1, Math.round(c.clientHeight));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      draw(c, id, last.px, last.w, last.h);
    };
    const off = renderer.onSample((px, w, h) => { last = { px, w, h }; paint(); });
    const ro = new ResizeObserver(paint);
    ro.observe(c);
    return () => { off(); ro.disconnect(); };
  }, [id]);
  return (
    <div className="scope-pane float">
      <div className="seg small">
        {SCOPES.map((s) => (
          <button key={s.id} className={`seg-btn ${s.id === id ? 'on' : ''}`} onClick={() => setScope(slot, s.id)}>{s.label}</button>
        ))}
      </div>
      <div className="scope-body">
        <canvas ref={ref} className="scope-canvas" />
        {!has && <div className="scope-empty">No frame yet</div>}
      </div>
    </div>
  );
}

const KR = 0.2126, KB = 0.0722, KG = 1 - KR - KB;

function draw(c: HTMLCanvasElement, id: ScopeId, px: Uint8ClampedArray, w: number, h: number) {
  const ctx = c.getContext('2d')!;
  const W = c.width, H = c.height;
  ctx.fillStyle = '#0b0b0c';
  ctx.fillRect(0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const add = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = ((y | 0) * W + (x | 0)) * 4;
    d[i] = Math.min(255, d[i] + r); d[i + 1] = Math.min(255, d[i + 1] + g); d[i + 2] = Math.min(255, d[i + 2] + b);
  };
  const pad = 16, ih = H - pad * 2;
  if (id === 'waveform' || id === 'parade') {
    const third = (W - pad * 2) / 3;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      if (id === 'waveform') {
        const X = pad + (x / w) * (W - pad * 2);
        add(X, pad + (1 - (KR * r + KG * g + KB * b)) * ih, 26, 30, 26);
      } else {
        const fx = (x / w) * third;
        add(pad + fx, pad + (1 - r) * ih, 40, 8, 8);
        add(pad + third + fx, pad + (1 - g) * ih, 8, 36, 10);
        add(pad + third * 2 + fx, pad + (1 - b) * ih, 10, 14, 44);
      }
    }
  } else if (id === 'vector') {
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - pad;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      const y = KR * r + KG * g + KB * b;
      const cb = (b - y) / 1.8556, cr = (r - y) / 1.5748;
      add(cx + cb * R * 2, cy - cr * R * 2, 18, 30, 18);
    }
  } else {
    const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    for (let i = 0; i < px.length; i += 4) { bins[0][px[i]]++; bins[1][px[i + 1]]++; bins[2][px[i + 2]]++; }
    const max = Math.max(...bins.map((b) => Math.max(...b.slice(1, 255))));
    const cols: [number, number, number][] = [[150, 40, 40], [40, 140, 60], [50, 80, 170]];
    bins.forEach((bin, k) => {
      for (let v = 0; v < 256; v++) {
        const x = pad + (v / 255) * (W - pad * 2);
        const top = pad + ih * (1 - Math.min(1, bin[v] / max));
        for (let y = top; y < pad + ih; y++) for (let dx = 0; dx < 2; dx++) add(x + dx, y, ...cols[k]);
      }
    });
  }
  ctx.putImageData(img, 0, 0);
  // graticule
  ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1; ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.font = '11px system-ui';
  if (id === 'vector') {
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - pad;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    // 75% colour targets
    const targets: [string, number, number, number][] = [['R', .75, 0, 0], ['Yl', .75, .75, 0], ['G', 0, .75, 0], ['Cy', 0, .75, .75], ['B', 0, 0, .75], ['Mg', .75, 0, .75]];
    for (const [n, r, g, b] of targets) {
      const y = KR * r + KG * g + KB * b;
      const x = cx + ((b - y) / 1.8556) * R * 2, yy = cy - ((r - y) / 1.5748) * R * 2;
      ctx.strokeRect(x - 7, yy - 7, 14, 14); ctx.fillText(n, x + 10, yy + 4);
    }
    // skin tone line (~123 degrees on a vectorscope)
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(-123 * Math.PI / 180) * R, cy + Math.sin(-123 * Math.PI / 180) * R); ctx.stroke();
  } else {
    for (let k = 0; k <= 4; k++) {
      const y = pad + (ih * k) / 4;
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke();
      if (id !== 'histogram') ctx.fillText(String(1023 - Math.round((1023 * k) / 4)), 2, y - 2);
    }
  }
}
