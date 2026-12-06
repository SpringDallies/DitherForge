// Verbatim GlyphForge Glitch & Distortion Effects:
// - Droste Recursive Log-Polar Loop
// - Pixel Sort (Horizontal / Vertical Threshold Span Sort)
// - RGB Split Directional Channel Shift
// - Datamosh Macroblock Tear, Quantize & Duotone Grade
// - Digital Glitch Band Tear, Macroblocks & Spectral Streaks
// - Fragment Multi-Copy Circular Echo
// - Diffuse Pixel Scatter (Normal / Lighten / Darken)
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  fract,
  gfHash21XY,
  gfSampleGLUV,
  luma01,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

function gfHash11(p: number): number {
  let x = fract(p * 0.1031);
  x *= x + 33.33;
  x *= x + x;
  return fract(x);
}

function gfHsv2Rgb(h: number, s: number, v: number): [number, number, number] {
  const kr = Math.abs(fract(h + 0.0) * 6 - 3);
  const kg = Math.abs(fract(h + 2 / 3) * 6 - 3);
  const kb = Math.abs(fract(h + 1 / 3) * 6 - 3);
  return [
    v * mix(1, clamp01(kr - 1), s),
    v * mix(1, clamp01(kg - 1), s),
    v * mix(1, clamp01(kb - 1), s)
  ];
}

// ============================================================================
// 1. Droste Log-Polar Spiral (Verbatim renderDroste)
// ============================================================================
export interface DrosteParams {
  zoom: number;
  twist: number;
  spin: number;
  centerX: number;
  centerY: number;
}

export function applyDroste(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: DrosteParams
): void {
  const src = new Uint8ClampedArray(data);
  const zoom = Math.max(2, Math.min(8, Number(params.zoom ?? 3)));
  const twist = (Number(params.twist ?? 20) / 100) * 3;
  const spin = (Number(params.spin ?? 0) * PI) / 180;
  const cx = (Number(params.centerX ?? 50) / 100) * w;
  const cy = (Number(params.centerY ?? 50) / 100) * h;
  const halfMin = Math.min(w, h) / 2 || 1;
  const logZoom = Math.log(zoom);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      let r = Math.sqrt(dx * dx + dy * dy) / halfMin;
      if (r < 1e-4) r = 1e-4;
      let ang = Math.atan2(dy, dx);
      let lr = Math.log(r);
      ang += twist * lr + spin;
      lr = ((lr % logZoom) + logZoom) % logZoom;
      if (logZoom - lr < 1e-12) lr = 0;
      const pr = (Math.exp(lr) / zoom) * halfMin;
      let sx = cx + pr * Math.cos(ang);
      let sy = cy + pr * Math.sin(ang);
      sx = sx < 0 ? 0 : sx > w - 1 ? w - 1 : sx;
      sy = sy < 0 ? 0 : sy > h - 1 ? h - 1 : sy;
      const si = ((sy | 0) * w + (sx | 0)) * 4;
      const di = (y * w + x) * 4;
      data[di] = src[si];
      data[di + 1] = src[si + 1];
      data[di + 2] = src[si + 2];
    }
  }
}

