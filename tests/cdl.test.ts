// The tablet -> CDL mapping, pinned to what Resolve 21 showed for the CDLs it was sent (companion/cdl.ts).
import { describe, expect, it } from 'vitest';
import { applyCdl, cdlFromGrade, neutralClipGrade } from '../companion/cdl.ts';
import type { ClipGrade } from '../src/shared/protocol';

type Patch = { wheels?: Partial<ClipGrade['wheels']>; saturation?: number };
const grade = (p: Patch = {}): ClipGrade => {
  const n = neutralClipGrade();
  return { wheels: { ...n.wheels, ...p.wheels }, saturation: p.saturation ?? n.saturation };
};

describe('cdlFromGrade', () => {
  it('neutral grade is the identity CDL', () => {
    expect(cdlFromGrade(grade())).toEqual({ slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 });
  });

  it('gamma 0.10 is power 2^-0.5 (Resolve showed Gamma 0.10 for power 0.7071)', () => {
    const { power } = cdlFromGrade(grade({ wheels: { gamma: { y: 0, r: 0.1, g: 0, b: -0.1 } } }));
    expect(power[0]).toBeCloseTo(0.7071, 4);
    expect(power[2]).toBeCloseTo(1.4142, 4);
  });

  it('lift becomes twice its value in CDL offset, taken back out of the slope', () => {
    const c = cdlFromGrade(grade({ wheels: { lift: { y: 0, r: 0.05, g: 0, b: 0 }, gain: { y: 1, r: 1, g: 1.2, b: 1 } } }));
    expect(c.offset[0]).toBeCloseTo(0.1);
    expect(c.slope[0]).toBeCloseTo(0.9);
    expect(c.slope[1]).toBeCloseTo(1.2);
  });

  it('saturation 75 is CDL saturation 1.5', () => {
    expect(cdlFromGrade(grade({ saturation: 75 })).saturation).toBe(1.5);
  });
});

describe('applyCdl (what the viewer shader does)', () => {
  it('identity leaves a pixel alone', () => {
    const v = applyCdl(cdlFromGrade(grade()), [0.2, 0.5, 0.8]);
    expect(v[0]).toBeCloseTo(0.2); expect(v[1]).toBeCloseTo(0.5); expect(v[2]).toBeCloseTo(0.8);
  });
  it('saturation 0 gives Rec.709 grey', () => {
    const v = applyCdl(cdlFromGrade(grade({ saturation: 0 })), [1, 0, 0]);
    expect(v[0]).toBeCloseTo(0.2126); expect(v[1]).toBeCloseTo(0.2126); expect(v[2]).toBeCloseTo(0.2126);
  });
  it('gain 2 doubles and clips', () => {
    const v = applyCdl(cdlFromGrade(grade({ wheels: { gain: { y: 1, r: 2, g: 2, b: 2 } } })), [0.3, 0.6, 0.1]);
    expect(v[0]).toBeCloseTo(0.6); expect(v[1]).toBe(1); expect(v[2]).toBeCloseTo(0.2);
  });
});
