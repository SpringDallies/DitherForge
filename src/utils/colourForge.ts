// ColourForge Palette Studio Engine
// OKLCH/OKLab & HSL color space math, 5 color harmonies, Equalize, Ramp, Shuffle,
// Random, Sort, Image Sampling, and 4K Gradient PNG Generator (3840x2160).

export type ColorHarmonyMode =
  | 'analogous'
  | 'complementary'
  | 'split_complementary'
  | 'triadic'
  | 'tetradic';

export type ColourForgeSortMode = 'luminance_asc' | 'luminance_desc' | 'hue' | 'chroma';
export type ColourForgeGradientMode = 'linear' | 'radial' | 'conic' | 'mesh';
export type ColourForgeBlendMode = 'oklch' | 'hsl' | 'rgb' | 'screen' | 'multiply' | 'overlay';

export interface ColourForgeSwatch {
  id: string;
  r: number;
  g: number;
  b: number;
  locked: boolean;
}

export interface OklchColor {
  L: number; // 0..1
  C: number; // 0..0.4
  H: number; // 0..360
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const clean = (hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  return null;
}

// sRGB <-> Linear sRGB
function srgbToLinear(c8: number): number {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(lin: number): number {
  const clamped = clamp01(lin);
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clampByte(v * 255);
}

// Björn Ottosson OKLab <-> Linear sRGB
export function rgbToOklch(r: number, g: number, b: number): OklchColor {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L: clamp01(L), C, H };
}

export function oklchToRgb(L: number, C: number, H: number): [number, number, number] {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb)];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hue2rgb(p, q, hn + 1 / 3) * 255),
    clampByte(hue2rgb(p, q, hn) * 255),
    clampByte(hue2rgb(p, q, hn - 1 / 3) * 255),
  ];
}

export function paletteToSwatches(palette: number[][]): ColourForgeSwatch[] {
  return (palette || []).map((c, idx) => ({
    id: `sw_${idx}_${c[0]}_${c[1]}_${c[2]}`,
    r: c[0] ?? 0,
    g: c[1] ?? 0,
    b: c[2] ?? 0,
    locked: false,
  }));
}

