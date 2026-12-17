// Grades the frame from Resolve on the GPU (WebGL2), at full resolution, every time a control moves:
// the ASC CDL from src/shared/cdl.ts, per pixel, the same CDL "Push to Resolve" writes. A small copy
// (SAMPLE_W wide) is graded the same way and read back for the scopes, at most ~15 times a second.
//
// One renderer for the app: its canvas is moved into the viewer, so the frame survives re-renders.
//
// Frames come as an ImageBitmap (8-bit, from the browser's PNG decoder) or as half floats (deeper
// frames, Resolve's 10-bit DPX, through png16.ts): RGB16F textures, graded in float, so pushing a
// grade far does not band the way an 8-bit source does. The scopes' copy of a 16-bit frame comes pre-filtered with it (a half-float
// texture cannot have mipmaps without an extension).
import { IDENTITY_CDL, type Cdl } from '../shared/cdl';
import type { HalfImage } from './png16';

export const SAMPLE_W = 480;

/** A frame for the GPU. */
export type FrameImage = { kind: 'bitmap'; bitmap: ImageBitmap } | ({ kind: 'half' } & HalfImage);
const dims = (f: FrameImage) => (f.kind === 'bitmap' ? { w: f.bitmap.width, h: f.bitmap.height } : { w: f.width, h: f.height });
const SAMPLE_EVERY_MS = 66;

const VS = `#version 300 es
in vec2 p;
out vec2 uv;
void main() {
  uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); // image row 0 is the top
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// ASC CDL: out = clamp(in * slope + offset)^power, then saturation around Rec.709 luma.
const FS = `#version 300 es
precision highp float;
uniform sampler2D img;
uniform vec3 slope, offs, pw;
uniform float sat;
in vec2 uv;
out vec4 o;
void main() {
  vec3 c = texture(img, uv).rgb;
  c = pow(clamp(c * slope + offs, 0.0, 1.0), pw);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  o = vec4(clamp(vec3(l) + sat * (c - vec3(l)), 0.0, 1.0), 1.0);
}`;

export type SampleListener = (px: Uint8ClampedArray, w: number, h: number) => void;

class Renderer {
  readonly canvas = document.createElement('canvas');
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private sampleTex: WebGLTexture | null = null;
  /** 16-bit frames: the small, pre-filtered copy the scopes are graded from. */
  private smallTex: WebGLTexture | null = null;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private image: FrameImage | null = null;
  private cdl: Cdl = IDENTITY_CDL;
  private sw = 0; private sh = 0;
  private sample: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private raf = 0; private sampleTimer = 0; private lastSample = 0;
  private listeners = new Set<SampleListener>();
  /** Why the GPU path is unavailable, if it is. */
  error: string | null = null;

  constructor() {
    this.canvas.className = 'viewer-canvas';
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.init(); if (this.image) this.upload(this.image); });
    this.init();
  }

  private init() {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) { this.error = 'This tablet has no WebGL2, which the viewer needs.'; return; }
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    this.prog = prog;
    for (const n of ['img', 'slope', 'offs', 'pw', 'sat']) this.u[n] = gl.getUniformLocation(prog, n);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle covers the view
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture();
    this.fbo = gl.createFramebuffer();
    this.sampleTex = gl.createTexture();
    this.smallTex = gl.createTexture();
  }

  /** Shows a new frame. Throws if the GPU cannot hold it. */
  setImage(img: FrameImage) {
    if (this.image?.kind === 'bitmap') this.image.bitmap.close();
    this.image = img;
    this.upload(img);
    this.schedule();
  }

  private upload(img: FrameImage) {
    const gl = this.gl;
    if (!gl) throw new Error(this.error ?? 'The GPU is not available');
    const { w, h } = dims(img);
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (w > max || h > max) throw new Error(`The frame is ${w}×${h}; this tablet's GPU takes up to ${max}`);
    this.canvas.width = w;
    this.canvas.height = h;
    const params = (min: number) => {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (img.kind === 'bitmap') {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img.bitmap);
      gl.generateMipmap(gl.TEXTURE_2D); // the scopes' copy is a minified read of the full frame
      params(gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2); // rows are 6 bytes a pixel
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, w, h, 0, gl.RGB, gl.HALF_FLOAT, img.data);
      params(gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, this.smallTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, img.small.w, img.small.h, 0, gl.RGB, gl.HALF_FLOAT, img.small.data);
      params(gl.NEAREST);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('This tablet\'s GPU did not take the 16-bit frame');
    }
    this.sw = img.kind === 'half' ? img.small.w : Math.min(SAMPLE_W, w);
    this.sh = img.kind === 'half' ? img.small.h : Math.max(1, Math.round((this.sw * h) / w));
    gl.bindTexture(gl.TEXTURE_2D, this.sampleTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.sw, this.sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sampleTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.sample = new Uint8Array(this.sw * this.sh * 4);
  }

  setCdl(c: Cdl) {
    this.cdl = c;
    this.schedule();
  }

  /** Listens for the graded small copy (for scopes). Called right away with the last one. */
  onSample(l: SampleListener) {
    this.listeners.add(l);
    if (this.image && this.lastSample) l(new Uint8ClampedArray(this.sample.buffer), this.sw, this.sh);
    return () => { this.listeners.delete(l); };
  }

  get size() { return this.image ? dims(this.image) : null; }

  /** Whether the frame on the GPU is held as half floats (a frame deeper than 8 bits). */
  get isHalf(): boolean { return this.image?.kind === 'half'; }

  private schedule() {
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
  }

  private draw(w: number, h: number, scopes = false) {
    const gl = this.gl!, c = this.cdl;
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scopes && this.image?.kind === 'half' ? this.smallTex : this.tex);
    gl.uniform1i(this.u.img, 0);
    gl.uniform3fv(this.u.slope, c.slope);
    gl.uniform3fv(this.u.offs, c.offset);
    gl.uniform3fv(this.u.pw, c.power);
    gl.uniform1f(this.u.sat, c.saturation);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private render() {
    const gl = this.gl;
    if (!gl || !this.image) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.draw(this.canvas.width, this.canvas.height);
    const wait = SAMPLE_EVERY_MS - (performance.now() - this.lastSample);
    window.clearTimeout(this.sampleTimer);
    if (wait <= 0) this.readSample();
    else this.sampleTimer = window.setTimeout(() => this.readSample(), wait); // the last change always reaches the scopes
  }

  private readSample() {
    const gl = this.gl;
    if (!gl || !this.image) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    this.draw(this.sw, this.sh, true);
    gl.readPixels(0, 0, this.sw, this.sh, gl.RGBA, gl.UNSIGNED_BYTE, this.sample);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.lastSample = performance.now();
    const px = new Uint8ClampedArray(this.sample.buffer);
    for (const l of this.listeners) l(px, this.sw, this.sh);
  }
}

export const renderer = new Renderer();
