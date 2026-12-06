// Medieval Woodcut Dithering Algorithms (Block, Contour, Crosshatch, Outline, Parallel)
// Deterministic, zero DOM dependency, alpha-preserving, matched 1:1 in src-tauri/src/algorithms/custom.rs

import { FastPaletteLUT } from '../../dither-engine/engine/palette.js';

function hash21(px: number, py: number): number {
  let x = (px * 0.1031) - Math.floor(px * 0.1031);
  let y = (py * 0.1031) - Math.floor(py * 0.1031);
  let z = (px * 0.1031) - Math.floor(px * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  const prod = (x + y) * z;
  return prod - Math.floor(prod);
}

function vnoise(px: number, py: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function computeLumaPlane(width: number, height: number, data: Uint8ClampedArray): Float32Array {
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
  }
  return lum;
}

function findInkAndPaper(palette: number[][]): { ink: number[]; paper: number[] } {
  let ink = palette[0] || [16, 12, 10, 255];
  let paper = palette[palette.length - 1] || [236, 224, 198, 255];
  let minL = 1e9;
  let maxL = -1e9;
  for (const c of palette) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    if (l < minL) {
      minL = l;
      ink = c;
    }
    if (l > maxL) {
      maxL = l;
      paper = c;
    }
  }
  return { ink, paper };
}

function emitWoodcutSample(
  out: Uint8ClampedArray,
  idx: number,
  data: Uint8ClampedArray,
  lut: FastPaletteLUT,
  ink: number[],
  paper: number[],
  toned: number,
  isInk: boolean,
  preserveHueStrength: number
): void {
  const base = isInk ? ink : paper;
  if (preserveHueStrength <= 0.01) {
    out[idx] = base[0];
    out[idx + 1] = base[1];
    out[idx + 2] = base[2];
    return;
  }
  const mixK = preserveHueStrength;
  const target = clamp01(toned);
  const tr = data[idx] * mixK * (0.45 + 0.8 * target) + base[0] * (1 - mixK);
  const tg = data[idx + 1] * mixK * (0.45 + 0.8 * target) + base[1] * (1 - mixK);
  const tb = data[idx + 2] * mixK * (0.45 + 0.8 * target) + base[2] * (1 - mixK);
  lut.inlineMatch(clampByte(tr), clampByte(tg), clampByte(tb), out, idx);
}

/**
 * 1. Medieval Block: Chunky carved woodblock gouge strokes & woodgrain chisel relief
 */
