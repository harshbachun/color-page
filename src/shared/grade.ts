// The grade model: the Color page values the tablet edits, with Resolve's own ranges and defaults
// (Primaries - Color Wheels, DaVinci Resolve 21). Pure data + pure functions, shared by the tablet UI
// and, later, the PC bridge. Nothing here talks to Resolve.

export type WheelId = 'lift' | 'gamma' | 'gain' | 'offset';
export type ParamId = 'temp' | 'tint' | 'contrast' | 'pivot' | 'saturation' | 'colorBoost' | 'shadows' | 'highlights';
export type HdrZoneId = 'dark' | 'shadow' | 'light' | 'highlight' | 'global';

/** A colour wheel: a master value (Y) plus a per-channel balance (R, G, B), as Resolve shows them. */
export interface WheelValue { y: number; r: number; g: number; b: number }

export interface CurvePoint { x: number; y: number }
export type CurveChannel = 'y' | 'r' | 'g' | 'b';

export interface Grade {
  wheels: Record<WheelId, WheelValue>;
  params: Record<ParamId, number>;
  hdr: Record<HdrZoneId, WheelValue>;
  curves: Record<CurveChannel, CurvePoint[]>;
}

export interface WheelSpec {
  id: WheelId;
  label: string;
  /** Neutral value of every channel. */
  neutral: number;
  /** Channel change when the puck is at the rim (strongest push). */
  chromaRange: number;
  /** Master change per full sweep of the jog strip. */
  masterRange: number;
  /** Offset has no Y readout in Resolve: its master moves R, G and B together. */
  hasY: boolean;
  decimals: number;
}

export const WHEELS: readonly WheelSpec[] = [
  { id: 'lift', label: 'Lift', neutral: 0, chromaRange: 0.5, masterRange: 1, hasY: true, decimals: 2 },
  { id: 'gamma', label: 'Gamma', neutral: 0, chromaRange: 0.5, masterRange: 1, hasY: true, decimals: 2 },
  { id: 'gain', label: 'Gain', neutral: 1, chromaRange: 0.5, masterRange: 1, hasY: true, decimals: 2 },
  { id: 'offset', label: 'Offset', neutral: 25, chromaRange: 12.5, masterRange: 25, hasY: false, decimals: 2 },
];

export interface ParamSpec {
  id: ParamId;
  label: string;
  min: number;
  max: number;
  def: number;
  decimals: number;
  /** Value change for a drag across the full control width. */
  dragRange: number;
  /** Small gradient under the value, as in Resolve (e.g. blue-to-orange for Temp). */
  hint: string;
}

export const PARAMS: readonly ParamSpec[] = [
  { id: 'temp', label: 'Temp', min: -4000, max: 4000, def: 0, decimals: 1, dragRange: 2000, hint: 'linear-gradient(90deg,#3a7bd5,#9aa0a6,#f39c34)' },
  { id: 'tint', label: 'Tint', min: -100, max: 100, def: 0, decimals: 2, dragRange: 60, hint: 'linear-gradient(90deg,#2ecc71,#9aa0a6,#d147a3)' },
  { id: 'contrast', label: 'Contrast', min: 0, max: 2, def: 1, decimals: 3, dragRange: 0.6, hint: 'linear-gradient(90deg,#000,#fff)' },
  { id: 'pivot', label: 'Pivot', min: 0, max: 1, def: 0.435, decimals: 3, dragRange: 0.4, hint: 'linear-gradient(90deg,#222,#bbb)' },
  { id: 'saturation', label: 'Saturation', min: 0, max: 100, def: 50, decimals: 2, dragRange: 50, hint: 'linear-gradient(90deg,#888,#e74c3c,#f1c40f,#2ecc71,#3498db,#9b59b6)' },
  { id: 'colorBoost', label: 'Color Boost', min: -100, max: 100, def: 0, decimals: 2, dragRange: 80, hint: 'linear-gradient(90deg,#888,#e05c9c,#5c8ee0)' },
  { id: 'shadows', label: 'Shadows', min: -100, max: 100, def: 0, decimals: 2, dragRange: 80, hint: 'linear-gradient(90deg,#000,#555)' },
  { id: 'highlights', label: 'Highlights', min: -100, max: 100, def: 0, decimals: 2, dragRange: 80, hint: 'linear-gradient(90deg,#999,#fff)' },
];

