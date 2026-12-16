import { describe, expect, it } from 'vitest';
import { balanceToPuck, fmt, puckToBalance, wheelFromPuck, wheelSpec, ringColour } from '../src/shared/grade';

const KR = 0.2126, KB = 0.0722, KG = 1 - KR - KB;

describe('wheel mapping', () => {
  it('keeps luma when moving the puck', () => {
    for (const [x, y] of [[1, 0], [0, 1], [-0.6, 0.3], [0.2, -0.9]]) {
      const b = puckToBalance(x, y);
      expect(KR * b.r + KG * b.g + KB * b.b).toBeCloseTo(0, 10);
    }
  });
  it('pushes red up and blue right, like a vectorscope', () => {
    expect(puckToBalance(0, 1).r).toBeGreaterThan(0.5);
    expect(puckToBalance(1, 0).b).toBeGreaterThan(0.5);
    const [r, g, b] = ringColour(Math.PI * 103 / 180);
    expect(r).toBe(255); expect(g).toBeLessThan(80); expect(b).toBeLessThan(80);
  });
  it('round-trips puck position through a wheel value', () => {
    for (const id of ['lift', 'gain', 'offset'] as const) {
      const spec = wheelSpec(id);
      const v = wheelFromPuck(0.3, -0.4, spec.neutral + (id === 'offset' ? 2 : 0.1), spec);
      const p = balanceToPuck(v, spec);
      expect(p.x).toBeCloseTo(0.3, 9); expect(p.y).toBeCloseTo(-0.4, 9);
    }
  });
  it('clamps the puck to the rim', () => {
    const spec = wheelSpec('gamma');
    const p = balanceToPuck(wheelFromPuck(3, 4, 0, spec), spec);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(1, 9);
  });
});

it('formats -0.00 as 0.00', () => {
  expect(fmt(-0.001, 2)).toBe('0.00');
  expect(fmt(-0.5, 2)).toBe('-0.50');
});
