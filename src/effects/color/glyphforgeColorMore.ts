// Verbatim GlyphForge Color & Tone Effects:
// - Anaglyph 3D (Red/Cyan, Green/Magenta, ChromaDepth)
// - Chrome Liquid Metal
// - Duotone Smooth Grade
// - Gradient Map (8 Palettes + Bands + Midpoint)
// - Histogram-Adaptive Posterize
// - Thin Film Soap-Bubble Interference
// - Warhol Pop Grid
// - Hard/Smooth Luminance Threshold
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  fract,
  gfBoxBlurFloat,
  luma01,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

// ============================================================================
// 1. Anaglyph 3D (Verbatim renderAnaglyph)
// ============================================================================
export interface AnaglyphParams {
  scheme: string;
  disparity: number;
  focus: number;
  depthBlur: number;
}

export function applyAnaglyph(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: AnaglyphParams
): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const disparity = (Number(params.disparity ?? 40) / 100) * 32;
  const focus = clamp01(Number(params.focus ?? 50) / 100);
  const depthBlur = 1 + Math.round((Number(params.depthBlur ?? 60) / 100) * 15);
  const scheme = String(params.scheme ?? 'redcyan');

  const lum = new Float32Array(n);
  const depth = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const v = luma01(src[p], src[p + 1], src[p + 2]);
    lum[i] = v;
    depth[i] = v;
  }
  gfBoxBlurFloat(depth, w, h, depthBlur);

  if (scheme === 'chromadepth') {
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const hueDeg = (1 - clamp01(depth[i])) * 240;
      const val = 0.35 + 0.65 * lum[i];
      const chroma = 0.85 * val;
      const hSec = hueDeg / 60;
      const x = chroma * (1 - Math.abs((hSec % 2) - 1));
      const m = val - chroma;
      let r = 0;
      let g = 0;
      let b = 0;
      if (hSec < 1) {
        r = chroma;
        g = x;
      } else if (hSec < 2) {
        r = x;
        g = chroma;
      } else if (hSec < 3) {
        g = chroma;
        b = x;
      } else if (hSec < 4) {
        g = x;
        b = chroma;
      } else if (hSec < 5) {
        r = x;
        b = chroma;
      } else {
        r = chroma;
        b = x;
      }
      data[p] = clampByte((r + m) * 255);
      data[p + 1] = clampByte((g + m) * 255);
      data[p + 2] = clampByte((b + m) * 255);
    }
    return;
  }

  const isGm = scheme === 'greenmagenta';
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const o = disparity * (depth[i] - focus);
      const sxPos = Math.max(0, Math.min(w - 1, Math.round(x + o)));
      const sxNeg = Math.max(0, Math.min(w - 1, Math.round(x - o)));
      const uIdx = (y * w + sxPos) * 4;
      const mIdx = (y * w + sxNeg) * 4;
      if (isGm) {
        data[p] = src[mIdx];
        data[p + 1] = src[uIdx + 1];
      } else {
        data[p] = src[uIdx];
        data[p + 1] = src[mIdx + 1];
      }
      data[p + 2] = src[mIdx + 2];
    }
  }
}

export const anaglyphEffect: EffectDescriptor<AnaglyphParams> = {
  id: 'anaglyph',
  name: 'Anaglyph 3D Stereo',
  category: 'color',
  description: 'GlyphForge stereoscopic depth-displaced anaglyph & ChromaDepth spectrum.',
  defaultParams: { scheme: 'redcyan', disparity: 40, focus: 50, depthBlur: 60 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'scheme',
      label: 'Stereo Mode',
      type: 'select',
      defaultValue: 'redcyan',
      options: [
        { value: 'redcyan', label: 'Red / Cyan' },
        { value: 'greenmagenta', label: 'Green / Magenta' },
        { value: 'chromadepth', label: 'ChromaDepth' }
      ]
    },
    { id: 'disparity', label: 'Parallax Shift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'focus', label: 'Zero Plane Focus', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'depthBlur', label: 'Depth Smoothing', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' }
  ],
  apply: applyAnaglyph
};

// ============================================================================
// 2. Chrome Liquid Metal (Verbatim renderChrome)
// ============================================================================
export interface ChromeParams {
  tint: string;
  bands: number;
  smooth: number;
  lightAngle: number;
  shine: number;
}

