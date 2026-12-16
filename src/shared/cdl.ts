// Tablet grade -> ASC CDL. The companion writes it to Resolve with TimelineItem.SetCDL (the only grade
// write in Resolve's scripting API besides LUTs and DRX stills; it overwrites the node's Lift/Gamma/
// Gain/Saturation), and the tablet's viewer applies the very same CDL to the frame on the GPU, so what
// the tablet shows is what is pushed.
//
// Measured on DaVinci Resolve 21.0 (free), by sending CDLs and reading the node's Primaries wheels:
//   slope s           -> Gain shows s                         (slope 1.5 -> Gain 1.50)
//   power p           -> Gamma shows -0.2 * log2(p)            (p 0.7071 -> 0.10, 1.4142 -> -0.10, 0.8706 -> 0.04)
//   offset o          -> Lift shows o/2 and Gain shows s + o   (o 0.1 -> Lift 0.05, Gain 1.11 incl. rounding)
//   saturation k      -> Saturation shows 50 * k              (k 1.5 -> 75)
// So Lift, Gamma, Gain and Saturation can be written so that Resolve shows the tablet's numbers; the
// Offset wheel cannot (a CDL offset lands in Lift/Gain), so Offset is folded into the CDL offset with
// an unverified scale. Contrast, Pivot, Temp/Tint, the other params, HDR and Curves have no API.
// Master (Y) values are applied to all three channels, which is close to but not exactly Resolve's
// luma-only Y controls.
import type { ClipGrade } from './protocol.ts';

/** Resolve Offset-wheel units per 1.0 of CDL offset. Not measurable through the API; a guess. */
export const OFFSET_SCALE = 100;

const ch = ['r', 'g', 'b'] as const;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The neutral grade: writes the identity CDL. */
export function neutralClipGrade(): ClipGrade {
  const w = (n: number) => ({ y: n, r: n, g: n, b: n });
  return { wheels: { lift: w(0), gamma: w(0), gain: w(1), offset: w(25) }, saturation: 50 };
}

export function cdlFromGrade(g: ClipGrade) {
  const { lift, gamma, gain, offset } = g.wheels;
  const sat = g.saturation;
  const o = ch.map((c) => 2 * (lift[c] + lift.y) + (offset[c] - 25) / OFFSET_SCALE);
  return {
    // Resolve shows Gain = slope + offset, so take the offset back out of the slope.
    slope: ch.map((c, i) => clamp(gain[c] * gain.y - o[i], 0, 16)),
    offset: o.map((v) => clamp(v, -1, 1)),
    power: ch.map((c) => clamp(Math.pow(2, -5 * (gamma[c] + gamma.y)), 0.05, 20)),
    saturation: clamp(sat / 50, 0, 4),
  };
}

export interface Cdl { slope: number[]; offset: number[]; power: number[]; saturation: number }

export const IDENTITY_CDL: Cdl = { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 };

/** ASC CDL on one RGB value in 0..1 (what the viewer's shader does per pixel; used by the tests). */
export function applyCdl(c: Cdl, rgb: [number, number, number]): [number, number, number] {
  const v = rgb.map((x, i) => Math.pow(clamp(x * c.slope[i] + c.offset[i], 0, 1), c.power[i]));
  const l = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; // Rec.709 luma, as in the ASC CDL spec
  return v.map((x) => clamp(l + c.saturation * (x - l), 0, 1)) as [number, number, number];
}
