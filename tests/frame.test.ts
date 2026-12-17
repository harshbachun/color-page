// 16-bit frames: the companion reads Resolve's TIFF (or PNG) and writes a PNG; the tablet decodes it to
// half floats. These build small TIFFs by hand in each layout the reader accepts.
import { deflateSync } from 'node:zlib';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lzwDecode, prepareFrame, readDpx, readTiff, writePng, type Raster } from '../companion/frame.ts';
import { decodePng16, fromHalf, toHalf } from '../src/render/png16';

const W = 37, H = 5; // odd width: rows that are not 4-byte aligned
/** Deterministic test image, 16-bit code values per channel. */
const value = (x: number, y: number, c: number) => (x * 1733 + y * 9001 + c * 20011 + ((x * y) % 7) * 13) & 0xffff;

/** Packs interleaved samples (spp per pixel) in the given byte order and bit depth. */
function samples(bits: 8 | 16, spp: number, le: boolean): Buffer {
  const b = Buffer.alloc(W * H * spp * (bits / 8));
  let o = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < spp; c++) {
    const v = c < 3 ? value(x, y, c) : 0xffff;
    if (bits === 8) b[o++] = v >> 8;
    else { if (le) b.writeUInt16LE(v, o); else b.writeUInt16BE(v, o); o += 2; }
  }
  return b;
}

function predict(raw: Buffer, bits: 8 | 16, spp: number, le: boolean): Buffer {
  const out = Buffer.from(raw), rowBytes = W * spp * (bits / 8);
  for (let y = 0; y < H; y++) for (let i = W * spp - 1; i >= spp; i--) {
    const r = y * rowBytes;
    if (bits === 8) out[r + i] = (raw[r + i] - raw[r + i - spp]) & 255;
    else {
      const get = (k: number) => (le ? raw.readUInt16LE(r + k * 2) : raw.readUInt16BE(r + k * 2));
      const v = (get(i) - get(i - spp)) & 0xffff;
      if (le) out.writeUInt16LE(v, r + i * 2); else out.writeUInt16BE(v, r + i * 2);
    }
  }
  return out;
}

function packBits(src: Buffer): Buffer { // literal runs only: valid PackBits
  const out: number[] = [];
  for (let i = 0; i < src.length; i += 128) { const n = Math.min(128, src.length - i); out.push(n - 1, ...src.subarray(i, i + n)); }
  return Buffer.from(out);
}

/** TIFF LZW encoder, as libtiff writes it: MSB first; the width grows once the table reaches the
 *  next power of two (the decoder, one entry behind, grows one entry early: "early change"). */
function lzw(src: Buffer): Buffer {
  const bits: number[] = [];
  let width = 9;
  const put = (code: number) => { for (let k = width - 1; k >= 0; k--) bits.push((code >> k) & 1); };
  let dict = new Map<string, number>(), next = 258;
  const reset = () => { dict = new Map(); for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i); next = 258; width = 9; };
  reset(); put(256);
  let w = '';
  for (const byte of src) {
    const c = String.fromCharCode(byte), wc = w + c;
    if (dict.has(wc)) { w = wc; continue; }
    put(dict.get(w)!);
    dict.set(wc, next++);
    if (next >= 1 << width && width < 12) width++;
    if (next >= 4094) { put(256); reset(); }
    w = c;
  }
  if (w) { put(dict.get(w)!); next++; if (next >= 1 << width && width < 12) width++; }
  put(257);
  const out = Buffer.alloc(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => { if (b) out[i >> 3] |= 0x80 >> (i & 7); });
  return out;
}