const CHROME_TINTS: Record<string, [[number, number, number], [number, number, number]]> = {
  steel: [[25, 35, 55], [210, 225, 255]],
  gold: [[50, 35, 8], [255, 215, 120]],
  copper: [[50, 20, 10], [245, 150, 90]],
  mono: [[15, 15, 18], [240, 242, 248]]
};

export function applyChrome(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ChromeParams
): void {
  const n = w * h;
  const bands = Math.max(1, Math.min(20, Math.round(Number(params.bands ?? 6))));
  const smooth = 1 + Math.round((Number(params.smooth ?? 50) / 100) * 12);
  const lightRad = (Number(params.lightAngle ?? 135) * PI) / 180;
  const shine = 2 + (Number(params.shine ?? 60) / 100) * 70;
  const tintKey = String(params.tint ?? 'steel');
  const isOil = tintKey === 'oilslick';
  const [darkCol, brightCol] = CHROME_TINTS[tintKey] ?? CHROME_TINTS.steel;

  const height = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    height[i] = luma01(data[p], data[p + 1], data[p + 2]);
  }
  gfBoxBlurFloat(height, w, h, smooth);

  const lCos = Math.cos(lightRad);
  const lSin = Math.sin(lightRad);

  for (let y = 0; y < h; y++) {
    const yUp = y > 0 ? y - 1 : 0;
    const yDn = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xL = x > 0 ? x - 1 : 0;
      const xR = x < w - 1 ? x + 1 : w - 1;
      const idxPx = y * w + x;
      const val = height[idxPx];
      const wave = Math.abs(Math.sin(val * bands * PI));
      const gx = height[y * w + xL] - height[y * w + xR];
      const gy = height[yUp * w + x] - height[yDn * w + x];
      const gLen = Math.sqrt(gx * gx + gy * gy + 0.0225) || 1;
      const nx = gx / gLen;
      const ny = gy / gLen;
      const ndotl = Math.max(0, nx * lCos + ny * lSin);
      const spec = Math.pow(ndotl, shine) * 255;
      const shade = 0.4 + 0.6 * (0.55 + 0.45 * (-0.5 * ny + 0.5));

      let cr = 0;
      let cg = 0;
      let cb = 0;
      if (isOil) {
        const hue = (320 * wave + 90 * val) % 360;
        const valC = 0.5 + 0.5 * wave;
        const ch = 0.7 * valC;
        const hSec = hue / 60;
        const xx = ch * (1 - Math.abs((hSec % 2) - 1));
        const m = valC - ch;
        let fr = 0;
        let fg = 0;
        let fb = 0;
        if (hSec < 1) {
          fr = ch;
          fg = xx;
        } else if (hSec < 2) {
          fr = xx;
          fg = ch;
        } else if (hSec < 3) {
          fg = ch;
          fb = xx;
        } else if (hSec < 4) {
          fg = xx;
          fb = ch;
        } else if (hSec < 5) {
          fr = xx;
          fb = ch;
        } else {
          fr = ch;
          fb = xx;
        }
        cr = (fr + m) * 255;
        cg = (fg + m) * 255;
        cb = (fb + m) * 255;
      } else {
        cr = darkCol[0] + (brightCol[0] - darkCol[0]) * wave;
        cg = darkCol[1] + (brightCol[1] - darkCol[1]) * wave;
        cb = darkCol[2] + (brightCol[2] - darkCol[2]) * wave;
      }

      const p = idxPx * 4;
      data[p] = clampByte(cr * shade + spec);
      data[p + 1] = clampByte(cg * shade + spec);
      data[p + 2] = clampByte(cb * shade + spec);
    }
  }
}

