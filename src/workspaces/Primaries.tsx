// Primaries - Color Wheels: the four wheels, Saturation and the node Color Page writes to. Only the
// controls Resolve's API can carry are here (src/shared/protocol.ts ROUTED_*).
import type { Bridge } from '../bridge/bridge';
import { NodeTarget } from '../components/Chrome';
import { ColorWheel } from '../components/ColorWheel';
import { ParamControl } from '../components/ParamControl';
import { WHEELS, type Grade, type WheelId, type WheelValue } from '../shared/grade';
import { ROUTED_PARAMS } from '../shared/protocol';
import { commitGrade, updateGrade, useStore } from '../state/store';

function Wheel({ id }: { id: WheelId }) {
  const spec = WHEELS.find((w) => w.id === id)!;
  const value = useStore((s) => s.grade.wheels[id]);
  const set = (v: WheelValue) => (g: Grade): Grade => ({ ...g, wheels: { ...g.wheels, [id]: v } });
  return (
    <ColorWheel spec={spec} value={value}
      onChange={(v) => updateGrade({ kind: 'wheel', id, value: v }, set(v))}
      onCommit={(v, label) => commitGrade(set(v), label)} />
  );
}

export function Primaries({ bridge }: { bridge: Bridge }) {
  return (
    <div className="primaries">
      <div className="wheels-row">
        {WHEELS.map((w) => <Wheel key={w.id} id={w.id} />)}
      </div>
      <div className="params-row float">
        {ROUTED_PARAMS.map((id) => <ParamControl key={id} id={id} />)}
        <NodeTarget bridge={bridge} compact />
      </div>
    </div>
  );
}
