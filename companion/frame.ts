// Frames from Resolve, made ready for the tablet. The link script asks Resolve for a DPX (10-bit; its
// PNG and TIFF exports are 8-bit) and falls back to PNG. Whatever arrives is read here, and the tablet
// gets a PNG: 16 bits per channel when the file had more than 8 (10-bit DPX, 16-bit TIFF), else 8.
// FrameInfo.bitDepth says what Resolve really exported. Only Node's standard library: DPX and TIFF
// (baseline strips; none / LZW / Deflate / PackBits; predictor) are read by hand, PNG written with zlib.
import * as fs from 'node:fs';
import { promisify } from 'node:util';
import * as zlib from 'node:zlib';

const inflate = promisify(zlib.inflate), deflate = promisify(zlib.deflate);

export interface Raster {
  width: number;
  height: number;
  bits: 8 | 16;
  /** RGB samples, row by row; 16-bit samples big-endian (as PNG stores them). */
  rgb: Buffer;
}

// ── TIFF ─────────────────────────────────────────────────────────────────────────────────────────

const TAG = {
  width: 256, height: 257, bits: 258, compression: 259, photometric: 262, stripOffsets: 273, spp: 277,
  rowsPerStrip: 278, stripBytes: 279, planar: 284, predictor: 317, sampleFormat: 339, tileWidth: 322,
} as const;

export const isTiff = (b: Buffer) => b.length > 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42));
export const isPng = (b: Buffer) => b.length > 33 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR';

export function readTiff(b: Buffer): Raster {
  if (!isTiff(b)) throw new Error('not a TIFF');
  const le = b[0] === 0x49;
  const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const ifd = u32(4);
  const n = u16(ifd);
  const tags = new Map<number, number[]>();
  const SIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 16: 8 };
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
    const size = SIZE[type];
    if (!size) continue; // rationals, ASCII...: not needed
    const at = size * count <= 4 ? e + 8 : u32(e + 8);
    const vals: number[] = [];
    for (let k = 0; k < count; k++) {
      const o = at + k * size;
      vals.push(size === 1 ? b[o] : size === 2 ? u16(o) : u32(o));
    }
    tags.set(tag, vals);
  }
  const one = (t: number, d?: number) => { const v = tags.get(t)?.[0] ?? d; if (v === undefined) throw new Error(`TIFF without tag ${t}`); return v; };
  const width = one(TAG.width), height = one(TAG.height);
  const spp = one(TAG.spp, 1);
  const bits = one(TAG.bits, 1);
  const compression = one(TAG.compression, 1);
  const predictor = one(TAG.predictor, 1);
  if (tags.has(TAG.tileWidth)) throw new Error('tiled TIFF is not supported');
  if (one(TAG.planar, 1) !== 1) throw new Error('planar TIFF is not supported');
  if (one(TAG.sampleFormat, 1) !== 1) throw new Error('only integer TIFF samples are supported');
  if (bits !== 8 && bits !== 16) throw new Error(`${bits}-bit TIFF is not supported`);
  if (!(spp >= 3 || spp === 1)) throw new Error(`TIFF with ${spp} channels is not supported`);
  const photometric = one(TAG.photometric, spp >= 3 ? 2 : 1);
  if (spp >= 3 ? photometric !== 2 : photometric !== 1) throw new Error(`TIFF colour type ${photometric} is not supported`);

  const offsets = tags.get(TAG.stripOffsets) ?? [], counts = tags.get(TAG.stripBytes) ?? [];
  if (!offsets.length || offsets.length !== counts.length) throw new Error('TIFF without strips');
  const rowBytes = width * spp * (bits / 8);
  const rowsPerStrip = Math.min(one(TAG.rowsPerStrip, height), height);
  const raw = Buffer.alloc(rowBytes * height);
  let pos = 0;
  for (let s = 0; s < offsets.length && pos < raw.length; s++) {
    const src = b.subarray(offsets[s], offsets[s] + counts[s]);
    const want = Math.min(rowsPerStrip * rowBytes, raw.length - pos);
    let data: Buffer;
    if (compression === 1) data = src;
    else if (compression === 5) data = lzwDecode(src, want);
    else if (compression === 8 || compression === 32946) data = zlib.inflateSync(src);
    else if (compression === 32773) data = packBitsDecode(src, want);
    else throw new Error(`TIFF compression ${compression} is not supported`);
    data.copy(raw, pos, 0, Math.min(want, data.length));
    pos += want;
  }
  if (predictor === 2) undoPredictor(raw, width, height, spp, bits, le);
  else if (predictor !== 1) throw new Error(`TIFF predictor ${predictor} is not supported`);

  // To RGB, big-endian: drop alpha / extra samples, spread grey to three channels.
  const bps = bits / 8, rgb = Buffer.alloc(width * height * 3 * bps);
  for (let p = 0, o = 0; p < width * height; p++) {
    for (let c = 0; c < 3; c++) {
      const i = (p * spp + (spp === 1 ? 0 : c)) * bps;
      if (bps === 1) rgb[o++] = raw[i];
      else { const v = le ? raw[i] | (raw[i + 1] << 8) : (raw[i] << 8) | raw[i + 1]; rgb[o++] = v >> 8; rgb[o++] = v & 255; }
    }
  }
  return { width, height, bits, rgb };
}

