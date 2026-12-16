// Numeric entry sheet, opened by long-pressing a value. Exact values without a keyboard: a keypad,
// step buttons and the control's range. One host is mounted in App; controls call openNumeric().
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Delete, Minus, Plus } from 'lucide-react';
import { clamp, fmt } from '../shared/grade';
import { haptic } from '../state/store';

export interface NumericRequest {
  title: string;
  value: number;
  min: number;
  max: number;
  decimals: number;
  step: number;
  def: number;
  onCommit: (v: number) => void;
}

let current: NumericRequest | null = null;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
export function openNumeric(req: NumericRequest) { current = req; haptic(12); notify(); }
function close() { current = null; notify(); }

export function NumericPadHost() {
  const req = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
  return req ? <NumericPad key={req.title + req.value} req={req} /> : null;
}

function NumericPad({ req }: { req: NumericRequest }) {
  const [text, setText] = useState(fmt(req.value, req.decimals));
  const [fresh, setFresh] = useState(true); // first key replaces the shown value
  const parsed = Number(text);
  const valid = text !== '' && text !== '-' && Number.isFinite(parsed);
  const out = valid ? clamp(parsed, req.min, req.max) : req.value;

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter') commit();
      else if (/^[0-9.]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === '-') press('neg');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  function press(k: string) {
    haptic(4);
    if (k === 'del') { setText((t) => (fresh ? '' : t.slice(0, -1))); setFresh(false); return; }
    if (k === 'neg') { setText((t) => (t.startsWith('-') ? t.slice(1) : '-' + t)); setFresh(false); return; }
    setText((t) => {
      const base = fresh ? '' : t;
      if (k === '.' && base.includes('.')) return base;
      return base + k;
    });
    setFresh(false);
  }
  const step = (dir: number) => { setText(fmt(clamp(out + dir * req.step, req.min, req.max), req.decimals)); setFresh(true); haptic(4); };
  function commit() { req.onCommit(out); close(); }

  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', 'neg', '0', '.'];
  return (
    <div className="sheet-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="numpad" role="dialog" aria-label={`Set ${req.title}`}>
        <div className="numpad-head">
          <span className="numpad-title">{req.title}</span>
          <span className="numpad-range">{fmt(req.min, req.decimals)} … {fmt(req.max, req.decimals)}</span>
        </div>
        <div className={`numpad-value ${valid ? '' : 'invalid'} ${fresh ? 'fresh' : ''}`}>{text || ' '}</div>
        <div className="numpad-steps">
          <button className="btn" onClick={() => step(-1)} aria-label="Step down"><Minus size={20} /></button>
          <button className="btn" onClick={() => { setText(fmt(req.def, req.decimals)); setFresh(true); }}>Default {fmt(req.def, req.decimals)}</button>
          <button className="btn" onClick={() => step(1)} aria-label="Step up"><Plus size={20} /></button>
        </div>
        <div className="numpad-keys">
          {keys.map((k) => (
            <button key={k} className="key" onClick={() => press(k)}>{k === 'neg' ? '±' : k}</button>
          ))}
        </div>
        <div className="numpad-actions">
          <button className="btn" onClick={() => press('del')} aria-label="Delete"><Delete size={20} /></button>
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" onClick={commit} disabled={!valid}>Set</button>
        </div>
      </div>
    </div>
  );
}
