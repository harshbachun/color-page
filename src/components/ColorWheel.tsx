// A colour wheel built for touch. The puck moves relative to the finger (so the finger never hides
// it), slower than the finger for control; Precision mode slows it further. Double-tap the wheel to
// reset its colour balance, tap the reset icon to reset everything, drag the jog strip underneath for
// the master, long-press any readout to type a value.
import { useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  balanceToPuck, clamp, fmt, isWheelNeutral, ringColour, wheelFromPuck, wheelMaster,
  type WheelSpec, type WheelValue,
} from '../shared/grade';
import { beginGesture, dragScale, endGesture, haptic, useStore } from '../state/store';
import { useGesture } from './gesture';
import { openNumeric } from './NumericPad';

export interface ColorWheelProps {
  spec: Omit<WheelSpec, 'id'> & { id: string };
  value: WheelValue;
  /** Live change during a drag (inside begin/endGesture) or a one-off change. */
  onChange: (v: WheelValue) => void;
  /** Committed change outside a drag (resets, typed values): one undo step with a label. */
  onCommit: (v: WheelValue, label: string) => void;
  size?: number;
  /** Optional line under the title (e.g. HDR zone range). */
  caption?: string;
  /** Readout label for the master in place of Y (e.g. "Exp" on HDR wheels). */
  masterLabel?: string;
}

// The hue ring as a CSS conic gradient (0deg = top, clockwise), from the same vectorscope mapping
// the puck uses, so pushing the puck towards a colour on the ring adds that colour.
const RING = (() => {
  const stops: string[] = [];
  for (let deg = 0; deg <= 360; deg += 10) {
    const theta = ((90 - deg) * Math.PI) / 180;
    const [r, g, b] = ringColour(theta);
    stops.push(`rgb(${r} ${g} ${b}) ${deg}deg`);
  }
  return `conic-gradient(${stops.join(',')})`;
})();

const CHANNELS = [
  { key: 'y', label: 'Y', cls: 'ch-y' },
  { key: 'r', label: 'R', cls: 'ch-r' },
  { key: 'g', label: 'G', cls: 'ch-g' },
  { key: 'b', label: 'B', cls: 'ch-b' },
] as const;