export function swatchesToPalette(swatches: ColourForgeSwatch[]): number[][] {
  return swatches.map((s) => [clampByte(s.r), clampByte(s.g), clampByte(s.b), 255]);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateHarmonySwatches(
  baseRgb: [number, number, number],
  mode: ColorHarmonyMode,
  count: number,
  existing?: ColourForgeSwatch[]
): ColourForgeSwatch[] {
  const n = Math.max(2, Math.min(32, count));
  const base = rgbToOklch(baseRgb[0], baseRgb[1], baseRgb[2]);
  const baseC = Math.max(0.11, base.C || 0.14);

  let hueOffsets: number[];
  switch (mode) {
    case 'analogous':
      hueOffsets = [-36, -18, 0, 18, 36];
      break;
    case 'complementary':
      hueOffsets = [0, 180];
      break;
    case 'split_complementary':
      hueOffsets = [0, 150, 210];
      break;
    case 'triadic':
      hueOffsets = [0, 120, 240];
      break;
    case 'tetradic':
      hueOffsets = [0, 90, 180, 270];
      break;
  }

  const out: ColourForgeSwatch[] = [];
  for (let i = 0; i < n; i++) {
    if (existing?.[i]?.locked) {
      out.push({ ...existing[i] });
      continue;
    }
    const h = (base.H + hueOffsets[i % hueOffsets.length] + 360) % 360;
    const L = n === 2
      ? i === 0 ? Math.min(0.88, Math.max(0.2, base.L)) : clamp01(1 - base.L)
      : clamp01(0.16 + (i / Math.max(1, n - 1)) * 0.76);
    const C = Math.min(0.26, baseC * (0.7 + 0.5 * Math.sin((i / Math.max(1, n - 1)) * Math.PI)));
    const [r, g, b] = oklchToRgb(L, C, h);
    out.push({ id: existing?.[i]?.id || `harm_${i}_${Date.now()}`, r, g, b, locked: false });
  }
  return out;
}

export function equalizePaletteLightness(swatches: ColourForgeSwatch[]): ColourForgeSwatch[] {
  if (swatches.length < 2) return swatches;
  const n = swatches.length;
  return swatches.map((sw, i) => {
    if (sw.locked) return sw;
    const { C, H } = rgbToOklch(sw.r, sw.g, sw.b);
    const targetL = 0.08 + (i / (n - 1)) * 0.87;
    const [r, g, b] = oklchToRgb(targetL, C, H);
    return { ...sw, r, g, b };
  });
}

export function generateOklchRamp(swatches: ColourForgeSwatch[]): ColourForgeSwatch[] {
  if (swatches.length < 3) return swatches;
  const first = swatches[0];
  const last = swatches[swatches.length - 1];
  const a = rgbToOklch(first.r, first.g, first.b);
  const b = rgbToOklch(last.r, last.g, last.b);

  // Shortest-arc hue wrap
  let dH = ((b.H - a.H + 540) % 360) - 180;
  if (a.C < 0.02 || b.C < 0.02) dH = 0;

  return swatches.map((sw, i) => {
    if (sw.locked || i === 0 || i === swatches.length - 1) return sw;
    const t = i / (swatches.length - 1);
    const L = a.L + (b.L - a.L) * t;
    const C = a.C + (b.C - a.C) * t;
    const H = ((a.C < 0.02 ? b.H : a.H) + dH * t + 360) % 360;
    const [r, g, bl] = oklchToRgb(L, C, H);
    return { ...sw, r, g, b: bl };
  });
}

export function shuffleUnlockedSwatchesForge(swatches: ColourForgeSwatch[], seed = Date.now()): ColourForgeSwatch[] {
  const rng = mulberry32(seed);
  const unlockedIndices = swatches.map((s, idx) => (s.locked ? -1 : idx)).filter((idx) => idx >= 0);
  if (unlockedIndices.length < 2) return swatches;
  const cloned = swatches.map((s) => ({ ...s }));
  for (let i = unlockedIndices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const ai = unlockedIndices[i];
    const aj = unlockedIndices[j];
    const tmp = cloned[ai];
    cloned[ai] = cloned[aj];
    cloned[aj] = tmp;
  }
  return cloned;
}

export function randomizeSwatchesForge(
  count: number,
  existing?: ColourForgeSwatch[],
  seed = Date.now()
): ColourForgeSwatch[] {
  const n = Math.max(2, Math.min(32, count));
  const rng = mulberry32(seed);
  const baseHue = rng() * 360;
  const spread = 45 + rng() * 220;
  const out: ColourForgeSwatch[] = [];
  for (let i = 0; i < n; i++) {
    if (existing?.[i]?.locked) {
      out.push({ ...existing[i] });
      continue;
    }
    const L = clamp01(0.14 + (i / Math.max(1, n - 1)) * 0.78 + (rng() - 0.5) * 0.08);
    const C = 0.06 + rng() * 0.18;
    const H = (baseHue + (i / Math.max(1, n - 1)) * spread + (rng() - 0.5) * 30 + 360) % 360;
    const [r, g, b] = oklchToRgb(L, C, H);
    out.push({ id: existing?.[i]?.id || `rnd_${i}_${seed}`, r, g, b, locked: false });
  }
  return out;
}

export function sortSwatchesForge(swatches: ColourForgeSwatch[], mode: ColourForgeSortMode): ColourForgeSwatch[] {
  return [...swatches].sort((sa, sb) => {
    const oa = rgbToOklch(sa.r, sa.g, sa.b);
    const ob = rgbToOklch(sb.r, sb.g, sb.b);
    switch (mode) {
      case 'luminance_asc':
        return oa.L - ob.L;
      case 'luminance_desc':
        return ob.L - oa.L;
      case 'hue':
        return oa.H - ob.H;
      case 'chroma':
        return ob.C - oa.C;
    }
  });
}

export function sampleSwatchesFromBuffer(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  count: number,
  existing?: ColourForgeSwatch[]
): ColourForgeSwatch[] {
  const n = Math.max(2, Math.min(32, count));
  const totalPx = width * height;
  if (totalPx === 0) return existing || [];

  // Stratified sampling into `n` OKLab luminance bins
  const step = Math.max(1, Math.floor(totalPx / 4096));
  const bins: Array<{ r: number; g: number; b: number; cnt: number }> = Array.from({ length: n }, () => ({
    r: 0,
    g: 0,
    b: 0,
    cnt: 0,
  }));

  for (let p = 0; p < totalPx; p += step) {
    const idx = p * 4;
    if (data[idx + 3] < 20) continue;
    const r = data[idx], g = data[idx + 1], b = data[idx + 2];
    const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const bin = Math.min(n - 1, Math.max(0, Math.floor(l * n)));
    bins[bin].r += r;
    bins[bin].g += g;
    bins[bin].b += b;
    bins[bin].cnt += 1;
  }

  return Array.from({ length: n }, (_, i) => {
    if (existing?.[i]?.locked) return { ...existing[i] };
    const bin = bins[i];
    if (bin.cnt > 0) {
      return {
        id: existing?.[i]?.id || `smp_${i}`,
        r: clampByte(bin.r / bin.cnt),
        g: clampByte(bin.g / bin.cnt),
        b: clampByte(bin.b / bin.cnt),
        locked: false,
      };
    }
    const fallbackL = clampbyteFallback(i, n);
    return {
      id: existing?.[i]?.id || `smp_${i}`,
      r: fallbackL,
      g: fallbackL,
      b: fallbackL,
      locked: false,
    };
  });
}

function clampbyteFallback(i: number, n: number): number {
  return clampByte((i / Math.max(1, n - 1)) * 255);
}

function sampleGradientStop(
  swatches: ColourForgeSwatch[],
  t: number,
  blendMode: ColourForgeBlendMode
): [number, number, number] {
  if (swatches.length === 0) return [0, 0, 0];
  if (swatches.length === 1) return [swatches[0].r, swatches[0].g, swatches[0].b];

  const ct = clamp01(t);
  const scaled = ct * (swatches.length - 1);
  const i0 = Math.min(swatches.length - 2, Math.floor(scaled));
  const f = scaled - i0;
  const c0 = swatches[i0];
  const c1 = swatches[i0 + 1];

  if (blendMode === 'rgb') {
    return [
      clampByte(c0.r + (c1.r - c0.r) * f),
      clampByte(c0.g + (c1.g - c0.g) * f),
      clampByte(c0.b + (c1.b - c0.b) * f),
    ];
  }
  if (blendMode === 'hsl') {
    const [h0, s0, l0] = rgbToHsl(c0.r, c0.g, c0.b);
    const [h1, s1, l1] = rgbToHsl(c1.r, c1.g, c1.b);
    const dh = ((h1 - h0 + 540) % 360) - 180;
    return hslToRgb(h0 + dh * f, s0 + (s1 - s0) * f, l0 + (l1 - l0) * f);
  }

  // OKLCH interpolation (with optional blend post-curve for screen/multiply/overlay)
  const o0 = rgbToOklch(c0.r, c0.g, c0.b);
  const o1 = rgbToOklch(c1.r, c1.g, c1.b);
  let dh = ((o1.H - o0.H + 540) % 360) - 180;
  if (o0.C < 0.02 || o1.C < 0.02) dh = 0;
  const [r, g, b] = oklchToRgb(
    o0.L + (o1.L - o0.L) * f,
    o0.C + (o1.C - o0.C) * f,
    ((o0.C < 0.02 ? o1.H : o0.H) + dh * f + 360) % 360
  );

  if (blendMode === 'screen') {
    return [
      clampByte(255 - ((255 - c0.r) * (255 - r)) / 255),
      clampByte(255 - ((255 - c0.g) * (255 - g)) / 255),
      clampByte(255 - ((255 - c0.b) * (255 - b)) / 255),
    ];
  }
  if (blendMode === 'multiply') {
    const smooth = f * (1 - f);
    return [
      clampByte(r * (1 - smooth * 0.35)),
      clampByte(g * (1 - smooth * 0.35)),
      clampByte(b * (1 - smooth * 0.35)),
    ];
  }
  if (blendMode === 'overlay') {
    const contrast = (ch: number) => clampByte(ch < 128 ? (ch * ch) / 128 : 255 - ((255 - ch) * (255 - ch)) / 128);
    const mixOverlay = 0.35 * Math.sin(f * Math.PI);
    return [
      clampByte(r * (1 - mixOverlay) + contrast(r) * mixOverlay),
      clampByte(g * (1 - mixOverlay) + contrast(g) * mixOverlay),
      clampByte(b * (1 - mixOverlay) + contrast(b) * mixOverlay),
    ];
  }

  return [r, g, b];
}

export function renderGradientBuffer(
  swatches: ColourForgeSwatch[],
  width: number,
  height: number,
  options: {
    mode: ColourForgeGradientMode;
    blendMode: ColourForgeBlendMode;
    angleDeg?: number;
    seed?: number;
  }
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  if (swatches.length === 0) return out;

  const ang = ((options.angleDeg ?? 35) * Math.PI) / 180;
  const cosA = Math.cos(ang);
  const sinA = Math.sin(ang);
  const rng = mulberry32(options.seed ?? 1337);

  // Build mesh anchors deterministically when mode === 'mesh'
  const meshPts = swatches.map((sw, idx) => ({
    x: 0.12 + rng() * 0.76,
    y: 0.12 + rng() * 0.76,
    r: sw.r,
    g: sw.g,
    b: sw.b,
    idx,
  }));

  // Precompute 1024-entry gradient LUT for fast 4K linear/radial/conic fill
  const lut = new Uint8ClampedArray(1024 * 3);
  for (let i = 0; i < 1024; i++) {
    const [r, g, b] = sampleGradientStop(swatches, i / 1023, options.blendMode);
    lut[i * 3] = r;
    lut[i * 3 + 1] = g;
    lut[i * 3 + 2] = b;
  }

  const invW = 1 / Math.max(1, width - 1);
  const invH = 1 / Math.max(1, height - 1);
  const isMesh = options.mode === 'mesh';

  for (let y = 0; y < height; y++) {
    const ny = y * invH;
    const dy = ny - 0.5;
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const nx = x * invW;
      const dx = nx - 0.5;
      const outIdx = rowOff + x * 4;

      if (isMesh) {
        let wr = 0, wg = 0, wb = 0, wSum = 0;
        for (let m = 0; m < meshPts.length; m++) {
          const mp = meshPts[m];
          const d2 = (nx - mp.x) * (nx - mp.x) + (ny - mp.y) * (ny - mp.y);
          const w = 1 / (d2 + 0.035);
          wr += mp.r * w;
          wg += mp.g * w;
          wb += mp.b * w;
          wSum += w;
        }
        out[outIdx] = clampByte(wr / wSum);
        out[outIdx + 1] = clampByte(wg / wSum);
        out[outIdx + 2] = clampByte(wb / wSum);
        out[outIdx + 3] = 255;
        continue;
      }

      let t = 0;
      if (options.mode === 'linear') {
        t = clamp01(0.5 + (dx * cosA + dy * sinA));
      } else if (options.mode === 'radial') {
        t = clamp01(Math.hypot(dx, dy) * 1.4142);
      } else {
        let a = Math.atan2(dy, dx) + ang;
        a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        t = a / (Math.PI * 2);
      }

      const li = Math.min(1023, Math.max(0, Math.round(t * 1023))) * 3;
      out[outIdx] = lut[li];
      out[outIdx + 1] = lut[li + 1];
      out[outIdx + 2] = lut[li + 2];
      out[outIdx + 3] = 255;
    }
  }

  return out;
}

