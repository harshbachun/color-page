// The grading screen: the frame from Resolve, large, with live scopes under it; the four wheels,
// Saturation, the target node and "Push to Resolve" beside it. Only the controls Resolve's API can
// carry are here (src/shared/protocol.ts ROUTED_*).
import { useSyncExternalStore } from 'react';
import { Check, Loader2, Upload } from 'lucide-react';
import type { Bridge } from '../bridge/bridge';
import { NodeTarget } from '../components/Chrome';
import { ColorWheel } from '../components/ColorWheel';
import { ParamControl } from '../components/ParamControl';
import { Viewer } from '../components/Viewer';
import { WHEELS, type Grade, type WheelId, type WheelValue } from '../shared/grade';
import { commitGrade, isDirty, push, updateGrade, useStore } from '../state/store';
import { ScopePane } from './Scopes';

const WHEEL_SIZE = 132;

function Wheel({ id }: { id: WheelId }) {
  const spec = WHEELS.find((w) => w.id === id)!;
  const value = useStore((s) => s.grade.wheels[id]);
  const set = (v: WheelValue) => (g: Grade): Grade => ({ ...g, wheels: { ...g.wheels, [id]: v } });
  return (
    <ColorWheel spec={spec} value={value} size={WHEEL_SIZE}
      onChange={(v) => updateGrade({ kind: 'wheel', id, value: v }, set(v))}
      onCommit={(v, label) => commitGrade(set(v), label)} />
  );
}

function PushButton({ bridge }: { bridge: Bridge }) {
  const st = useSyncExternalStore(bridge.subscribe, bridge.status);
  const frame = useStore((s) => s.frame);
  const dirty = useStore(isDirty);
  const pushing = useStore((s) => s.pushing);
  const pushed = useStore((s) => !!s.pushed);
  const ready = st.link === 'connected' && st.resolve.connected;
  const label = pushing ? 'Pushing…' : !frame ? 'Push to Resolve' : dirty ? 'Push to Resolve' : pushed ? 'In Resolve' : 'Nothing to push';
  return (
    <button className={`push-btn ${dirty ? 'dirty' : ''}`} disabled={!frame || !dirty || pushing || !ready} onClick={push}
      title={frame ? `Writes the grade to ${frame.clipName}, node ${st.session.node}` : undefined}>
      {pushing ? <Loader2 size={20} className="spin" /> : dirty || !pushed ? <Upload size={20} /> : <Check size={20} />}
      <span className="push-label">{label}</span>
      <span className="push-sub">{frame ? `${frame.clipName} · node ${st.session.node}` : 'No frame yet'}</span>
    </button>
  );
}

export function GradeView({ bridge }: { bridge: Bridge }) {
  return (
    <div className="grade">
      <section className="grade-left">
        <Viewer bridge={bridge} />
        <div className="scope-strip">
          <ScopePane slot={0} />
          <ScopePane slot={1} />
        </div>
      </section>
      <section className="grade-right">
        <div className="wheels-grid">
          {WHEELS.map((w) => <Wheel key={w.id} id={w.id} />)}
        </div>
        <div className="grade-foot float">
          <ParamControl id="saturation" />
          <NodeTarget bridge={bridge} compact />
          <PushButton bridge={bridge} />
        </div>
      </section>
    </div>
  );
}