export const drosteEffect: EffectDescriptor<DrosteParams> = {
  id: 'droste',
  name: 'Droste Spiral Loop',
  category: 'glitch',
  description: 'GlyphForge logarithmic polar Escher Droste recursion with spiral twist & origin pan.',
  defaultParams: { zoom: 3, twist: 20, spin: 0, centerX: 50, centerY: 50 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'zoom', label: 'Scale Factor', type: 'range', min: 2, max: 8, step: 0.2, defaultValue: 3 },
    { id: 'twist', label: 'Spiral Twist', type: 'range', min: -100, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'spin', label: 'Rotation Spin', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' },
    { id: 'centerX', label: 'Center X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'centerY', label: 'Center Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
  ],
  apply: applyDroste
};

// ============================================================================
// 2. Pixel Sort (Verbatim renderPixelSort)
// ============================================================================
export interface PixelSortParams {
  dir: string;
  low: number;
  high: number;
  key: string;
  order: string;
  maxLen: number;
}

export function applyPixelSort(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: PixelSortParams
): void {
  const src = new Uint8ClampedArray(data);
  const vert = String(params.dir ?? 'horizontal') === 'vertical';
  const low = clamp01(Number(params.low ?? 25) / 100);
  const high = Math.max(low, clamp01(Number(params.high ?? 80) / 100));
  const desc = String(params.order ?? 'asc') === 'desc';
  const sortKey = String(params.key ?? 'brightness');
  const maxFrac = clamp01(Number(params.maxLen ?? 0) / 100);

  const outerCount = vert ? w : h;
  const innerLen = vert ? h : w;
  const maxSpan = maxFrac > 0 ? Math.max(2, Math.round(maxFrac * innerLen)) : innerLen;
  const pxAt = (o: number, i: number) => (vert ? i * w + o : o * w + i) * 4;

  const keyVal = (idx: number): number => {
    const r = src[idx];
    const g = src[idx + 1];
    const b = src[idx + 2];
    if (sortKey === 'red') return r;
    if (sortKey === 'hue' || sortKey === 'saturation') {
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const d = mx - mn;
      if (sortKey === 'saturation') return mx === 0 ? 0 : (d / mx) * 255;
      if (d === 0) return 0;
      let hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
      return hue;
    }
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };

  const spanBuf: { k: number; r: number; g: number; b: number }[] = [];
  for (let o = 0; o < outerCount; o++) {
    let i = 0;
    while (i < innerLen) {
      const p0 = pxAt(o, i);
      const l0 = luma01(src[p0], src[p0 + 1], src[p0 + 2]);
      if (l0 < low || l0 > high) {
        i++;
        continue;
      }
      let end = i;
      while (end < innerLen && end - i < maxSpan) {
        const pe = pxAt(o, end);
        const le = luma01(src[pe], src[pe + 1], src[pe + 2]);
        if (le < low || le > high) break;
        end++;
      }
      if (end - i > 1) {
        spanBuf.length = 0;
        for (let k = i; k < end; k++) {
          const p = pxAt(o, k);
          spanBuf.push({ k: keyVal(p), r: src[p], g: src[p + 1], b: src[p + 2] });
        }
        spanBuf.sort((a, b) => (desc ? b.k - a.k : a.k - b.k));
        for (let k = i; k < end; k++) {
          const p = pxAt(o, k);
          const item = spanBuf[k - i];
          data[p] = item.r;
          data[p + 1] = item.g;
          data[p + 2] = item.b;
        }
      }
      i = end > i ? end : i + 1;
    }
  }
}

export const pixelSortEffect: EffectDescriptor<PixelSortParams> = {
  id: 'pixel_sort',
  name: 'Pixel Sort Glitch',
  category: 'glitch',
  description: 'GlyphForge threshold-masked luminance/hue span sorting across horizontal or vertical scanlines.',
  defaultParams: {
    dir: 'horizontal',
    low: 25,
    high: 80,
    key: 'brightness',
    order: 'asc',
    maxLen: 0
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'dir',
      label: 'Sort Axis',
      type: 'select',
      defaultValue: 'horizontal',
      options: [
        { value: 'horizontal', label: 'Horizontal' },
        { value: 'vertical', label: 'Vertical' }
      ]
    },
    {
      id: 'key',
      label: 'Sort Key',
      type: 'select',
      defaultValue: 'brightness',
      options: [
        { value: 'brightness', label: 'Brightness' },
        { value: 'hue', label: 'Hue' },
        { value: 'saturation', label: 'Saturation' },
        { value: 'red', label: 'Red Channel' }
      ]
    },
    {
      id: 'order',
      label: 'Direction',
      type: 'select',
      defaultValue: 'asc',
      options: [
        { value: 'asc', label: 'Ascending' },
        { value: 'desc', label: 'Descending' }
      ]
    },
    { id: 'low', label: 'Low Threshold', type: 'range', min: 0, max: 95, step: 1, defaultValue: 25, unit: '%' },
    { id: 'high', label: 'High Threshold', type: 'range', min: 5, max: 100, step: 1, defaultValue: 80, unit: '%' },
    { id: 'maxLen', label: 'Max Span (0=Full)', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' }
  ],
  apply: applyPixelSort
};

// ============================================================================
// 3. RGB Split GF (Verbatim renderRgbSplit)
// ============================================================================
export interface RgbSplitGfParams {
  amount: number;
  angle: number;
  falloff: number;
  balance: number;
}

export function applyRgbSplitGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: RgbSplitGfParams
): void {
  const src = new Uint8ClampedArray(data);
  const amount = Number(params.amount ?? 40);
  const ang = (Number(params.angle ?? 0) * PI) / 180;
  const falloff = clamp01(Number(params.falloff ?? 0) / 100);
  const bal = Number(params.balance ?? 50) / 50;
  const invBal = 2 - bal;
  const shift = Math.max(1, (amount / 100) * w * 0.03);
  const nx = Math.cos(ang) * shift;
  const ny = Math.sin(ang) * shift;
  const hx = 0.5 * w;
  const hy = 0.5 * h;
  const invMax = 1 / Math.max(1, Math.hypot(hx, hy));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = 1;
      if (falloff > 0) {
        const rn = Math.hypot(x - hx, y - hy) * invMax;
        c = 1 - falloff + falloff * rn * rn;
      }
      const rx = Math.max(0, Math.min(w - 1, Math.round(x + nx * c * bal)));
      const ry = Math.max(0, Math.min(h - 1, Math.round(y + ny * c * bal)));
      const bx = Math.max(0, Math.min(w - 1, Math.round(x - nx * c * invBal)));
      const by = Math.max(0, Math.min(h - 1, Math.round(y - ny * c * invBal)));
      const di = (y * w + x) * 4;
      data[di] = src[(ry * w + rx) * 4];
      data[di + 2] = src[(by * w + bx) * 4 + 2];
    }
  }
}