export const HDR_ZONES: readonly { id: HdrZoneId; label: string; range: string }[] = [
  // descriptive only: Resolve's zone boundaries are configurable and not modelled here
  { id: 'dark', label: 'Dark', range: 'Deepest shadows' },
  { id: 'shadow', label: 'Shadow', range: 'Shadows' },
  { id: 'light', label: 'Light', range: 'Upper mids' },
  { id: 'highlight', label: 'Highlight', range: 'Highlights' },
  { id: 'global', label: 'Global', range: 'All tones' },
];

export const wheelSpec = (id: WheelId) => WHEELS.find((w) => w.id === id)!;
export const paramSpec = (id: ParamId) => PARAMS.find((p) => p.id === id)!;

const neutralWheel = (n: number): WheelValue => ({ y: n, r: n, g: n, b: n });
export const identityCurve = (): CurvePoint[] => [{ x: 0, y: 0 }, { x: 1, y: 1 }];

export function defaultGrade(): Grade {
  return {
    wheels: { lift: neutralWheel(0), gamma: neutralWheel(0), gain: neutralWheel(1), offset: neutralWheel(25) },
    params: Object.fromEntries(PARAMS.map((p) => [p.id, p.def])) as Record<ParamId, number>,
    hdr: { dark: neutralWheel(0), shadow: neutralWheel(0), light: neutralWheel(0), highlight: neutralWheel(0), global: neutralWheel(0) },
    curves: { y: identityCurve(), r: identityCurve(), g: identityCurve(), b: identityCurve() },
  };
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---- Wheel geometry ------------------------------------------------------------------------------
// The puck position is a colour-difference vector, laid out like a vectorscope (Rec.709): +x = Cb
// (towards blue), +y up = Cr (towards red). So red sits at ~103 degrees, as on Resolve's wheels.

const KR = 0.2126, KB = 0.0722, KG = 1 - KR - KB;

/** Channel offsets (sum-weighted to zero luma) for a puck at (x, y) in the unit disc, y up. */
export function puckToBalance(x: number, y: number): { r: number; g: number; b: number } {
  const cb = x, cr = y;
  const r = 2 * (1 - KR) * cr;
  const b = 2 * (1 - KB) * cb;
  const g = -(KR * r + KB * b) / KG;
  // Scale so the rim (|v| = 1) gives a strongest channel push of about 1.
  const s = 1 / 1.6;
  return { r: r * s, g: g * s, b: b * s };
}

/** Inverse of puckToBalance: where the puck sits for a wheel value (ignores the master). */
export function balanceToPuck(w: WheelValue, spec: WheelSpec): { x: number; y: number } {
  const base = wheelMaster(w, spec);
  const k = spec.chromaRange;
  const dr = (w.r - base) / k, db = (w.b - base) / k;
  const s = 1.6;
  return { x: (db * s) / (2 * (1 - KB)), y: (dr * s) / (2 * (1 - KR)) };
}

/** Wheel value from a puck position plus a master. Keeps the puck inside the unit disc. */
export function wheelFromPuck(x: number, y: number, master: number, spec: WheelSpec): WheelValue {
  const len = Math.hypot(x, y);
  if (len > 1) { x /= len; y /= len; }
  const bal = puckToBalance(x, y);
  const k = spec.chromaRange;
  return { y: master, r: master + bal.r * k, g: master + bal.g * k, b: master + bal.b * k };
}

/** The master of a wheel: Resolve's Y for lift/gamma/gain; for offset (no Y) the luma-weighted
 *  mean of R, G, B, which is what the puck leaves unchanged. */
export function wheelMaster(w: WheelValue, spec: WheelSpec) {
  return spec.hasY ? w.y : KR * w.r + KG * w.g + KB * w.b;
}

/** Hue ring colour at a screen angle (radians, 0 = right, counter-clockwise, y up). */
export function ringColour(angle: number): [number, number, number] {
  const bal = puckToBalance(Math.cos(angle), Math.sin(angle));
  const m = Math.max(bal.r, bal.g, bal.b), n = Math.min(bal.r, bal.g, bal.b);
  const norm = (v: number) => Math.round(((v - n) / (m - n || 1)) * 255);
  return [norm(bal.r), norm(bal.g), norm(bal.b)];
}

export function isWheelNeutral(w: WheelValue, spec: WheelSpec) {
  const e = 1e-6;
  return [w.y, w.r, w.g, w.b].every((v) => Math.abs(v - spec.neutral) < e);
}

/** Fixed-width readout, e.g. -0.00 is shown as 0.00 */
export function fmt(v: number, decimals: number) {
  const s = v.toFixed(decimals);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}