function undoPredictor(raw: Buffer, width: number, height: number, spp: number, bits: number, le: boolean) {
  const rowBytes = width * spp * (bits / 8);
  for (let y = 0; y < height; y++) {
    const r = y * rowBytes;
    if (bits === 8) {
      for (let i = spp; i < width * spp; i++) raw[r + i] = (raw[r + i] + raw[r + i - spp]) & 255;
    } else {
      const get = (k: number) => (le ? raw.readUInt16LE(r + k * 2) : raw.readUInt16BE(r + k * 2));
      const put = (k: number, v: number) => (le ? raw.writeUInt16LE(v, r + k * 2) : raw.writeUInt16BE(v, r + k * 2));
      for (let i = spp; i < width * spp; i++) put(i, (get(i) + get(i - spp)) & 0xffff);
    }
  }
}

function packBitsDecode(src: Buffer, want: number): Buffer {
  const out = Buffer.alloc(want);
  let i = 0, o = 0;
  while (i < src.length && o < want) {
    const n = (src[i++] << 24) >> 24;
    if (n >= 0) { src.copy(out, o, i, i + n + 1); o += n + 1; i += n + 1; }
    else if (n !== -128) { out.fill(src[i++], o, Math.min(want, o + 1 - n)); o += 1 - n; }
  }
  return out;
}

/** TIFF LZW: MSB-first codes, 9 to 12 bits, Clear = 256, EOI = 257, code width grows one code early. */
export function lzwDecode(src: Buffer, want: number): Buffer {
  const out = Buffer.alloc(want);
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), length = new Uint16Array(4096);
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; length[i] = 1; }
  let o = 0, bitPos = 0, next = 258, width = 9, old = -1;
  const totalBits = src.length * 8;
  const read = () => {
    if (bitPos + width > totalBits) return 257;
    let v = 0;
    for (let k = 0; k < width; k++, bitPos++) v = (v << 1) | ((src[bitPos >> 3] >> (7 - (bitPos & 7))) & 1);
    return v;
  };
  const first = (code: number) => { while (prefix[code] >= 0) code = prefix[code]; return suffix[code]; };
  const emit = (code: number) => {
    const len = length[code];
    if (o + len > want) { let c = code; for (let k = len - 1; k >= 0; k--, c = prefix[c]) if (o + k < want) out[o + k] = suffix[c]; o = want; return; }
    let c = code;
    for (let k = len - 1; k >= 0; k--) { out[o + k] = suffix[c]; c = prefix[c]; }
    o += len;
  };
  for (;;) {
    const code = read();
    if (code === 257 || o >= want) break;
    if (code === 256) { next = 258; width = 9; old = -1; continue; }
    // Corrupt data must fail, not loop: a code past the table, or a first code that is not a byte,
    // could make a prefix chain point back at itself.
    if (old === -1 ? code > 255 : code > next) throw new Error('corrupt LZW data in the TIFF');
    if (old === -1) { emit(code); old = code; continue; }
    if (code < next) {
      emit(code);
      if (next < 4096) { prefix[next] = old; suffix[next] = first(code); length[next] = length[old] + 1; next++; }
    } else {
      if (next < 4096) { prefix[next] = old; suffix[next] = first(old); length[next] = length[old] + 1; next++; }
      emit(code);
    }
    old = code;
    if (next + 1 >= 1 << width && width < 12) width++;
  }
  return out;
}

// ── DPX ──────────────────────────────────────────────────────────────────────────────────────────
// Resolve 21 free writes DPX as 10-bit RGB, three samples filled into each 32-bit word (method A: the
// samples in the top 30 bits). Its TIFF, PNG, PPM and BMP exports are 8-bit (checked 17 Dec 2026), so
// DPX is the one deeper format. 10-bit samples are widened to 16 (v << 6 | v >> 4) for the PNG.

export const isDpx = (b: Buffer) => b.length > 2048 && (b.toString('latin1', 0, 4) === 'SDPX' || b.toString('latin1', 0, 4) === 'XPDS');