export const chromeEffect: EffectDescriptor<ChromeParams> = {
  id: 'chrome',
  name: 'Chrome Reflective Relief',
  category: 'color',
  description: 'GlyphForge metallic solarized contour bands with directional specular highlights.',
  defaultParams: { tint: 'steel', bands: 6, smooth: 50, lightAngle: 135, shine: 60 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'tint',
      label: 'Metal Tint',
      type: 'select',
      defaultValue: 'steel',
      options: [
        { value: 'steel', label: 'Brushed Steel' },
        { value: 'gold', label: 'Molten Gold' },
        { value: 'copper', label: 'Copper' },
        { value: 'mono', label: 'Monochrome' },
        { value: 'oilslick', label: 'Oil-Slick Chrome' }
      ]
    },
    { id: 'bands', label: 'Reflection Bands', type: 'range', min: 1, max: 20, step: 1, defaultValue: 6 },
    { id: 'smooth', label: 'Surface Smoothing', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'lightAngle', label: 'Light Angle', type: 'range', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
    { id: 'shine', label: 'Specular Focus', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' }
  ],
  apply: applyChrome
};

// ============================================================================
// 3. Duotone Grade (Verbatim renderDuotone)
// ============================================================================
export interface DuotoneGfParams {
  shadow: string;
  highlight: string;
  midpoint: number;
  contrast: number;
}

export function applyDuotoneGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: DuotoneGfParams
): void {
  const sh = parseHexRgb(params.shadow || '#1a1636', [26, 22, 54]);
  const hi = parseHexRgb(params.highlight || '#f5c542', [245, 197, 66]);
  const mid = Number(params.midpoint ?? 50) / 100;
  const ctr = Number(params.contrast ?? 100) / 100;
  for (let i = 0; i < w * h * 4; i += 4) {
    let lum = luma01(data[i], data[i + 1], data[i + 2]);
    lum = clamp01((lum - mid) * ctr + mid);
    data[i] = clampByte(sh[0] + (hi[0] - sh[0]) * lum);
    data[i + 1] = clampByte(sh[1] + (hi[1] - sh[1]) * lum);
    data[i + 2] = clampByte(sh[2] + (hi[2] - sh[2]) * lum);
  }
}

export const duotoneGfEffect: EffectDescriptor<DuotoneGfParams> = {
  id: 'duotone_gf',
  name: 'Duotone Midpoint Grade',
  category: 'color',
  description: 'GlyphForge shadow-to-highlight ink remap with midpoint & contrast curve.',
  defaultParams: { shadow: '#1a1636', highlight: '#f5c542', midpoint: 50, contrast: 100 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'shadow', label: 'Shadow Ink', type: 'color', defaultValue: '#1a1636' },
    { id: 'highlight', label: 'Highlight Ink', type: 'color', defaultValue: '#f5c542' },
    { id: 'midpoint', label: 'Midpoint Pivot', type: 'range', min: 10, max: 90, step: 1, defaultValue: 50, unit: '%' },
    { id: 'contrast', label: 'Tone Contrast', type: 'range', min: 20, max: 250, step: 5, defaultValue: 100, unit: '%' }
  ],
  apply: applyDuotoneGf
};

// ============================================================================
// 4. Gradient Map GF (Verbatim renderGradientMap — 8 Scientific/Neon Palettes)
// ============================================================================
export interface GradientMapGfParams {
  palette: string;
  mix: number;
  contrast: number;
  midpoint: number;
  bands: number;
}

const GF_GM_PALETTES: Record<string, [number, number, number][]> = {
  inferno: [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]],
  viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
  magma: [[0, 0, 4], [40, 11, 84], [101, 21, 110], [183, 55, 121], [240, 110, 120], [254, 180, 130], [252, 253, 191]],
  sunset: [[20, 16, 54], [86, 32, 104], [173, 54, 105], [240, 110, 80], [255, 190, 90]],
  tealorange: [[8, 30, 44], [18, 74, 92], [150, 150, 140], [224, 150, 90], [250, 210, 140]],
  noir: [[8, 10, 20], [60, 66, 86], [150, 156, 172], [235, 238, 245]],
  cyberpunk: [[12, 4, 30], [120, 10, 120], [220, 20, 140], [80, 200, 230], [200, 255, 255]],
  gold: [[16, 10, 4], [70, 42, 20], [150, 100, 44], [214, 166, 92], [250, 232, 180]]
};