export const rgbSplitGfEffect: EffectDescriptor<RgbSplitGfParams> = {
  id: 'rgb_split_gf',
  name: 'RGB Split Dispersion',
  category: 'glitch',
  description: 'GlyphForge directional red/blue channel offset with radial edge falloff & balance.',
  defaultParams: { amount: 40, angle: 0, falloff: 0, balance: 50 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'amount', label: 'Split Amount', type: 'range', min: 0, max: 200, step: 1, defaultValue: 40, unit: '%' },
    { id: 'angle', label: 'Split Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' },
    { id: 'falloff', label: 'Radial Falloff', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'balance', label: 'Red/Blue Balance', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
  ],
  apply: applyRgbSplitGf
};

// ============================================================================
// 4. Datamosh I-Frame (Verbatim renderDatamosh from 1citd-91emiv-.js)
// ============================================================================
export interface DatamoshGfParams {
  block: number;
  displace: number;
  scatter: number;
  smear: number;
  split: number;
  grain: number;
  duotone: number;
  palette: string;
  intensity: number;
  seed: number;
}

const DM_PALETTES: Record<string, string[]> = {
  cyber: ['#100a1e', '#7a2ea8', '#ff6a3d', '#ffe9c7'],
  thermal: ['#0b0618', '#521268', '#e23a2e', '#fff4a8'],
  neon: ['#090c14', '#1652a8', '#0de0b5', '#f4ff9c'],
  mono: ['#08080a', '#4a4d54', '#a7acb5', '#f6f7f9']
};