function tiff(opts: { bits: 8 | 16; spp: number; le: boolean; compression: number; predictor?: number; strips?: number }): Buffer {
  const { bits, spp, le, compression, predictor = 1, strips = 1 } = opts;
  let raw = samples(bits, spp, le);
  if (predictor === 2) raw = predict(raw, bits, spp, le);
  const rowBytes = W * spp * (bits / 8), rps = Math.ceil(H / strips);
  const parts: Buffer[] = [];
  for (let y = 0; y < H; y += rps) {
    const s = raw.subarray(y * rowBytes, Math.min(H, y + rps) * rowBytes);
    parts.push(compression === 1 ? s : compression === 5 ? lzw(s) : compression === 8 ? deflateSync(s) : packBits(s));
  }
  const u16 = (v: number) => { const b = Buffer.alloc(2); if (le) b.writeUInt16LE(v); else b.writeUInt16BE(v); return b; };
  const u32 = (v: number) => { const b = Buffer.alloc(4); if (le) b.writeUInt32LE(v); else b.writeUInt32BE(v); return b; };
  const header = Buffer.concat([Buffer.from(le ? 'II' : 'MM', 'latin1'), u16(42), u32(8)]);
  const entries: [number, number, number[]][] = [ // tag, type (3 short / 4 long), values
    [256, 4, [W]], [257, 4, [H]], [258, 3, Array(spp).fill(bits)], [259, 3, [compression]], [262, 3, [spp >= 3 ? 2 : 1]],
    [273, 4, []], [277, 3, [spp]], [278, 4, [rps]], [279, 4, parts.map((p) => p.length)], [284, 3, [1]], [317, 3, [predictor]],
  ];
  entries[5][2] = parts.map(() => 0); // strip offsets: filled in once the layout is known
  const width = (type: number) => (type === 3 ? 2 : 4);
  const ifdSize = 2 + entries.length * 12 + 4;
  const extrasSize = entries.reduce((n, [, t, v]) => n + (width(t) * v.length > 4 ? width(t) * v.length : 0), 0);
  let at = 8 + ifdSize + extrasSize;
  entries[5][2] = parts.map((p) => { const o = at; at += p.length; return o; });
  let cursor = 8 + ifdSize;
  const ifd: Buffer[] = [u16(entries.length)], extras: Buffer[] = [];
  for (const [tag, type, vals] of entries) {
    const size = width(type) * vals.length;
    const enc = Buffer.concat(vals.map((v) => (type === 3 ? u16(v) : u32(v))));
    let field: Buffer;
    if (size <= 4) field = Buffer.concat([enc, Buffer.alloc(4 - size)]);
    else { field = u32(cursor); extras.push(enc); cursor += size; }
    ifd.push(u16(tag), u16(type), u32(vals.length), field);
  }
  ifd.push(u32(0));
  return Buffer.concat([header, ...ifd, ...extras, ...parts]);
}

const expected = (bits: 8 | 16) => {
  const r = Buffer.alloc(W * H * 3 * (bits / 8));
  let o = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    const v = value(x, y, c);
    if (bits === 8) r[o++] = v >> 8; else { r.writeUInt16BE(v, o); o += 2; }
  }
  return r;
};

describe('TIFF from Resolve', () => {
  const cases: [string, Parameters<typeof tiff>[0]][] = [
    ['16-bit RGB, little-endian, uncompressed', { bits: 16, spp: 3, le: true, compression: 1 }],
    ['16-bit RGBA, big-endian, uncompressed, 2 strips', { bits: 16, spp: 4, le: false, compression: 1, strips: 2 }],
    ['16-bit RGB, Deflate + predictor', { bits: 16, spp: 3, le: true, compression: 8, predictor: 2 }],
    ['16-bit RGB, LZW, 3 strips', { bits: 16, spp: 3, le: true, compression: 5, strips: 3 }],
    ['16-bit RGB, PackBits', { bits: 16, spp: 3, le: false, compression: 32773 }],
    ['8-bit RGB, LZW + predictor', { bits: 8, spp: 3, le: true, compression: 5, predictor: 2 }],
  ];
  for (const [name, o] of cases) {
    it(name, () => {
      const r = readTiff(tiff(o));
      expect([r.width, r.height, r.bits]).toEqual([W, H, o.bits]);
      expect(r.rgb.equals(expected(o.bits))).toBe(true);
    });
  }

  it('LZW decodes long, repetitive data (code width changes, table reset)', () => {
    const src = Buffer.alloc(40_000);
    for (let i = 0; i < src.length; i++) src[i] = (i * 7) % 251 ^ (i >> 9);
    expect(lzwDecode(lzw(src), src.length).equals(src)).toBe(true);
  });

  it('corrupt LZW data fails instead of hanging the companion', () => {
    const junk = Buffer.alloc(4000);
    for (let i = 0; i < junk.length; i++) junk[i] = (i * 151 + 7) & 255;
    expect(() => lzwDecode(junk, 100_000)).toThrow(/corrupt/);
  });
});