export function ColorWheel({ spec, value, onChange, onCommit, size = 224, caption, masterLabel }: ColorWheelProps) {
  const precision = useStore((s) => s.precision);
  const [active, setActive] = useState<'wheel' | 'jog' | null>(null);
  const puck = useMemo(() => balanceToPuck(value, spec as WheelSpec), [value, spec]);
  const master = wheelMaster(value, spec as WheelSpec);
  const raw = useRef({ x: 0, y: 0, m: 0 });
  const neutral = isWheelNeutral(value, spec as WheelSpec);

  const wheel = useGesture({
    onStart: () => { beginGesture(); setActive('wheel'); raw.current = { ...puck, m: master }; },
    onMove: ({ dx, dy }) => {
      const k = (0.75 / (size / 2)) * dragScale(); // a drag of ~1.3 radii takes the puck centre-to-rim
      let x = raw.current.x + dx * k, y = raw.current.y - dy * k;
      const len = Math.hypot(x, y);
      if (len > 1) { x /= len; y /= len; }
      raw.current.x = x; raw.current.y = y;
      onChange(wheelFromPuck(x, y, raw.current.m, spec as WheelSpec));
    },
    onEnd: () => { endGesture(); setActive(null); },
    onDoubleTap: () => {
      haptic(14);
      onCommit(wheelFromPuck(0, 0, master, spec as WheelSpec), `${spec.label} balance reset`);
    },
  });

  const jog = useGesture({
    onStart: () => { beginGesture(); setActive('jog'); raw.current = { ...puck, m: master }; },
    onMove: ({ dx, rect }) => {
      raw.current.m += (dx / rect.width) * spec.masterRange * 0.5 * dragScale();
      onChange(wheelFromPuck(raw.current.x, raw.current.y, raw.current.m, spec as WheelSpec));
    },
    onEnd: () => { endGesture(); setActive(null); },
    onDoubleTap: () => {
      haptic(14);
      onCommit(wheelFromPuck(puck.x, puck.y, spec.neutral, spec as WheelSpec), `${spec.label} master reset`);
    },
  });

  const resetAll = () => {
    haptic(14);
    const n = spec.neutral;
    onCommit({ y: n, r: n, g: n, b: n }, `${spec.label} reset`);
  };

  const inner = size * 0.82; // disc inside the hue ring
  const px = (puck.x * inner) / 2, py = (-puck.y * inner) / 2;
  const tint = `rgb(${ringColour(Math.atan2(puck.y, puck.x)).join(' ')} / ${Math.min(1, Math.hypot(puck.x, puck.y)) * 0.5})`;
  const channels = CHANNELS.filter((c) => spec.hasY || c.key !== 'y');
  // master shown as the jog ticks scrolling, and as an arc on the ring (relative to neutral)
  const masterNorm = clamp((master - spec.neutral) / spec.masterRange, -1, 1);

  return (
    <div className={`wheel-card ${active ? 'is-active' : ''} ${precision ? 'precise' : ''}`}>
      <div className="wheel-head">
        <div className="wheel-title">
          <span>{spec.label}</span>
          {caption && <small>{caption}</small>}
        </div>
        <button className={`icon-btn sm ${neutral ? 'dim' : ''}`} onClick={resetAll} aria-label={`Reset ${spec.label}`}>
          <RotateCcw size={18} />
        </button>
      </div>

      <div className={`wheel ${active === 'wheel' ? 'active' : ''}`} style={{ width: size, height: size }} {...wheel}
        role="application" aria-label={`${spec.label} colour wheel`}>
        <div className="wheel-ring" style={{ background: RING }} />
        <svg className="wheel-arc" viewBox="0 0 100 100" aria-hidden style={{ opacity: Math.abs(masterNorm) < 0.004 ? 0 : 1 }}>
          <circle cx="50" cy="50" r="48.6" pathLength="100"
            style={{ strokeDasharray: `${Math.abs(masterNorm) * 50} 100`, transform: `rotate(${-90 - (masterNorm < 0 ? Math.abs(masterNorm) * 180 : 0)}deg)` }} />
        </svg>
        <div className="wheel-disc" style={{ width: inner, height: inner, background: `radial-gradient(circle at calc(50% + ${px}px) calc(50% + ${py}px), ${tint}, transparent 70%), var(--wheel-disc)` }}>
          <div className="wheel-cross" />
          <div className="wheel-trail" style={{ width: Math.hypot(px, py), transform: `rotate(${Math.atan2(py, px)}rad)` }} />
          <div className="wheel-puck" style={{ transform: `translate(${px}px, ${py}px)` }} />
        </div>
      </div>

      <div className="wheel-values">
        {channels.map((c) => (
          <Readout key={c.key} label={c.key === 'y' && masterLabel ? masterLabel : c.label} cls={c.cls}
            value={value[c.key]} decimals={spec.decimals}
            onEdit={() => openNumeric({
              title: `${spec.label} ${c.key === 'y' && masterLabel ? masterLabel : c.label}`,
              value: value[c.key], decimals: spec.decimals, def: spec.neutral,
              min: spec.neutral - spec.masterRange * 2, max: spec.neutral + spec.masterRange * 2,
              step: spec.masterRange / 100,
              onCommit: (v) => {
                // Y moves all channels together (as the master); R, G, B move alone
                const next = c.key === 'y'
                  ? { y: v, r: value.r + (v - value.y), g: value.g + (v - value.y), b: value.b + (v - value.y) }
                  : { ...value, [c.key]: v };
                onCommit(next, `${spec.label} ${c.label} set`);
              },
            })} />
        ))}
      </div>

      <div className={`jog ${active === 'jog' ? 'active' : ''}`} {...jog} role="slider" aria-label={`${spec.label} master`}
        aria-valuenow={master}>
        <div className="jog-ticks" style={{ backgroundPositionX: `${(master - spec.neutral) / spec.masterRange * 400}px` }} />
        <div className="jog-centre" />
      </div>
    </div>
  );
}

function Readout({ label, cls, value, decimals, onEdit }: { label: string; cls: string; value: number; decimals: number; onEdit: () => void }) {
  const g = useGesture({ onLongPress: onEdit, onDoubleTap: onEdit, slop: 8 });
  return (
    <div className={`readout ${cls}`} {...g} title="Long-press or double-tap to type a value">
      <span className="readout-value tnum">{fmt(value, decimals)}</span>
      <span className="readout-label">{label}</span>
    </div>
  );
}