export function applyGradientMapGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: GradientMapGfParams
): void {
  const pal = GF_GM_PALETTES[String(params.palette ?? 'inferno')] ?? GF_GM_PALETTES.inferno;
  const mixAmt = clamp01(Number(params.mix ?? 100) / 100);
  const contrast = 1 + (Number(params.contrast ?? 30) / 100) * 2;
  const mp = Number(params.midpoint ?? 50);
  const gamma = mp <= 50 ? 0.4 + (mp / 50) * 0.6 : 1 + ((mp - 50) / 50) * 2;
  const bands = Math.max(0, Math.min(32, Math.round(Number(params.bands ?? 0))));
  const maxIdx = pal.length - 1;

  for (let i = 0; i < w * h * 4; i += 4) {
    let t = clamp01((luma01(data[i], data[i + 1], data[i + 2]) - 0.5) * contrast + 0.5);
    t = Math.pow(t, gamma);
    if (bands > 1) t = Math.round(t * (bands - 1)) / (bands - 1);
    const pos = t * maxIdx;
    const idx0 = Math.min(maxIdx - 1, Math.floor(pos));
    const f = pos - idx0;
    const c0 = pal[idx0];
    const c1 = pal[idx0 + 1];
    const mr = c0[0] + (c1[0] - c0[0]) * f;
    const mg = c0[1] + (c1[1] - c0[1]) * f;
    const mb = c0[2] + (c1[2] - c0[2]) * f;
    data[i] = clampByte(data[i] + (mr - data[i]) * mixAmt);
    data[i + 1] = clampByte(data[i + 1] + (mg - data[i + 1]) * mixAmt);
    data[i + 2] = clampByte(data[i + 2] + (mb - data[i + 2]) * mixAmt);
  }
}

export const gradientMapGfEffect: EffectDescriptor<GradientMapGfParams> = {
  id: 'gradient_map_gf',
  name: 'Scientific Gradient Map',
  category: 'color',
  description: 'GlyphForge Inferno/Viridis/Magma/Cyberpunk color ramps with posterize banding.',
  defaultParams: { palette: 'inferno', mix: 100, contrast: 30, midpoint: 50, bands: 0 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'palette',
      label: 'Color Map',
      type: 'select',
      defaultValue: 'inferno',
      options: [
        { value: 'inferno', label: 'Inferno' },
        { value: 'viridis', label: 'Viridis' },
        { value: 'magma', label: 'Magma' },
        { value: 'sunset', label: 'Sunset' },
        { value: 'tealorange', label: 'Teal & Orange' },
        { value: 'noir', label: 'Noir' },
        { value: 'cyberpunk', label: 'Cyberpunk' },
        { value: 'gold', label: 'Gold' }
      ]
    },
    { id: 'mix', label: 'Map Mix', type: 'range', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    { id: 'contrast', label: 'Tone Contrast', type: 'range', min: -40, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'midpoint', label: 'Gamma Midpoint', type: 'range', min: 5, max: 95, step: 1, defaultValue: 50, unit: '%' },
    { id: 'bands', label: 'Stepped Bands', type: 'range', min: 0, max: 32, step: 1, defaultValue: 0 }
  ],
  apply: applyGradientMapGf
};

// ============================================================================
// 5. Histogram-Adaptive Posterize (Verbatim renderPosterize)
// ============================================================================
export interface PosterizeGfParams {
  levels: number;
}