export function readDpx(b: Buffer): Raster & { sourceBits: number } {
  if (!isDpx(b)) throw new Error('not a DPX');
  const be = b.toString('latin1', 0, 4) === 'SDPX';
  const u16 = (o: number) => (be ? b.readUInt16BE(o) : b.readUInt16LE(o));
  const u32 = (o: number) => (be ? b.readUInt32BE(o) : b.readUInt32LE(o));
  const orientation = u16(768), elements = u16(770);
  const width = u32(772), height = u32(776);
  if (elements < 1) throw new Error('DPX without image');
  const descriptor = b[800], bits = b[803], packing = u16(804), encoding = u16(806);
  let data = u32(808);
  if (data === 0 || data === 0xffffffff) data = u32(4);
  if (orientation !== 0) throw new Error(`DPX orientation ${orientation} is not supported`);
  if (descriptor !== 50) throw new Error(`DPX descriptor ${descriptor} is not supported (RGB only)`);
  if (encoding !== 0) throw new Error('run-length DPX is not supported');
  const rgb = Buffer.alloc(width * height * 6);
  let o = 0;
  const put = (v16: number) => { rgb[o++] = v16 >> 8; rgb[o++] = v16 & 255; };
  if (bits === 10 && packing === 1) {
    if (data + width * height * 4 > b.length) throw new Error('DPX file is cut short');
    for (let i = 0, at = data; i < width * height; i++, at += 4) {
      const w = u32(at);
      for (const shift of [22, 12, 2]) { const v = (w >> shift) & 0x3ff; put((v << 6) | (v >> 4)); }
    }
  } else if (bits === 16) {
    if (data + width * height * 6 > b.length) throw new Error('DPX file is cut short');
    for (let i = 0; i < width * height * 3; i++) put(u16(data + i * 2));
  } else if (bits === 8) {
    for (let i = 0; i < width * height * 3; i++) { const v = b[data + i]; put((v << 8) | v); }
  } else throw new Error(`${bits}-bit DPX with packing ${packing} is not supported`);
  return { width, height, bits: 16, rgb, sourceBits: bits };
}

// ── PNG ──────────────────────────────────────────────────────────────────────────────────────────

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(data, zlib.crc32(type)) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** An RGB PNG, 8 or 16 bits per channel. Each row uses the Sub filter (cheap to undo on the tablet,
 *  and several times smaller than no filter on camera images). */
export async function writePng(r: Raster): Promise<Buffer> {
  const bpp = 3 * (r.bits / 8), stride = r.width * bpp;
  const filtered = Buffer.alloc((stride + 1) * r.height);
  for (let y = 0; y < r.height; y++) {
    const src = y * stride, dst = y * (stride + 1);
    filtered[dst] = 1; // Sub
    for (let i = 0; i < stride; i++) filtered[dst + 1 + i] = (r.rgb[src + i] - (i >= bpp ? r.rgb[src + i - bpp] : 0)) & 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(r.width, 0);
  ihdr.writeUInt32BE(r.height, 4);
  ihdr[8] = r.bits; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', await deflate(filtered, { level: 4 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Resolve writes PNGs uncompressed (6 MB for HD, 25 MB for UHD); recompressing the image data
 *  losslessly makes them several times smaller for Wi-Fi. */
async function repackPng(buf: Buffer): Promise<Buffer> {
  const before: Buffer[] = [], after: Buffer[] = [], idat: Buffer[] = [];
  for (let i = 8; i + 12 <= buf.length;) {
    const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8);
    const c = buf.subarray(i, i + 12 + len);
    if (type === 'IDAT') idat.push(buf.subarray(i + 8, i + 8 + len));
    else (idat.length ? after : before).push(c);
    i += 12 + len;
  }
  const old = Buffer.concat(idat);
  const packed = await deflate(await inflate(old), { level: 6 });
  if (packed.length >= old.length) return buf;
  return Buffer.concat([buf.subarray(0, 8), ...before, chunk('IDAT', packed), ...after]);
}

/** `bitDepth`: what Resolve exported (8, 10 or 16); the PNG is 16-bit whenever that is over 8. */
export interface ReadyFrame { width: number; height: number; bitDepth: 8 | 10 | 16; bytes: number }

/** Turns what Resolve exported (`src`, TIFF or PNG) into the PNG the tablet downloads (`dest`).
 *  `src` is removed when it is not `dest`. */
export async function prepareFrame(src: string, dest: string): Promise<ReadyFrame> {
  const buf = fs.readFileSync(src);
  let out: Buffer, width: number, height: number, bitDepth: 8 | 10 | 16;
  if (isDpx(buf)) {
    const r = readDpx(buf);
    out = await writePng(r);
    ({ width, height } = r);
    bitDepth = r.sourceBits >= 16 ? 16 : r.sourceBits >= 10 ? 10 : 8;
  } else if (isTiff(buf)) {
    const r = readTiff(buf);
    out = await writePng(r);
    ({ width, height } = r);
    bitDepth = r.bits;
  } else if (isPng(buf)) {
    width = buf.readUInt32BE(16); height = buf.readUInt32BE(20);
    const bits = buf[24], colorType = buf[25];
    if (bits === 16 && (colorType === 2 || colorType === 6)) bitDepth = 16;
    else if (bits === 8 && (colorType === 2 || colorType === 6)) bitDepth = 8;
    else throw new Error(`PNG with ${bits}-bit colour type ${colorType} is not supported`);
    out = await repackPng(buf);
  } else throw new Error('neither DPX, TIFF nor PNG');
  fs.writeFileSync(dest, out);
  if (src !== dest) fs.rmSync(src, { force: true });
  return { width, height, bitDepth, bytes: out.length };
}