export function applyDatamoshGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: DatamoshGfParams
): void {
  const src = new Uint8ClampedArray(data);
  const uBlock = clamp01(Number(params.block ?? 22) / 100);
  const uDisplace = clamp01(Number(params.displace ?? 65) / 100);
  const uScatter = clamp01(Number(params.scatter ?? 22) / 100);
  const uSmear = clamp01(Number(params.smear ?? 45) / 100);
  const uSplit = clamp01(Number(params.split ?? 45) / 100);
  const uGrain = clamp01(Number(params.grain ?? 30) / 100);
  const uDuotone = clamp01(Number(params.duotone ?? 90) / 100);
  const uInt = clamp01(Number(params.intensity ?? 100) / 100);
  const seed = Number(params.seed ?? 4) * 1.7;

  const palHex = DM_PALETTES[String(params.palette ?? 'cyber')] ?? DM_PALETTES.cyber;
  const inks: [number, number, number][] = palHex.map((hx) => {
    const [r, g, b] = parseHexRgb(hx, [128, 128, 128]);
    return [r / 255, g / 255, b / 255];
  });
  const segs = inks.length - 1;
  const duoGrade = (r: number, g: number, b: number): [number, number, number] => {
    const lum = clamp01(0.299 * r + 0.587 * g + 0.114 * b) * segs;
    const i0 = Math.min(Math.floor(lum), segs - 1);
    const t = smoothstep(0, 1, lum - i0);
    const dr = mix(inks[i0][0], inks[i0 + 1][0], t);
    const dg = mix(inks[i0][1], inks[i0 + 1][1], t);
    const db = mix(inks[i0][2], inks[i0 + 1][2], t);
    return [mix(r, dr, uDuotone), mix(g, dg, uDuotone), mix(b, db, uDuotone)];
  };

  const blockPx = mix(18.0, 130.0, uBlock);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fragY = h - 1 - y;
    const row = Math.floor(fragY / blockPx);
    const rowJit = 0.7 + 0.6 * gfHash11(row * 1.7 + seed);
    const bW = blockPx * 1.25 * rowJit;
    const bH = blockPx;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const fragX = x + 0.5;
      const cellX = Math.floor(fragX / bW);
      const r = gfHash21XY(cellX + seed * 3.1, row + seed * 3.1);
      const r2 = gfHash21XY(row * 1.7 + seed * 2.3, cellX * 1.7 + seed * 2.3);
      const torn = r >= 1 - uScatter ? 1 : 0;

      const sxSign = gfHash11(r * 57.1) < 0.5 ? -1 : 1;
      const sySign = gfHash11(r * 23.9) < 0.5 ? -1 : 1;
      const offX = sxSign * (Math.floor(gfHash11(r * 91.7) * (2 + uDisplace * 12)) + 1);
      const offY = sySign * Math.floor(gfHash11(r * 13.3) * (1 + uDisplace * 6));

      let sPxX = fragX + (torn ? offX * bW : 0);
      let sPxY = fragY + (torn ? offY * bH : 0);

      const qX = bW * 0.25;
      const qY = bH * 0.25;
      sPxX = (Math.floor(sPxX / qX) + 0.5) * qX;
      sPxY = (Math.floor(sPxY / qY) + 0.5) * qY;

      if (torn && r2 >= 0.62 && uSmear > 0.5) {
        sPxX = (cellX + offX) * bW + bW * 0.06;
      }

      const sU = sPxX / w;
      const sV = sPxY / h;
      const ab = uSplit * 0.014 * (0.35 + torn) + uSplit * 0.002;
      gfSampleGLUV(src, w, h, sU + ab, sV, rgb);
      const cr = rgb[0] / 255;
      gfSampleGLUV(src, w, h, sU, sV, rgb);
      const cg = rgb[1] / 255;
      gfSampleGLUV(src, w, h, sU - ab, sV, rgb);
      const cb = rgb[2] / 255;

      let [outR, outG, outB] = duoGrade(cr, cg, cb);
      if (uGrain > 0.001) {
        const nVal = gfHash21XY(x + fract(seed) * 137, fragY + fract(seed * 0.7) * 79);
        const add = (nVal - 0.5) * uGrain * 0.34;
        outR += add;
        outG += add;
        outB += add;
      }

      const di = (y * w + x) * 4;
      data[di] = clampByte(outR * uInt * 255);
      data[di + 1] = clampByte(outG * uInt * 255);
      data[di + 2] = clampByte(outB * uInt * 255);
    }
    void v;
  }
}