export function applyPosterizeGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: PosterizeGfParams
): void {
  const levels = Math.max(2, Math.min(16, Math.round(Number(params.levels ?? 6))));
  const n = w * h;
  const lum = new Float32Array(n);
  const satHist = new Uint32Array(256);
  const lumHist = new Uint32Array(256);

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = (77 * r + 150 * g + 29 * b) >> 8;
    lum[i] = y;
    const dr = Math.abs(r - y);
    const dg = Math.abs(g - y);
    const db = Math.abs(b - y);
    const maxDev = Math.min(255, Math.max(dr, dg, db));
    satHist[maxDev]++;
  }

  const smoothRad = Math.min(6, Math.max(2, Math.round(Math.min(w, h) / 160)));
  gfBoxBlurFloat(lum, w, h, smoothRad);
  for (let i = 0; i < n; i++) {
    lumHist[Math.max(0, Math.min(255, lum[i] | 0))]++;
  }

  const cut = Math.max(1, Math.round(0.01 * n));
  let acc = 0;
  let lo = 0;
  for (let b = 0; b < 256; b++) {
    acc += lumHist[b];
    if (acc >= cut) {
      lo = b;
      break;
    }
  }
  acc = 0;
  let hi = 255;
  for (let b = 255; b >= 0; b--) {
    acc += lumHist[b];
    if (acc >= cut) {
      hi = b;
      break;
    }
  }
  lo = 8 * Math.floor(lo / 8);
  hi = 8 * Math.ceil(hi / 8);
  if (hi - lo < 48) {
    lo = Math.max(0, Math.round((hi + lo) / 2 - 24));
    hi = Math.min(255, lo + 48);
  }

  const span = Math.max(1, hi - lo);
  const maxBand = levels - 1;
  const lut = new Float32Array(256);
  for (let b = 0, cdf = 0; b < 256; b++) {
    const eq = (cdf + 0.5 * lumHist[b]) / n;
    cdf += lumHist[b];
    const lin = clamp01((b - lo) / span);
    lut[b] = (0.6 * eq + 0.4 * lin) * maxBand;
  }

  const sumBin = new Float32Array(levels);
  const cntBin = new Float32Array(levels);
  for (let b = 0; b < 256; b++) {
    if (!lumHist[b]) continue;
    const bin = Math.max(0, Math.min(maxBand, Math.round(lut[b])));
    sumBin[bin] += b * lumHist[b];
    cntBin[bin] += lumHist[b];
  }
  const lowOut = 0.55 * lo;
  const stepOut = (hi + (255 - hi) * 0.45 - lowOut) / maxBand;
  const bandVal = new Float32Array(levels);
  for (let b = 0; b <= maxBand; b++) {
    const linVal = lowOut + b * stepOut;
    bandVal[b] = cntBin[b] ? (sumBin[b] / cntBin[b]) * 0.35 + 0.65 * linVal : linVal;
  }

  const satCut = Math.max(1, Math.round(0.02 * n));
  let sAcc = 0;
  let sMax = 255;
  for (let b = 255; b >= 0; b--) {
    sAcc += satHist[b];
    if (sAcc >= satCut) {
      sMax = b;
      break;
    }
  }
  sMax = Math.max(12, 4 * Math.ceil(sMax / 4));
  const cStep = sMax / Math.max(2, Math.round(levels / 2));

  const bins = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const q = Math.round(lut[Math.max(0, Math.min(255, lum[i] | 0))]);
    bins[i] = Math.max(0, Math.min(maxBand, q));
  }
  const cleanBins = new Uint8Array(bins);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const nb = bins[idx - 1];
      if (bins[idx] !== nb && bins[idx + 1] === nb && bins[idx - w] === nb && bins[idx + w] === nb) {
        cleanBins[idx] = nb;
      }
    }
  }

  const chromaScale = new Float32Array(256);
  chromaScale[0] = 0;
  for (let i = 1; i < 256; i++) {
    chromaScale[i] = (Math.round(i / cStep) * cStep) / i;
  }

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = (77 * r + 150 * g + 29 * b) >> 8;
    const fVal = bandVal[cleanBins[i]];
    let dr = r - y;
    let dg = g - y;
    let db = b - y;
    const mDev = Math.min(255, Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)));
    const cs = chromaScale[mDev];
    dr *= cs;
    dg *= cs;
    db *= cs;
    const lShift = (77 * dr + 150 * dg + 29 * db) / 256;
    data[p] = clampByte(fVal + dr - lShift);
    data[p + 1] = clampByte(fVal + dg - lShift);
    data[p + 2] = clampByte(fVal + db - lShift);
  }
}

export const posterizeGfEffect: EffectDescriptor<PosterizeGfParams> = {
  id: 'posterize_gf',
  name: 'Posterize Adaptive',
  category: 'color',
  description: 'GlyphForge CDF-equalized silkscreen posterize with island cleanup & chroma stepping.',
  defaultParams: { levels: 6 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'levels', label: 'Posterize Levels', type: 'range', min: 2, max: 16, step: 1, defaultValue: 6 }
  ],
  apply: applyPosterizeGf
};

// ============================================================================
// 6. Thin Film Interference (Verbatim renderThinFilm)
// ============================================================================
export interface ThinFilmParams {
  thickness: number;
  bands: number;
  swirl: number;
  sheen: number;
  hue: number;
}

function tfHash(x: number): number {
  return fract(43758.5453 * Math.sin(127.1 * x));
}

function tfNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = tfHash(ix + 57.7 * iy);
  const b = tfHash(ix + 1 + 57.7 * iy);
  const c = tfHash(ix + (iy + 1) * 57.7);
  const d = tfHash(ix + 1 + (iy + 1) * 57.7);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function tfFbm(x: number, y: number): number {
  let s = 0;
  let a = 0.5;
  let freq = 1;
  for (let i = 0; i < 3; i++) {
    s += a * tfNoise(x * freq, y * freq);
    a *= 0.5;
    freq *= 2.03;
  }
  return s;
}

export function applyThinFilm(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ThinFilmParams
): void {
  const thickness = Number(params.thickness ?? 40) / 100;
  const bands = 0.5 + (Number(params.bands ?? 45) / 100) * 5.5;
  const swirl = Number(params.swirl ?? 55) / 100;
  const sheen = Number(params.sheen ?? 80) / 100;
  const hueOff = Number(params.hue ?? 0) / 360;
  const scale = 3.5 / Math.max(1, Math.min(w, h));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = luma01(r, g, b);
      const mx = x * scale;
      const my = y * scale;
      const p = tfFbm(0.6 * mx + 1.7, 0.6 * my + 9.2);
      const f = tfFbm(mx + 2.4 * swirl * p, my + 2.4 * swirl * p);
      const phase = fract((thickness + 0.55 * lum + swirl * (f - 0.5) * 1.3) * bands + hueOff);
      const amp = (0.32 + 0.68 * lum) * 255;
      const tr = (0.5 + 0.5 * Math.cos(TAU * phase)) * amp;
      const tg = (0.5 + 0.5 * Math.cos(TAU * (phase + 1 / 3))) * amp;
      const tb = (0.5 + 0.5 * Math.cos(TAU * (phase + 2 / 3))) * amp;
      data[idx] = clampByte(r + (tr - r) * sheen);
      data[idx + 1] = clampByte(g + (tg - g) * sheen);
      data[idx + 2] = clampByte(b + (tb - b) * sheen);
    }
  }
}

export const thinFilmEffect: EffectDescriptor<ThinFilmParams> = {
  id: 'thin_film',
  name: 'Thin-Film Interference',
  category: 'color',
  description: 'GlyphForge organic soap-bubble optical interference contour film.',
  defaultParams: { thickness: 40, bands: 45, swirl: 55, sheen: 80, hue: 0 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'thickness', label: 'Film Thickness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'bands', label: 'Fringe Frequency', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'swirl', label: 'Fluid Swirl', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'sheen', label: 'Film Opacity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' },
    { id: 'hue', label: 'Hue Phase', type: 'range', min: 0, max: 360, step: 5, defaultValue: 0, unit: '°' }
  ],
  apply: applyThinFilm
};

// ============================================================================
// 7. Warhol Pop-Art Screenprint Grid (Verbatim renderWarhol)
// ============================================================================
export interface WarholParams {
  palette: string;
  grid: number;
  levels: number;
  contrast: number;
  gap: number;
}

const WARHOL_PALETTES: Record<string, [number, number, number][]> = {
  pop: [[236, 64, 122], [255, 214, 64], [38, 198, 218], [124, 77, 255], [255, 112, 67], [15, 15, 22], [255, 245, 225], [139, 195, 74], [3, 169, 244], [233, 30, 99]],
  neon: [[255, 0, 170], [0, 229, 255], [41, 98, 255], [118, 255, 3], [255, 234, 0], [124, 20, 160], [12, 10, 24]],
  acid: [[205, 255, 0], [255, 145, 0], [255, 0, 200], [0, 200, 180], [140, 60, 220], [255, 255, 90], [20, 22, 16]],
  warm: [[229, 57, 53], [255, 143, 0], [255, 202, 40], [121, 85, 72], [255, 236, 209], [136, 14, 79], [244, 143, 177]]
};