export async function exportGradient4kPng(
  swatches: ColourForgeSwatch[],
  options: {
    mode: ColourForgeGradientMode;
    blendMode: ColourForgeBlendMode;
    angleDeg?: number;
    seed?: number;
    filename?: string;
  }
): Promise<void> {
  const W = 3840;
  const H = 2160;
  const pixels = renderGradientBuffer(swatches, W, H, options);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = new ImageData(new Uint8ClampedArray(pixels), W, H);
  ctx.putImageData(imgData, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = options.filename || `colour_forge_4k_${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ColourForgeAutoPreset = 'warm' | 'cool' | 'high_contrast' | 'retro' | 'custom';

/**
 * Applies perceptual Vibrance (OKLCH chroma boost biased toward muted tones) and
 * Contrast (OKLCH lightness expansion around midpoint 0.5) to unlocked swatches.
 */
export function adjustPaletteVibranceContrast(
  swatches: ColourForgeSwatch[],
  vibrance: number,
  contrast: number
): ColourForgeSwatch[] {
  if (vibrance === 0 && contrast === 0) {
    return swatches.map((sw) => ({ ...sw }));
  }

  const vibNorm = Math.max(-100, Math.min(100, vibrance)) / 100;
  const conNorm = Math.max(-100, Math.min(100, contrast)) / 100;
  const conScale = conNorm >= 0 ? 1 + conNorm * 0.9 : 1 + conNorm * 0.65;

  return swatches.map((sw) => {
    if (sw.locked) return { ...sw };
    const { L, C, H } = rgbToOklch(sw.r, sw.g, sw.b);

    let nextL = 0.5 + (L - 0.5) * conScale;
    nextL = Math.max(0.01, Math.min(0.99, nextL));

    let nextC = C;
    if (vibNorm > 0) {
      // Muted colors receive stronger relative boost; neutral colors stay clean
      const saturationWeight = Math.max(0, 1 - Math.min(1, C / 0.24));
      nextC = C * (1 + vibNorm * (0.45 + 0.95 * saturationWeight));
    } else if (vibNorm < 0) {
      nextC = C * (1 + vibNorm);
    }
    nextC = Math.max(0, Math.min(0.37, nextC));

    const [r, g, b] = oklchToRgb(nextL, nextC, H);
    return { ...sw, r, g, b };
  });
}

const AUTO_BUILD_SEEDS: Record<Exclude<ColourForgeAutoPreset, 'custom'>, [number, number, number][]> = {
  warm: [
    [22, 14, 12],
    [94, 34, 24],
    [176, 74, 32],
    [228, 142, 48],
    [248, 222, 178],
  ],
  cool: [
    [14, 18, 34],
    [32, 66, 122],
    [46, 134, 178],
    [116, 198, 214],
    [228, 242, 250],
  ],
  high_contrast: [
    [10, 10, 12],
    [214, 38, 56],
    [245, 196, 24],
    [32, 148, 242],
    [248, 248, 250],
  ],
  retro: [
    [24, 20, 38],
    [156, 42, 112],
    [54, 152, 138],
    [226, 168, 58],
    [238, 226, 196],
  ],
};

/**
 * Auto-builds a curated palette of `count` swatches (preserving locked slots).
 */
export function autoBuildPaletteForge(
  preset: ColourForgeAutoPreset,
  count: number,
  existingSwatches?: ColourForgeSwatch[]
): ColourForgeSwatch[] {
  const n = Math.max(2, Math.min(32, Math.round(count)));
  const sourceSeeds: ColourForgeSwatch[] =
    preset === 'custom' && existingSwatches && existingSwatches.length >= 2
      ? existingSwatches
      : AUTO_BUILD_SEEDS[preset === 'custom' ? 'retro' : preset].map((rgb, i) => ({
          id: `seed_${i}`,
          r: rgb[0],
          g: rgb[1],
          b: rgb[2],
          locked: false,
        }));

  return Array.from({ length: n }, (_, i) => {
    if (existingSwatches?.[i]?.locked) {
      return { ...existingSwatches[i] };
    }
    const t = n <= 1 ? 0 : i / (n - 1);
    const [r, g, b] = sampleGradientStop(sourceSeeds, t, 'oklch');
    return {
      id: existingSwatches?.[i]?.id || `auto_${preset}_${i}`,
      r,
      g,
      b,
      locked: false,
    };
  });
}

