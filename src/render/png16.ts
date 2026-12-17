// Decodes a 16-bit PNG (the companion's frames from a deeper export: Resolve's 10-bit DPX) for the GPU. Browsers decode PNG
// to 8 bits per channel (createImageBitmap), which would throw the extra precision away, so this reads
// the file itself: inflate with DecompressionStream, undo the row filters, then convert each sample to
// a half float (RGB16F texture; 10-bit mantissa: finer than 8-bit everywhere and much finer in the
// shadows). Also builds a box-filtered small copy for the scopes, from the full 16-bit data.
// Pure (no DOM): runs in a worker (png16.worker.ts) and in the tests.

export interface HalfImage {
  width: number;
  height: number;
  /** RGB half floats (IEEE 754 binary16 bits), row 0 at the top. */
  data: Uint16Array<ArrayBuffer>;
  /** The scopes' copy: `small.w` wide, box-filtered. */
  small: { w: number; h: number; data: Uint16Array<ArrayBuffer> };
}

let lut: Uint16Array | null = null;
/** binary16 bits of v/65535 for every 16-bit code value. */
function halfLut(): Uint16Array {
  if (lut) return lut;
  lut = new Uint16Array(65536);
  for (let v = 0; v < 65536; v++) lut[v] = toHalf(v / 65535);
  return lut;
}

/** Round-to-nearest float -> binary16 bits, for 0..1 (no negatives, NaN or overflow needed here). */
export function toHalf(f: number): number {
  if (f <= 0) return 0;
  const f32 = new Float32Array([f]);
  const x = new Uint32Array(f32.buffer)[0];
  const e = ((x >>> 23) & 0xff) - 127 + 15;
  let m = x & 0x7fffff;
  if (e <= 0) { // subnormal half
    if (e < -10) return 0;
    m = (m | 0x800000) >> (1 - e);
    return (m + 0x1000) >> 13;
  }
  const h = (e << 10) | (m >> 13);
  return h + ((m >> 12) & 1); // round half up on the dropped bits (carry into the exponent is right)
}

export function fromHalf(h: number): number {
  const e = (h >> 10) & 0x1f, m = h & 0x3ff;
  return e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15);
}

async function inflate(data: Uint8Array<ArrayBuffer>, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(size);
  let at = 0;
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const n = Math.min(value.length, size - at);
    out.set(n === value.length ? value : value.subarray(0, n), at);
    at += n;
  }
  if (at < size) throw new Error('The frame file is cut short');
  return out;
}

/** Decodes a 16-bit RGB or RGBA PNG (not interlaced). */
export async function decodePng16(file: Uint8Array<ArrayBuffer>, smallW: number): Promise<HalfImage> {
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 33 || dv.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  let width = 0, height = 0, channels = 0;
  const idat: Uint8Array[] = [];
  let idatLen = 0;
  for (let i = 8; i + 8 <= file.length;) {
    const len = dv.getUint32(i);
    const type = String.fromCharCode(file[i + 4], file[i + 5], file[i + 6], file[i + 7]);
    const body = file.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(i + 8); height = dv.getUint32(i + 12);
      const bits = body[8], colorType = body[9], interlace = body[12];
      if (bits !== 16 || (colorType !== 2 && colorType !== 6) || interlace !== 0) throw new Error(`not a 16-bit RGB PNG (${bits}-bit, type ${colorType})`);
      channels = colorType === 6 ? 4 : 3;
    } else if (type === 'IDAT') { idat.push(body); idatLen += len; }
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!width || !height || !idat.length) throw new Error('PNG without image data');
  const packed = new Uint8Array(idatLen);
  let p = 0;
  for (const c of idat) { packed.set(c, p); p += c.length; }

  const bpp = channels * 2, stride = width * bpp;
  const raw = await inflate(packed, (stride + 1) * height);
  unfilter(raw, width, height, bpp);

  const L = halfLut();
  const data = new Uint16Array(width * height * 3);
  const sw = Math.max(1, Math.min(smallW, width)), sh = Math.max(1, Math.round((sw * height) / width));
  const sums = new Float64Array(sw * sh * 3), counts = new Uint32Array(sw * sh);
  const sx = new Int32Array(width);
  for (let x = 0; x < width; x++) sx[x] = Math.min(sw - 1, Math.floor((x * sw) / width));
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1, sRow = Math.min(sh - 1, Math.floor((y * sh) / height)) * sw;
    let o = y * width * 3;
    for (let x = 0; x < width; x++) {
      const i = row + x * bpp;
      const r = (raw[i] << 8) | raw[i + 1], g = (raw[i + 2] << 8) | raw[i + 3], b = (raw[i + 4] << 8) | raw[i + 5];
      data[o++] = L[r]; data[o++] = L[g]; data[o++] = L[b];
      const k = sRow + sx[x];
      sums[k * 3] += r; sums[k * 3 + 1] += g; sums[k * 3 + 2] += b;
      counts[k]++;
    }
  }
  const small = new Uint16Array(sw * sh * 3);
  for (let k = 0; k < sw * sh; k++) {
    const n = counts[k] || 1;
    for (let c = 0; c < 3; c++) small[k * 3 + c] = L[Math.round(sums[k * 3 + c] / n)];
  }
  return { width, height, data, small: { w: sw, h: sh, data: small } };
}

/** PNG row filters, undone in place (each row keeps its leading filter byte). */
export function unfilter(raw: Uint8Array, width: number, height: number, bpp: number) {
  const stride = width * bpp;
  for (let y = 0; y < height; y++) {
    const r = y * (stride + 1), f = raw[r], c = r + 1, pv = c - (stride + 1);
    const hasUp = y > 0;
    switch (f) {
      case 0: break;
      case 1: for (let i = bpp; i < stride; i++) raw[c + i] = (raw[c + i] + raw[c + i - bpp]) & 255; break;
      case 2: if (hasUp) for (let i = 0; i < stride; i++) raw[c + i] = (raw[c + i] + raw[pv + i]) & 255; break;
      case 3:
        for (let i = 0; i < stride; i++) {
          const a = i >= bpp ? raw[c + i - bpp] : 0, b = hasUp ? raw[pv + i] : 0;
          raw[c + i] = (raw[c + i] + ((a + b) >> 1)) & 255;
        }
        break;
      case 4:
        for (let i = 0; i < stride; i++) {
          const a = i >= bpp ? raw[c + i - bpp] : 0, b = hasUp ? raw[pv + i] : 0, cc = hasUp && i >= bpp ? raw[pv + i - bpp] : 0;
          const pp = a + b - cc, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - cc);
          raw[c + i] = (raw[c + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc)) & 255;
        }
        break;
      default: throw new Error(`PNG filter ${f} is not valid`);
    }
  }
}