export function applyWarhol(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: WarholParams
): void {
  const src = new Uint8ClampedArray(data);
  const grid = Math.max(2, Math.min(6, Math.round(Number(params.grid ?? 2))));
  const levels = Math.max(2, Math.min(5, Math.round(Number(params.levels ?? 4))));
  const ctr = 1 + (Number(params.contrast ?? 40) / 100) * 2.2;
  const pal = WARHOL_PALETTES[String(params.palette ?? 'pop')] ?? WARHOL_PALETTES.pop;
  const tileW = w / grid;
  const tileH = h / grid;
  const gap = Math.round((Number(params.gap ?? 6) / 100) * (0.12 * Math.min(tileW, tileH)));
  const pLen = pal.length;
  const stride = Math.max(1, Math.floor(pLen / 4));

  const tileSwatches: [number, number, number][][] = [];
  for (let i = 0; i < grid * grid; i++) {
    const startIdx = Math.floor(tfHash(i + 1) * pLen);
    const quad = [
      pal[startIdx],
      pal[(startIdx + stride) % pLen],
      pal[(startIdx + 2 * stride) % pLen],
      pal[(startIdx + 3 * stride) % pLen]
    ].sort((a, b) => 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2] - (0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2]));
    tileSwatches.push(quad);
  }

  for (let y = 0; y < h; y++) {
    const ty = Math.min(grid - 1, (y / tileH) | 0);
    const localY = y - ty * tileH;
    for (let x = 0; x < w; x++) {
      const tx = Math.min(grid - 1, (x / tileW) | 0);
      const localX = x - tx * tileW;
      const idx = (y * w + x) * 4;
      if (gap > 0 && (localX < gap || localY < gap || localX > tileW - gap || localY > tileH - gap)) {
        data[idx] = 248;
        data[idx + 1] = 248;
        data[idx + 2] = 248;
        continue;
      }
      const sx = Math.min(w - 1, ((localX / tileW) * w) | 0);
      const sy = Math.min(h - 1, ((localY / tileH) * h) | 0);
      const sIdx = (sy * w + sx) * 4;
      const lum = clamp01((luma01(src[sIdx], src[sIdx + 1], src[sIdx + 2]) - 0.5) * ctr + 0.5);
      const lvl = Math.min(levels - 1, (lum * levels) | 0);
      const col = tileSwatches[ty * grid + tx][Math.round((lvl / (levels - 1)) * 3)];
      data[idx] = col[0];
      data[idx + 1] = col[1];
      data[idx + 2] = col[2];
    }
  }
}

export const warholEffect: EffectDescriptor<WarholParams> = {
  id: 'warhol',
  name: 'Warhol Pop Quad',
  category: 'color',
  description: 'GlyphForge multi-panel screenprint tile grid with per-tile high-contrast pop palettes.',
  defaultParams: { palette: 'pop', grid: 2, levels: 4, contrast: 40, gap: 6 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'palette',
      label: 'Pop Palette',
      type: 'select',
      defaultValue: 'pop',
      options: [
        { value: 'pop', label: 'Warhol Pop' },
        { value: 'neon', label: 'Neon' },
        { value: 'acid', label: 'Acid' },
        { value: 'warm', label: 'Warm Retro' }
      ]
    },
    { id: 'grid', label: 'Grid Size', type: 'range', min: 2, max: 6, step: 1, defaultValue: 2 },
    { id: 'levels', label: 'Tone Levels', type: 'range', min: 2, max: 5, step: 1, defaultValue: 4 },
    { id: 'contrast', label: 'Pop Contrast', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'gap', label: 'Border Gap', type: 'range', min: 0, max: 30, step: 1, defaultValue: 6, unit: '%' }
  ],
  apply: applyWarhol
};

// ============================================================================
// 8. Threshold PostFX (Verbatim 14oy7epej0wf_ `threshold`)
// ============================================================================
export interface ThresholdGfParams {
  cutoff: number;
  smoothness: number;
}

export function applyThresholdGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ThresholdGfParams
): void {
  const cutoff = (Number(params.cutoff ?? 50) / 100) * 255;
  const smooth = (Number(params.smoothness ?? 0) / 100) * 128;
  for (let i = 0; i < w * h * 4; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const v = smooth < 1
      ? (lum >= cutoff ? 255 : 0)
      : Math.round(smoothstep(cutoff - smooth, cutoff + smooth, lum) * 255);
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }
}

export const thresholdGfEffect: EffectDescriptor<ThresholdGfParams> = {
  id: 'threshold_gf',
  name: 'Threshold B&W Cutoff',
  category: 'color',
  description: 'GlyphForge high-contrast binary luminance gate with adjustable edge feathering.',
  defaultParams: { cutoff: 50, smoothness: 0 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cutoff', label: 'Cutoff Level', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'smoothness', label: 'Edge Smoothness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' }
  ],
  apply: applyThresholdGf
};