export function applyMedievalBlock(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const lut = new FastPaletteLUT(palette, params);
  const { ink, paper } = findInkAndPaper(palette);
  const out = new Uint8ClampedArray(data.length);
  const lum = computeLumaPlane(width, height, data);

  const rawThresh = Number(params.threshold ?? 0.5);
  const thresh = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const scale = Math.max(0.5, Number(params.scale ?? 2.0));
  const carveDepth = clamp01(Number(params.carveDepth ?? 0.65));
  const woodGrain = clamp01(Number(params.woodGrain ?? 0.55));
  const roughness = clamp01(Number(params.roughness ?? 0.45));

  const cell = Math.max(2, Math.round(scale * 3));
  const hueMix = Math.min(1, Math.max(0, (palette.length - 2) * 0.16));

  for (let y = 0; y < height; y++) {
    const cy = Math.floor(y / cell) * cell;
    const fy = (y - cy) / cell;
    for (let x = 0; x < width; x++) {
      const cx = Math.floor(x / cell) * cell;
      const fx = (x - cx) / cell;

      // Sample cell center luminance with subtle block quantization
      const sx = Math.min(width - 1, cx + (cell >> 1));
      const sy = Math.min(height - 1, cy + (cell >> 1));
      const blockL = lum[sy * width + sx];
      const pixL = lum[y * width + x];
      const baseL = pixL * (1 - carveDepth * 0.75) + blockL * (carveDepth * 0.75);

      // Directional chisel groove along woodgrain fiber
      const fiber = Math.sin((y / Math.max(1.5, scale * 1.4)) * 3.14159 + vnoise(x * 0.08 / scale, y * 0.025 / scale) * 4.5);
      const gouge = (vnoise(x * 0.18 / scale, y * 0.06 / scale) - 0.5) * 0.45 * roughness;
      const seam = Math.abs(fx - 0.5) > 0.38 || Math.abs(fy - 0.5) > 0.38 ? -0.14 * carveDepth : 0.08 * carveDepth;

      const toned = baseL + fiber * 0.16 * woodGrain + gouge + seam - (thresh - 0.5) * 0.85;
      const isInk = toned < 0.5;
      const idx = (y * width + x) * 4;
      emitWoodcutSample(out, idx, data, lut, ink, paper, toned, isInk, hueMix);
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

/**
 * 2. Medieval Contour: Woodcut iso-contour elevation strokes flowing along brightness gradients
 */
export function applyMedievalContour(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const lut = new FastPaletteLUT(palette, params);
  const { ink, paper } = findInkAndPaper(palette);
  const out = new Uint8ClampedArray(data.length);
  const lum = computeLumaPlane(width, height, data);

  const rawThresh = Number(params.threshold ?? 0.5);
  const thresh = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const scale = Math.max(0.5, Number(params.scale ?? 2.0));
  const contourFreq = Math.max(2, Number(params.contourFreq ?? 10));
  const lineWeight = clamp01(Number(params.lineWeight ?? 0.55));
  const organicDrift = clamp01(Number(params.organicDrift ?? 0.35));

  const hueMix = Math.min(1, Math.max(0, (palette.length - 2) * 0.15));
  const step = Math.max(1, Math.round(scale));

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - step);
    const yp = Math.min(height - 1, y + step);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - step);
      const xp = Math.min(width - 1, x + step);

      const lC = lum[y * width + x];
      const smoothL =
        (lC * 2 + lum[ym * width + x] + lum[yp * width + x] + lum[y * width + xm] + lum[y * width + xp]) / 6;

      const gx = lum[y * width + xp] - lum[y * width + xm];
      const gy = lum[yp * width + x] - lum[ym * width + x];
      const gradMag = Math.hypot(gx, gy);

      const drift = (vnoise(x * 0.05 / scale, y * 0.05 / scale) - 0.5) * 0.12 * organicDrift;
      const elev = clamp01(smoothL + drift - (thresh - 0.5) * 0.65);

      const phase = elev * contourFreq;
      const frac = phase - Math.floor(phase);
      const bandDist = Math.abs(frac - 0.5) * 2; // 0 at line center, 1 at gap

      // Thicker ink lines in shadows, thinner highlights
      const strokeHalfW = clamp01(0.18 + lineWeight * 0.42 + (1 - elev) * 0.42);
      const onContour = bandDist < strokeHalfW;
      const edgeOutline = gradMag > 0.24 - lineWeight * 0.12;
      const deepShadow = elev < 0.14;
      const isInk = onContour || edgeOutline || deepShadow;

      const idx = (y * width + x) * 4;
      emitWoodcutSample(out, idx, data, lut, ink, paper, elev, isInk, hueMix);
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

/**
 * 3. Medieval Crosshatch: Multi-pass woodcut copperplate hatching with organic line wobble
 */
export function applyMedievalCrosshatch(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const lut = new FastPaletteLUT(palette, params);
  const { ink, paper } = findInkAndPaper(palette);
  const out = new Uint8ClampedArray(data.length);
  const lum = computeLumaPlane(width, height, data);

  const rawThresh = Number(params.threshold ?? 0.5);
  const thresh = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const scale = Math.max(0.5, Number(params.scale ?? 2.0));
  const angleDeg = Number(params.angle ?? 45);
  const density = clamp01(Number(params.hatchDensity ?? 0.65));
  const wobble = clamp01(Number(params.wobble ?? 0.35));

  const spacing = Math.max(2.5, scale * (4.8 - density * 2.1));
  const rad1 = (angleDeg * Math.PI) / 180;
  const rad2 = rad1 + Math.PI / 2;
  const cos1 = Math.cos(rad1);
  const sin1 = Math.sin(rad1);
  const cos2 = Math.cos(rad2);
  const sin2 = Math.sin(rad2);
  const hueMix = Math.min(1, Math.max(0, (palette.length - 2) * 0.15));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const l = clamp01(lum[y * width + x] - (thresh - 0.5) * 0.75);
      const jitter = (vnoise(x * 0.09 / scale, y * 0.09 / scale) - 0.5) * 2.2 * wobble * scale;

      const u1 = ((x * cos1 + y * sin1 + jitter) / spacing);
      const u2 = ((x * cos2 + y * sin2 - jitter) / spacing);
      const u3 = ((y + jitter * 0.7) / (spacing * 1.15));
      const u4 = ((x - jitter * 0.7) / (spacing * 1.15));

      const d1 = Math.abs(u1 - Math.floor(u1) - 0.5) * 2;
      const d2 = Math.abs(u2 - Math.floor(u2) - 0.5) * 2;
      const d3 = Math.abs(u3 - Math.floor(u3) - 0.5) * 2;
      const d4 = Math.abs(u4 - Math.floor(u4) - 0.5) * 2;

      const strokeW = 0.25 + density * 0.24;
      let isInk = false;
      if (l < 0.82 && d1 < strokeW * clamp01((0.86 - l) * 1.4)) isInk = true;
      if (l < 0.58 && d2 < strokeW * clamp01((0.64 - l) * 1.5)) isInk = true;
      if (l < 0.36 && d3 < strokeW * 1.05) isInk = true;
      if (l < 0.18 && d4 < strokeW * 1.15) isInk = true;
      if (l < 0.07) isInk = true;

      emitWoodcutSample(out, idx, data, lut, ink, paper, l, isInk, hueMix);
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

/**
 * 4. Medieval Outline: Woodblock edge silhouette carving with relief shadows
 */
export function applyMedievalOutline(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const lut = new FastPaletteLUT(palette, params);
  const { ink, paper } = findInkAndPaper(palette);
  const out = new Uint8ClampedArray(data.length);
  const lum = computeLumaPlane(width, height, data);

  const rawThresh = Number(params.threshold ?? 0.5);
  const thresh = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const scale = Math.max(0.5, Number(params.scale ?? 2.0));
  const edgeStrength = clamp01(Number(params.edgeStrength ?? 0.65));
  const strokeW = Math.max(1, Math.round(scale * (0.8 + clamp01(Number(params.strokeWidth ?? 0.5)) * 1.6)));
  const innerFill = clamp01(Number(params.innerFill ?? 0.35));

  const hueMix = Math.min(1, Math.max(0, (palette.length - 2) * 0.15));

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - strokeW);
    const yp = Math.min(height - 1, y + strokeW);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - strokeW);
      const xp = Math.min(width - 1, x + strokeW);

      const tl = lum[ym * width + xm];
      const tc = lum[ym * width + x];
      const tr = lum[ym * width + xp];
      const ml = lum[y * width + xm];
      const mr = lum[y * width + xp];
      const bl = lum[yp * width + xm];
      const bc = lum[yp * width + x];
      const br = lum[yp * width + xp];

      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const edge = Math.hypot(gx, gy);

      const edgeCutoff = 0.58 - edgeStrength * 0.42;
      const l = lum[y * width + x];
      const toneCut = clamp01(thresh * 0.55 * innerFill);

      // Horizontal woodcut interior hatch for very dark areas inside silhouettes
      const hatch = ((y / Math.max(2, scale * 2.2)) % 1) < 0.42;
      const inShadow = l < toneCut * 0.6 || (l < toneCut && hatch);
      const isInk = edge >= edgeCutoff || inShadow;

      const idx = (y * width + x) * 4;
      emitWoodcutSample(out, idx, data, lut, ink, paper, l, isInk, hueMix);
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

/**
 * 5. Medieval Parallel: Classic variable-width Dürer woodcut engraving lines
 */
export function applyMedievalParallel(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const lut = new FastPaletteLUT(palette, params);
  const { ink, paper } = findInkAndPaper(palette);
  const out = new Uint8ClampedArray(data.length);
  const lum = computeLumaPlane(width, height, data);

  const rawThresh = Number(params.threshold ?? 0.5);
  const thresh = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const scale = Math.max(0.5, Number(params.scale ?? 2.0));
  const angleDeg = Number(params.angle ?? 15);
  const lineSpacing = Math.max(2, Number(params.lineSpacing ?? 6) * (scale * 0.55));
  const contrast = clamp01(Number(params.engraveContrast ?? params.contrast ?? 0.65));

  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const hueMix = Math.min(1, Math.max(0, (palette.length - 2) * 0.15));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const lRaw = lum[y * width + x];
      const shifted = clamp01((lRaw - 0.5) * (0.8 + contrast * 1.4) + 0.5 - (thresh - 0.5) * 0.7);
      const dark = 1 - shifted;

      // Subtle burin warp along the orthogonal axis
      const along = -x * sinA + y * cosA;
      const warp = Math.sin(along * (0.08 / scale)) * 0.25 * lineSpacing * 0.12;
      const u = (x * cosA + y * sinA + warp) / lineSpacing;
      const distFromLineCenter = Math.abs(u - Math.floor(u) - 0.5) * 2; // 0..1

      const isInk = dark >= 0.999 || distFromLineCenter < dark;
      emitWoodcutSample(out, idx, data, lut, ink, paper, shifted, isInk, hueMix);
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}