export const datamoshGfEffect: EffectDescriptor<DatamoshGfParams> = {
  id: 'datamosh_gf',
  name: 'Datamosh Macroblocks',
  category: 'glitch',
  description: 'GlyphForge P-frame macroblock tear, horizontal streak smear & multi-ink duotone grade.',
  defaultParams: {
    block: 22,
    displace: 65,
    scatter: 22,
    smear: 45,
    split: 45,
    grain: 30,
    duotone: 90,
    palette: 'cyber',
    intensity: 100,
    seed: 4
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'palette',
      label: 'Grade Palette',
      type: 'select',
      defaultValue: 'cyber',
      options: [
        { value: 'cyber', label: 'Cyber Violet' },
        { value: 'thermal', label: 'Thermal Ember' },
        { value: 'neon', label: 'Neon Mint' },
        { value: 'mono', label: 'Monochrome' }
      ]
    },
    { id: 'block', label: 'Block Size', type: 'range', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' },
    { id: 'displace', label: 'Block Shift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    { id: 'scatter', label: 'Tear Fraction', type: 'range', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' },
    { id: 'smear', label: 'Streak Smear', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'split', label: 'Chroma Split', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'grain', label: 'Codec Grain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'duotone', label: 'Duotone Grade', type: 'range', min: 0, max: 100, step: 1, defaultValue: 90, unit: '%' },
    { id: 'intensity', label: 'Output Gain', type: 'range', min: 10, max: 100, step: 1, defaultValue: 100, unit: '%' },
    { id: 'seed', label: 'Seed', type: 'range', min: 1, max: 50, step: 1, defaultValue: 4 }
  ],
  apply: applyDatamoshGf
};

// ============================================================================
// 5. Digital Glitch Sync Loss (Verbatim renderGlitch from 1citd-91emiv-.js)
// ============================================================================
export interface DigitalGlitchParams {
  coverage: number;
  position: number;
  displace: number;
  split: number;
  blocks: number;
  spectrum: number;
  noise: number;
  desat: number;
  seed: number;
}

export function applyDigitalGlitch(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: DigitalGlitchParams
): void {
  const src = new Uint8ClampedArray(data);
  const cov = clamp01(Number(params.coverage ?? 70) / 100);
  const center = clamp01(Number(params.position ?? 30) / 100);
  const dsp = clamp01(Number(params.displace ?? 55) / 100);
  const spl = clamp01(Number(params.split ?? 60) / 100);
  const uBlocks = clamp01(Number(params.blocks ?? 55) / 100);
  const spc = clamp01(Number(params.spectrum ?? 70) / 100);
  const nz = clamp01(Number(params.noise ?? 20) / 100);
  const uDesat = clamp01(Number(params.desat ?? 85) / 100);
  const seed = Number(params.seed ?? 3) * 1.7;

  const cov4 = cov ** 4;
  const bandH = 0.04 + cov * 0.55 + cov4 * 1.75;
  const full = smoothstep(0.72, 1.0, cov);
  const sliceH = mix(46.0, 7.0, dsp);
  const bw = mix(0.24, 0.05, uBlocks);
  const bh = mix(0.14, 0.032, uBlocks);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fragY = h - 1 - y;
    const dBand = Math.abs(v - center);
    let band = 1 - smoothstep(bandH * 0.5 - 0.015, bandH * 0.5 + 0.03, dBand);
    const rowN = Math.floor(v * 90.0);
    const rag = 0.55 + 0.45 * (gfHash11(rowN * 1.7 + seed) >= 0.25 ? 1 : 0);
    band *= mix(rag, 1.0, full);
    const field = clamp01(band);

    const slice = Math.floor(fragY / sliceH);
    const isActiveSlice = gfHash11(slice * 1.13 + seed * 0.7) >= 0.55 ? 1 : 0;
    const dx = (gfHash11(slice * 2.31 + seed) - 0.5) * dsp * 0.22 * field * isActiveSlice;
    const frozen = gfHash11(slice * 3.7 + seed) >= 0.72 ? field : 0;
    const sliceTopV = (slice * sliceH) / h;
    const baseV = mix(v, sliceTopV, frozen);
    const scanDark = 1 - 0.12 * field * (fract(fragY * 0.5) >= 0.5 ? 1 : 0);
    const bCellY = Math.floor((v - center) / bh);

    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      let gu = u + dx;
      let gv = baseV;
      let blkCorrupt = 0;
      let blkR = 0;

      if (uBlocks > 0.001) {
        const bCellX = Math.floor(u / bw);
        blkR = gfHash21XY(bCellX + seed * 3.37, bCellY + seed * 3.37);
        const isActBlk = blkR >= 1 - uBlocks * 0.7 && band >= 0.12 ? 1 : 0;
        if (isActBlk) {
          gu += (gfHash11(blkR * 11.3) - 0.5) * 0.3 * uBlocks;
          gv += (gfHash11(blkR * 17.1) - 0.5) * 0.06 * uBlocks;
          if (gfHash11(blkR * 5.0) >= 0.45) blkCorrupt = 1;
        }
      }

      const ab = spl * 0.02 * field + spl * 0.003;
      gfSampleGLUV(src, w, h, gu + ab, gv, rgb);
      const cr = rgb[0] / 255;
      gfSampleGLUV(src, w, h, gu, gv, rgb);
      const cg = rgb[1] / 255;
      gfSampleGLUV(src, w, h, gu - ab, gv, rgb);
      const cb = rgb[2] / 255;

      const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
      const dAmt = uDesat * (1 - field * 0.7);
      let colR = mix(cr, lum, dAmt);
      let colG = mix(cg, lum, dAmt);
      let colB = mix(cb, lum, dAmt);

      if (blkCorrupt > 0.5) {
        const rotSwap = gfHash11(blkR * 9.0) > 0.5;
        const swR = rotSwap ? colG : colB;
        const swG = rotSwap ? colB : colR;
        const swB = rotSwap ? colR : colG;
        let qR = Math.floor(swR * 5) / 5 + 0.05;
        let qG = Math.floor(swG * 5) / 5 + 0.05;
        let qB = Math.floor(swB * 5) / 5 + 0.05;
        if (gfHash11(blkR * 4.0) >= 0.68) {
          const [iR, iG, iB] = gfHsv2Rgb(fract(blkR * 2.3 + seed * 0.11), 0.9, 0.55 + 0.45 * lum);
          qR = iR; qG = iG; qB = iB;
        }
        colR = mix(colR, qR, 0.85);
        colG = mix(colG, qG, 0.85);
        colB = mix(colB, qB, 0.85);
      }

      if (spc > 0.001 && gfHash11(rowN * 3.1 + seed) >= 0.8) {
        const [sR, sG, sB] = gfHsv2Rgb(fract(u * 3 + seed * 0.17), 0.85, 1.0);
        const sMul = 0.5 + 0.5 * lum + 0.3;
        const specAmt = spc * band;
        colR = mix(colR, sR * sMul, specAmt);
        colG = mix(colG, sG * sMul, specAmt);
        colB = mix(colB, sB * sMul, specAmt);
      }

      if (nz > 0.001) {
        const nVal = gfHash21XY(x + fract(seed) * 137, fragY + fract(seed * 0.7) * 79);
        const add = (nVal - 0.5) * nz * 0.25 * (0.3 + 0.7 * field);
        colR += add; colG += add; colB += add;
      }

      const di = (y * w + x) * 4;
      data[di] = clampByte(colR * scanDark * 255);
      data[di + 1] = clampByte(colG * scanDark * 255);
      data[di + 2] = clampByte(colB * scanDark * 255);
    }
  }
}

