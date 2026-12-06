// Verbatim GlyphForge (SPEC.md sfx_header_ek + 1w_w6bk2u9ijc.js) CPU math & sampling primitives

export const PI = 3.14159265359;
export const TAU = 6.28318530718;

export function fract(x: number): number {
  return x - Math.floor(x);
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v < 0.5 ? (v | 0) : Math.round(v);
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  if (Math.abs(e0 - e1) < 1e-8) return x < e0 ? 0 : 1;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export function luma01(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function luma255(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function parseHexRgb(hex: string, fallback: [number, number, number] = [255, 255, 255]): [number, number, number] {
  if (typeof hex !== 'string') return fallback;
  let c = hex.replace(/^#/, '');
  if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
  const n = parseInt(c, 16);
  if (Number.isNaN(n)) return fallback;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Verbatim hash from 1w_w6bk2u9ijc.js (`eB(x, y)`)
export function gfHashInt2D(x: number, y: number): number {
  let a = (Math.imul(0x165667b1, x | 0) + Math.imul(0x27d4eb2f, y | 0)) | 0;
  a = Math.imul(a ^ (a >>> 13), 0x4bf19f61);
  return ((a ^ (a >>> 16)) >>> 0) / 0x100000000;
}

// Verbatim hash12 from sfx_header_ek
export function gfHash12(px: number, py: number): number {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1031);
  let z = fract(px * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

// Verbatim hash21 from Shader #49 (proceduralHash21)
export function gfHash21(px: number, py: number): number {
  let p3x = fract(px * 0.1031);
  let p3y = fract(py * 0.1031);
  let p3z = fract(px * 0.1031);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d;
  p3y += d;
  p3z += d;
  return fract((p3x + p3y) * p3z);
}

// Verbatim vnoise from sfx_header_ek
export function gfVNoise(px: number, py: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = gfHash12(ix, iy);
  const b = gfHash12(ix + 1, iy);
  const c = gfHash12(ix, iy + 1);
  const d = gfHash12(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

// Verbatim fbm (5 octaves rotated) from sfx_header_ek
export function gfFbm(px: number, py: number): number {
  let s = 0;
  let a = 0.5;
  let x = px;
  let y = py;
  for (let i = 0; i < 5; i++) {
    s += a * gfVNoise(x, y);
    const nx = (0.8 * x - 0.6 * y) * 2.03 + 17.1;
    const ny = (0.6 * x + 0.8 * y) * 2.03 + 17.1;
    x = nx;
    y = ny;
    a *= 0.5;
  }
  return s;
}

// Verbatim fbm3 (3 octaves normalized) from sfx_header_ek
export function gfFbm3(px: number, py: number): number {
  let s = 0;
  let a = 0.5;
  let x = px;
  let y = py;
  for (let i = 0; i < 3; i++) {
    s += a * gfVNoise(x, y);
    const nx = (0.8 * x - 0.6 * y) * 2.03 + 17.1;
    const ny = (0.6 * x + 0.8 * y) * 2.03 + 17.1;
    x = nx;
    y = ny;
    a *= 0.5;
  }
  return s / 0.875;
}

// Verbatim paperTooth from sfx_header_ek
export function gfPaperTooth(px: number, py: number): number {
  return (
    gfVNoise(px * 0.45, py * 0.45) * 0.5 +
    gfVNoise(px * 0.12, py * 1.4) * 0.3 +
    gfHash12(Math.floor(px), Math.floor(py)) * 0.2
  );
}

// Bilinear sampler with clamp-to-edge in pixel space [0, w-1] x [0, h-1]
export function gfSampleBilinearPx(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  px: number,
  py: number,
  outRgb: [number, number, number]
): void {
  const cx = px < 0 ? 0 : px > w - 1 ? w - 1 : px;
  const cy = py < 0 ? 0 : py > h - 1 ? h - 1 : py;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = cx - x0;
  const ty = cy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  for (let c = 0; c < 3; c++) {
    const a = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * tx;
    const b = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * tx;
    outRgb[c] = a + (b - a) * ty;
  }
}

export function gfSampleBilinearCh(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  px: number,
  py: number,
  ch: number
): number {
  const cx = px < 0 ? 0 : px > w - 1 ? w - 1 : px;
  const cy = py < 0 ? 0 : py > h - 1 ? h - 1 : py;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = cx - x0;
  const ty = cy - y0;
  const p00 = src[(y0 * w + x0) * 4 + ch];
  const p10 = src[(y0 * w + x1) * 4 + ch];
  const p01 = src[(y1 * w + x0) * 4 + ch];
  const p11 = src[(y1 * w + x1) * 4 + ch];
  const a = p00 + (p10 - p00) * tx;
  const b = p01 + (p11 - p01) * tx;
  return a + (b - a) * ty;
}

export function gfSampleBilinearUV(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  u: number,
  v: number,
  outRgb: [number, number, number]
): void {
  gfSampleBilinearPx(src, w, h, clamp01(u) * (w - 1), clamp01(v) * (h - 1), outRgb);
}

// Mirror-tile UV into [0, 1] (Shader #45 mirrorUV)
export function gfMirrorUV(t: number): number {
  const v = Math.abs(t);
  return 1.0 - Math.abs(1.0 - (v % 2.0));
}

// Separable O(w*h) 2D box blur on RGBA buffer (verbatim 1w_w6bk2u9ijc.js)
export function gfBoxBlurRGBA(buf: Uint8ClampedArray, w: number, h: number, radius: number): void {
  const r = Math.round(radius);
  if (r < 1) return;
  const tmp = new Uint8ClampedArray(buf.length);
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let ar = 0, ag = 0, ab = 0;
    const row = y * w;
    for (let k = -r; k <= r; k++) {
      const idx = (row + Math.max(0, Math.min(w - 1, k))) * 4;
      ar += buf[idx];
      ag += buf[idx + 1];
      ab += buf[idx + 2];
    }
    for (let x = 0; x < w; x++) {
      const d = (row + x) * 4;
      tmp[d] = ar / span;
      tmp[d + 1] = ag / span;
      tmp[d + 2] = ab / span;
      tmp[d + 3] = buf[d + 3];
      const rem = (row + Math.max(0, x - r)) * 4;
      const add = (row + Math.min(w - 1, x + r + 1)) * 4;
      ar += buf[add] - buf[rem];
      ag += buf[add + 1] - buf[rem + 1];
      ab += buf[add + 2] - buf[rem + 2];
    }
  }
  for (let x = 0; x < w; x++) {
    let ar = 0, ag = 0, ab = 0;
    for (let k = -r; k <= r; k++) {
      const idx = (Math.max(0, Math.min(h - 1, k)) * w + x) * 4;
      ar += tmp[idx];
      ag += tmp[idx + 1];
      ab += tmp[idx + 2];
    }
    for (let y = 0; y < h; y++) {
      const d = (y * w + x) * 4;
      buf[d] = ar / span;
      buf[d + 1] = ag / span;
      buf[d + 2] = ab / span;
      const rem = (Math.max(0, y - r) * w + x) * 4;
      const add = (Math.min(h - 1, y + r + 1) * w + x) * 4;
      ar += tmp[add] - tmp[rem];
      ag += tmp[add + 1] - tmp[rem + 1];
      ab += tmp[add + 2] - tmp[rem + 2];
    }
  }
}

// Separable O(w*h) 2D box blur on Float32Array (verbatim 1w_w6bk2u9ijc.js `er`)
export function gfBoxBlurFloat(buf: Float32Array, w: number, h: number, radius: number): void {
  const r = Math.round(radius);
  if (r < 1) return;
  const tmp = new Float32Array(w * h);
  const invSpan = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += buf[row + Math.max(0, Math.min(w - 1, k))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * invSpan;
      sum += buf[row + Math.min(w - 1, x + r + 1)] - buf[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += tmp[Math.max(0, Math.min(h - 1, k)) * w + x];
    for (let y = 0; y < h; y++) {
      buf[y * w + x] = sum * invSpan;
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

// 12-tap Golden-Angle Disc Blur in 0..1 RGB (verbatim sfx_header_ek `blur`)
const DISC_OFFSETS: [number, number, number][] = Array.from({ length: 12 }, (_, i) => {
  const a = i * 2.39996;
  const d = Math.sqrt((i + 0.5) / 12.0);
  return [Math.cos(a) * d, Math.sin(a) * d, 1.0 - d * 0.5];
});

export function gfDiscBlurUV(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  u: number,
  v: number,
  radiusPx: number,
  outRgb: [number, number, number]
): void {
  const stepX = radiusPx / Math.max(1, w);
  const stepY = radiusPx / Math.max(1, h);
  const tmp: [number, number, number] = [0, 0, 0];
  gfSampleBilinearUV(src, w, h, u, v, tmp);
  let r = (tmp[0] / 255) * 0.2;
  let g = (tmp[1] / 255) * 0.2;
  let b = (tmp[2] / 255) * 0.2;
  let weight = 0.2;
  for (let i = 0; i < 12; i++) {
    const [dx, dy, k] = DISC_OFFSETS[i];
    gfSampleBilinearUV(src, w, h, u + dx * stepX, v + dy * stepY, tmp);
    r += (tmp[0] / 255) * k;
    g += (tmp[1] / 255) * k;
    b += (tmp[2] / 255) * k;
    weight += k;
  }
  outRgb[0] = r / weight;
  outRgb[1] = g / weight;
  outRgb[2] = b / weight;
}

// Verbatim Sobel edge magnitude in 0..1 (sfx_header_ek `edge`)
export function gfSobelEdgeUV(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  u: number,
  v: number,
  rPx: number
): number {
  const lumUV = (uu: number, vv: number): number => {
    const cx = Math.max(0, Math.min(w - 1, Math.round(clamp01(uu) * (w - 1))));
    const cy = Math.max(0, Math.min(h - 1, Math.round(clamp01(vv) * (h - 1))));
    const idx = (cy * w + cx) * 4;
    return (0.299 * src[idx] + 0.587 * src[idx + 1] + 0.114 * src[idx + 2]) / 255;
  };
  const sx = rPx / Math.max(1, w);
  const sy = rPx / Math.max(1, h);
  const tl = lumUV(u - sx, v - sy), t = lumUV(u, v - sy), tr = lumUV(u + sx, v - sy);
  const l = lumUV(u - sx, v), rr = lumUV(u + sx, v);
  const bl = lumUV(u - sx, v + sy), b = lumUV(u, v + sy), br = lumUV(u + sx, v + sy);
  const gx = tr + 2 * rr + br - tl - 2 * l - bl;
  const gy = bl + 2 * b + br - tl - 2 * t - tr;
  return Math.hypot(gx, gy);
}

// Verbatim iridescent thin-film palette & Photoshop blend modes (sfx_header_ek)
export function gfIridescent(t: number): [number, number, number] {
  return [
    0.5 + 0.5 * Math.cos(TAU * t),
    0.5 + 0.5 * Math.cos(TAU * (t + 0.33)),
    0.5 + 0.5 * Math.cos(TAU * (t + 0.67))
  ];
}

export function gfSoftlightCh(a: number, b: number): number {
  return b < 0.5
    ? a - (1 - 2 * b) * a * (1 - a)
    : a + (2 * b - 1) * (Math.sqrt(Math.max(0, a)) - a);
}

export function gfScreenCh(a: number, b: number): number {
  return 1 - (1 - a) * (1 - b);
}

// Dave Hoskins hash21 (exact vec3(p.xyx) * 0.1031)
export function gfHash21XY(px: number, py: number): number {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1031);
  let z = fract(px * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

// Dave Hoskins hash22 (exact vec3(p.xyx) * vec3(.1031, .1030, .0973))
export function gfHash22(px: number, py: number, out: [number, number] = [0, 0]): [number, number] {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1030);
  let z = fract(px * 0.0973);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  out[0] = fract((x + y) * z);
  out[1] = fract((x + z) * y);
  return out;
}

// Centered 2D gradient noise (verbatim LiquidGlass `noise(vec2 p)`)
export function gfGradNoise(px: number, py: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const h: [number, number] = [0, 0];

  gfHash22(ix, iy, h);
  const a = (h[0] * 2 - 1) * fx + (h[1] * 2 - 1) * fy;
  gfHash22(ix + 1, iy, h);
  const b = (h[0] * 2 - 1) * (fx - 1) + (h[1] * 2 - 1) * fy;
  gfHash22(ix, iy + 1, h);
  const c = (h[0] * 2 - 1) * fx + (h[1] * 2 - 1) * (fy - 1);
  gfHash22(ix + 1, iy + 1, h);
  const d = (h[0] * 2 - 1) * (fx - 1) + (h[1] * 2 - 1) * (fy - 1);

  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

// Value noise on gfHash21XY (0..1) for Vitrine / Frost / Lightwind
export function gfVNoiseXY(px: number, py: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = gfHash21XY(ix, iy);
  const b = gfHash21XY(ix + 1, iy);
  const c = gfHash21XY(ix, iy + 1);
  const d = gfHash21XY(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

// 5-octave fbm matching Vitrine / Molten (`p = p * 2.02 + vec2(37.1, 17.7)`)
export function gfFbm5(px: number, py: number): number {
  let s = 0;
  let a = 0.5;
  let x = px;
  let y = py;
  for (let i = 0; i < 5; i++) {
    s += a * gfVNoiseXY(x, y);
    x = x * 2.02 + 37.1;
    y = y * 2.02 + 17.7;
    a *= 0.5;
  }
  return s;
}

// Interleaved gradient noise (0..1)
export function gfIgn(px: number, py: number): number {
  return fract(52.9829189 * fract(px * 0.06711056 + py * 0.00583715));
}

// Sample top-down RGBA buffer using WebGL vUV (u in [0,1] left->right, v in [0,1] bottom->top)
export function gfSampleGLUV(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  u: number,
  v: number,
  outRgb: [number, number, number]
): void {
  const px = clamp01(u) * (w - 1);
  const py = (1 - clamp01(v)) * (h - 1);
  gfSampleBilinearPx(src, w, h, px, py, outRgb);
}

// Sample top-down RGBA buffer with mirror-tiled UVs in WebGL vUV space
export function gfSampleMirrorGLUV(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  u: number,
  v: number,
  outRgb: [number, number, number]
): void {
  gfSampleGLUV(src, w, h, gfMirrorUV(u), gfMirrorUV(v), outRgb);
}

// Fast atan2 matching 1w_w6bk2u9ijc.js or standard Math.atan2
export function gfMix3(
  ar: number, ag: number, ab: number,
  br: number, bg: number, bb: number,
  t: number
): [number, number, number] {
  return [ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t];
}
