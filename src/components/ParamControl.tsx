// A Resolve-style numeric parameter (Temp, Contrast, ...) rebuilt for fingers: the whole tile is a
// horizontal scrubber. Drag to change, double-tap to reset, long-press for the keypad.
import { clamp, fmt, paramSpec, type ParamId } from '../shared/grade';
import { beginGesture, commitGrade, dragScale, endGesture, haptic, updateGrade, useStore } from '../state/store';
import { useGesture } from './gesture';
import { openNumeric } from './NumericPad';
import { useRef, useState } from 'react';

export function ParamControl({ id }: { id: ParamId }) {
  const spec = paramSpec(id);
  const value = useStore((s) => s.grade.params[id]);
  const precision = useStore((s) => s.precision);
  const [active, setActive] = useState(false);
  const raw = useRef(value); // unrounded value during a drag, so slow precision drags still add up
  const set = (v: number) => updateGrade({ kind: 'param', id, value: v }, (g) => ({ ...g, params: { ...g.params, [id]: v } }));

  const g = useGesture({
    onStart: () => { beginGesture(); setActive(true); raw.current = value; },
    onMove: ({ dx, rect }) => {
      raw.current = clamp(raw.current + (dx / rect.width) * spec.dragRange * dragScale(), spec.min, spec.max);
      const snapped = +raw.current.toFixed(spec.decimals);
      if (snapped !== value) set(snapped);
    },
    onEnd: () => { endGesture(); setActive(false); },
    onDoubleTap: () => { haptic(14); commitGrade((gr) => ({ ...gr, params: { ...gr.params, [id]: spec.def } }), `${spec.label} reset`); },
    onLongPress: () => {
      setActive(false);
      openNumeric({
        title: spec.label, value, min: spec.min, max: spec.max, decimals: spec.decimals, def: spec.def,
        step: (spec.max - spec.min) / 400,
        onCommit: (v) => commitGrade((gr) => ({ ...gr, params: { ...gr.params, [id]: v } })),
      });
    },
  });

  // bar: from the default to the current value, as a fraction of the range
  const pos = (v: number) => (v - spec.min) / (spec.max - spec.min);
  const a = pos(spec.def), b = pos(value);
  const changed = Math.abs(value - spec.def) > 1e-9;
  return (
    <div className={`param ${active ? 'active' : ''} ${changed ? 'changed' : ''} ${precision ? 'precise' : ''}`} {...g}
      role="slider" aria-label={spec.label} aria-valuemin={spec.min} aria-valuemax={spec.max} aria-valuenow={value}>
      <div className="param-label">{spec.label}</div>
      <div className="param-value tnum">{fmt(value, spec.decimals)}</div>
      <div className="param-track">
        <div className="param-hint" style={{ background: spec.hint }} />
        <div className="param-fill" style={{ left: `${Math.min(a, b) * 100}%`, width: `${Math.abs(b - a) * 100}%` }} />
        <div className="param-thumb" style={{ left: `${b * 100}%` }} />
      </div>
    </div>
  );
}