export const digitalGlitchEffect: EffectDescriptor<DigitalGlitchParams> = {
  id: 'digital_glitch',
  name: 'Digital Glitch Sync-Loss',
  category: 'glitch',
  description: 'GlyphForge horizontal tear slices, frozen lines, rotated macroblocks & spectral streaks.',
  defaultParams: {
    coverage: 70,
    position: 30,
    displace: 55,
    split: 60,
    blocks: 55,
    spectrum: 70,
    noise: 20,
    desat: 85,
    seed: 3
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'coverage', label: 'Band Coverage', type: 'range', min: 5, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'position', label: 'Band Position Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'displace', label: 'Slice Tear', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'split', label: 'Chroma Split', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'blocks', label: 'Corrupt Blocks', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'spectrum', label: 'Spectral Streaks', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'noise', label: 'Digital Noise', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'desat', label: 'Desaturate Base', type: 'range', min: 0, max: 100, step: 1, defaultValue: 85, unit: '%' },
    { id: 'seed', label: 'Glitch Seed', type: 'range', min: 1, max: 50, step: 1, defaultValue: 3 }
  ],
  apply: applyDigitalGlitch
};

// ============================================================================
// 6. Fragment Circular Multi-Copy Echo (Verbatim 14oy7epej0wf_ `fragment`)
// ============================================================================
export interface FragmentEchoParams {
  offset: number;
  copies: number;
}