describe('16-bit PNG to the tablet', () => {
  it('half floats are within half precision of the 16-bit value', () => {
    for (let v = 0; v < 65536; v += 97) {
      const f = v / 65535, back = fromHalf(toHalf(f));
      expect(Math.abs(back - f)).toBeLessThanOrEqual(Math.max(f * 2 ** -11, 2 ** -25));
    }
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(0)).toBe(0);
  });

  it('companion PNG decodes on the tablet to the same values, with a box-filtered scopes copy', async () => {
    const r: Raster = { width: W, height: H, bits: 16, rgb: expected(16) };
    const png = await writePng(r);
    const img = await decodePng16(new Uint8Array(png), 8);
    expect([img.width, img.height]).toEqual([W, H]);
    let worst = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      const f = value(x, y, c) / 65535;
      worst = Math.max(worst, Math.abs(fromHalf(img.data[(y * W + x) * 3 + c]) - f));
    }
    expect(worst).toBeLessThan(2 ** -11);
    expect([img.small.w, img.small.h]).toEqual([8, 1]);
    // first scopes pixel = mean of its box (x 0..4, all rows), red
    let sum = 0, n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.floor((x * 8) / W) === 0) { sum += value(x, y, 0); n++; }
    expect(Math.abs(fromHalf(img.small.data[0]) - sum / n / 65535)).toBeLessThan(2 ** -10);
  });

  it('prepareFrame keeps the depth Resolve exported, and refuses what it cannot read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-frame-'));
    const src = path.join(dir, 'a.tif'), dest = path.join(dir, 'a.png');
    fs.writeFileSync(src, tiff({ bits: 16, spp: 3, le: true, compression: 1 }));
    const f = await prepareFrame(src, dest);
    expect(f).toMatchObject({ width: W, height: H, bitDepth: 16 });
    expect(fs.existsSync(src)).toBe(false);
    const back = await decodePng16(new Uint8Array(fs.readFileSync(dest)), 480);
    expect(back.width).toBe(W);

    fs.writeFileSync(src, tiff({ bits: 8, spp: 3, le: true, compression: 1 }));
    expect((await prepareFrame(src, dest)).bitDepth).toBe(8);

    fs.writeFileSync(src, Buffer.from('not an image'));
    await expect(prepareFrame(src, dest)).rejects.toThrow(/neither DPX, TIFF nor PNG/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

/** A DPX laid out as Resolve 21 writes it: big-endian, 10-bit RGB, filled method A, data at 8192. */
function dpx10(): Buffer {
  const b = Buffer.alloc(8192 + W * H * 4);
  b.write('SDPX', 0, 'latin1');
  b.writeUInt32BE(8192, 4);
  b.writeUInt16BE(0, 768); b.writeUInt16BE(1, 770); b.writeUInt32BE(W, 772); b.writeUInt32BE(H, 776);
  b[800] = 50; b[803] = 10; b.writeUInt16BE(1, 804); b.writeUInt16BE(0, 806); b.writeUInt32BE(8192, 808);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, bl] = [0, 1, 2].map((c) => value(x, y, c) >> 6);
    b.writeUInt32BE(((r << 22) | (g << 12) | (bl << 2)) >>> 0, 8192 + (y * W + x) * 4);
  }
  return b;
}

describe('DPX from Resolve (10-bit)', () => {
  it('reads filled 10-bit RGB and widens it to 16 bits', () => {
    const r = readDpx(dpx10());
    expect([r.width, r.height, r.sourceBits]).toEqual([W, H, 10]);
    for (const [x, y, c] of [[0, 0, 0], [5, 3, 1], [W - 1, H - 1, 2]]) {
      const v10 = value(x, y, c) >> 6;
      expect(r.rgb.readUInt16BE(((y * W + x) * 3 + c) * 2)).toBe((v10 << 6) | (v10 >> 4));
    }
  });

  it('is served as a 16-bit PNG and reported as 10-bit', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-dpx-'));
    const src = path.join(dir, 'a.dpx'), dest = path.join(dir, 'a.png');
    fs.writeFileSync(src, dpx10());
    expect(await prepareFrame(src, dest)).toMatchObject({ width: W, height: H, bitDepth: 10 });
    const img = await decodePng16(new Uint8Array(fs.readFileSync(dest)), 480);
    const v10 = value(5, 3, 1) >> 6;
    expect(Math.abs(fromHalf(img.data[(3 * W + 5) * 3 + 1]) - v10 / 1023)).toBeLessThan(2 ** -11);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