export function applyFragmentEcho(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: FragmentEchoParams
): void {
  const src = new Uint8ClampedArray(data);
  const offset = Math.max(1, Math.round(Number(params.offset ?? 6)));
  const copies = Math.max(2, Math.min(8, Math.round(Number(params.copies ?? 4))));
  const inv = 1 / copies;
  const ox = new Int32Array(copies);
  const oy = new Int32Array(copies);
  for (let i = 0; i < copies; i++) {
    const a = (i / copies) * TAU;
    ox[i] = Math.round(Math.cos(a) * offset);
    oy[i] = Math.round(Math.sin(a) * offset);
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let ar = 0; let ag = 0; let ab = 0;
      for (let i = 0; i < copies; i++) {
        const sx = Math.max(0, Math.min(w - 1, x - ox[i]));
        const sy = Math.max(0, Math.min(h - 1, y - oy[i]));
        const si = (sy * w + sx) * 4;
        ar += src[si]; ag += src[si + 1]; ab += src[si + 2];
      }
      const di = (y * w + x) * 4;
      data[di] = clampByte(ar * inv);
      data[di + 1] = clampByte(ag * inv);
      data[di + 2] = clampByte(ab * inv);
    }
  }
}

export const fragmentEchoEffect: EffectDescriptor<FragmentEchoParams> = {
  id: 'fragment_echo',
  name: 'Fragment Echo Rings',
  category: 'glitch',
  description: 'GlyphForge symmetric circular multi-exposure offset copies.',
  defaultParams: { offset: 6, copies: 4 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'offset', label: 'Echo Radius', type: 'range', min: 1, max: 40, step: 1, defaultValue: 6, unit: 'px' },
    { id: 'copies', label: 'Copy Count', type: 'range', min: 2, max: 8, step: 1, defaultValue: 4 }
  ],
  apply: applyFragmentEcho
};

// ============================================================================
// 7. Diffuse Scatter (Verbatim 14oy7epej0wf_ `diffuse`)
// ============================================================================
export interface DiffuseScatterParams {
  radius: number;
  mode: string;
}

function murmurHash(n: number): number {
  let t = Math.imul(n | 0, 0x9e3779b1);
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 0x100000000;
}

export function applyDiffuseScatter(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: DiffuseScatterParams
): void {
  const src = new Uint8ClampedArray(data);
  const rad = Math.max(1, Math.round(Number(params.radius ?? 4)));
  const mode = String(params.mode ?? 'normal');

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const ang = TAU * murmurHash(idx);
      const dist = murmurHash(~idx) * rad;
      const sx = Math.max(0, Math.min(w - 1, x + Math.round(Math.cos(ang) * dist)));
      const sy = Math.max(0, Math.min(h - 1, y + Math.round(Math.sin(ang) * dist)));
      const rIdx = idx * 4;
      const sIdx = (sy * w + sx) * 4;
      let pick = sIdx;
      if (mode !== 'normal') {
        const lCur = 0.299 * src[rIdx] + 0.587 * src[rIdx + 1] + 0.114 * src[rIdx + 2];
        const lNew = 0.299 * src[sIdx] + 0.587 * src[sIdx + 1] + 0.114 * src[sIdx + 2];
        const cond = mode === 'lighten' ? lNew > lCur : lNew < lCur;
        pick = cond ? sIdx : rIdx;
      }
      data[rIdx] = src[pick];
      data[rIdx + 1] = src[pick + 1];
      data[rIdx + 2] = src[pick + 2];
    }
  }
}

export const diffuseScatterEffect: EffectDescriptor<DiffuseScatterParams> = {
  id: 'diffuse_scatter',
  name: 'Diffuse Scatter Dissolve',
  category: 'glitch',
  description: 'GlyphForge Murmur-hashed isotropic pixel scatter with Lighten/Darken conditional modes.',
  defaultParams: { radius: 4, mode: 'normal' },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'radius', label: 'Scatter Radius', type: 'range', min: 1, max: 24, step: 1, defaultValue: 4, unit: 'px' },
    {
      id: 'mode',
      label: 'Blend Logic',
      type: 'select',
      defaultValue: 'normal',
      options: [
        { value: 'normal', label: 'Replace Normal' },
        { value: 'lighten', label: 'Lighten Only' },
        { value: 'darken', label: 'Darken Only' }
      ]
    }
  ],
  apply: applyDiffuseScatter
};
