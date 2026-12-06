// Verbatim GlyphForge Color & Light Effects:
// - Thermal Vision: 1w_w6bk2u9ijc.js (`renderThermal`)
// - Petrol Sheen: SPEC.md ShaderFX `oilpool`
// - Heat Tint: SPEC.md ShaderFX `anodized`
// - Edge Glow: 1w_w6bk2u9ijc.js (`renderEdgeGlow`)
// - Kaleidoscope: SPEC.md Shader #45 (`renderStarburst` / Kaleidoscope)
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  fract,
  gfBoxBlurFloat,
  gfFbm,
  gfFbm3,
  gfIridescent,
  gfMirrorUV,
  gfSampleBilinearUV,
  gfScreenCh,
  gfSobelEdgeUV,
  gfSoftlightCh,
  gfVNoise,
  luma255,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

// ============================================================================
// 1. Thermal Vision (Verbatim renderThermal from 1w_w6bk2u9ijc.js)
// ============================================================================
export type ThermalPalette = 'rainbow' | 'ironbow' | 'whitehot' | 'blackhot' | 'lava' | 'arctic';

export interface ThermalVisionParams {
  palette: ThermalPalette;
  sensitivity: number;
  bleed: number;
  noise: number;
  scale: number;
  solarize: number;
}

const THERMAL_STOPS: Record<ThermalPalette, [number, string][]> = {
  rainbow: [[0, '#001a55'], [0.18, '#0b3fd4'], [0.35, '#00a3d9'], [0.5, '#1fb84d'], [0.65, '#b6e02a'], [0.78, '#ffd21a'], [0.9, '#ff5a1a'], [1, '#ffffff']],
  ironbow: [[0, '#000000'], [0.13, '#10023a'], [0.28, '#4a0a6b'], [0.42, '#8f1a5a'], [0.55, '#d21e3c'], [0.68, '#f5511e'], [0.8, '#ff9500'], [0.9, '#ffe23d'], [1, '#ffffff']],
  whitehot: [[0, '#000000'], [1, '#ffffff']],
  blackhot: [[0, '#ffffff'], [1, '#000000']],
  lava: [[0, '#000000'], [0.3, '#4a0000'], [0.55, '#c21807'], [0.75, '#ff6f00'], [0.9, '#ffd000'], [1, '#fffde0']],
  arctic: [[0, '#00111f'], [0.3, '#062f5c'], [0.55, '#0a6fb5'], [0.75, '#4fc3f7'], [0.9, '#b3e5fc'], [1, '#ffffff']]
};

const thermalLutCache = new Map<string, Uint8Array>();

function getThermalLut(name: ThermalPalette): Uint8Array {
  const cached = thermalLutCache.get(name);
  if (cached) return cached;
  const stops = THERMAL_STOPS[name] || THERMAL_STOPS.rainbow;
  const lut = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let sIdx = 0;
    while (sIdx < stops.length - 2 && t > stops[sIdx + 1][0]) sIdx++;
    const [p0, c0] = stops[sIdx];
    const [p1, c1] = stops[Math.min(stops.length - 1, sIdx + 1)];
    const f = p1 > p0 ? (t - p0) / (p1 - p0) : 0;
    const [r0, g0, b0] = parseHexRgb(c0);
    const [r1, g1, b1] = parseHexRgb(c1);
    lut[i * 3] = clampByte(r0 + (r1 - r0) * f);
    lut[i * 3 + 1] = clampByte(g0 + (g1 - g0) * f);
    lut[i * 3 + 2] = clampByte(b0 + (b1 - b0) * f);
  }
  thermalLutCache.set(name, lut);
  return lut;
}

export function applyThermalVision(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ThermalVisionParams
): void {
  const lut = getThermalLut(params.palette || 'rainbow');
  const sensitivity = Number(params.sensitivity ?? 50);
  const expPow = Math.exp((0.5 - sensitivity / 100) * 1.4);
  const bleedRad = Math.round((Number(params.bleed ?? 35) / 100) * w * 0.02);
  const noiseAmt = (Number(params.noise ?? 20) / 100) * 0.18;
  const cell = Math.max(1, Math.round(1 + 30 * Math.pow(Number(params.scale ?? 0) / 100, 1.8) * (w / 900)));
  const solarize = clamp01(Number(params.solarize ?? 0) / 100);

  const total = w * h;
  const lumField = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    lumField[i] = luma255(data[p], data[p + 1], data[p + 2]) / 255;
  }
  if (bleedRad >= 1) {
    gfBoxBlurFloat(lumField, w, h, bleedRad);
  }

  let grid: Float32Array | null = null;
  let gw = 0;
  if (cell > 1) {
    gw = Math.ceil(w / cell);
    const gh = Math.ceil(h / cell);
    const gLen = gw * gh;
    grid = new Float32Array(gLen);
    const counts = new Float32Array(gLen);
    for (let y = 0; y < h; y++) {
      const gy = (y / cell) | 0;
      for (let x = 0; x < w; x++) {
        const gi = gy * gw + ((x / cell) | 0);
        grid[gi] += lumField[y * w + x];
        counts[gi]++;
      }
    }
    for (let i = 0; i < gLen; i++) if (counts[i]) grid[i] /= counts[i];
  }

  for (let y = 0; y < h; y++) {
    const gy = cell > 1 ? (y / cell) | 0 : 0;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const raw = grid ? grid[gy * gw + ((x / cell) | 0)] : lumField[row + x];
      let o = Math.pow(clamp01(raw), expPow);
      if (noiseAmt > 0) {
        const rnd = fract(43758.5453 * Math.sin(12.9898 * x + 78.233 * y));
        o += (rnd - 0.5) * noiseAmt;
      }
      if (solarize > 0) {
        const inv = o > 0.5 ? 1 - o : o;
        o += (inv - o) * solarize;
      }
      const lIdx = (o < 0 ? 0 : o > 1 ? 255 : (255 * o) | 0) * 3;
      const idx = (row + x) * 4;
      data[idx] = lut[lIdx];
      data[idx + 1] = lut[lIdx + 1];
      data[idx + 2] = lut[lIdx + 2];
    }
  }
}

export const thermalVisionEffect: EffectDescriptor<ThermalVisionParams> = {
  id: 'thermal_vision',
  name: 'Thermal Vision',
  category: 'color',
  description: 'Microbolometer thermal camera shader with 6 palettes, heat bleed, sensitivity curve, sensor pixelation, and grain',
  defaultParams: { palette: 'rainbow', sensitivity: 50, bleed: 35, noise: 20, scale: 0, solarize: 0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'palette',
      label: 'Thermal Palette',
      type: 'select',
      defaultValue: 'rainbow',
      options: [
        { value: 'rainbow', label: 'FLIR Rainbow' },
        { value: 'ironbow', label: 'Ironbow' },
        { value: 'lava', label: 'Lava' },
        { value: 'arctic', label: 'Arctic' },
        { value: 'whitehot', label: 'White Hot' },
        { value: 'blackhot', label: 'Black Hot' }
      ]
    },
    { id: 'sensitivity', label: 'Sensitivity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50 },
    { id: 'bleed', label: 'Heat Bleed', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35 },
    { id: 'noise', label: 'Sensor Noise', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20 },
    { id: 'scale', label: 'Sensor Cell', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0 },
    { id: 'solarize', label: 'Solarize', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0 }
  ],
  apply: (data, width, height, params) => applyThermalVision(data, width, height, params)
};

// ============================================================================
// 2. Petrol Sheen (Verbatim SPEC.md ShaderFX `oilpool`)
// ============================================================================
export interface PetrolSheenParams {
  scale: number;
  bands: number;
  strength: number;
  islands: number;
}

export function applyPetrolSheen(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: PetrolSheenParams
): void {
  const src = new Uint8ClampedArray(data);
  const scale = Math.max(0.3, Math.min(3.0, Number(params.scale ?? 1.0)));
  const bands = clamp01(Number(params.bands ?? 0.6));
  const strength = clamp01(Number(params.strength ?? 0.6));
  const islands = clamp01(Number(params.islands ?? 0.0));
  const aspect = w / Math.max(1, h);
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);
  const ik = scale * 3.2;
  const e1 = ik / Math.max(1, h);
  const th = mix(0.22, 0.56, islands);

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * invH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * invW;
      const idx = (row + x) * 4;
      const cR = src[idx] / 255;
      const cG = src[idx + 1] / 255;
      const cB = src[idx + 2] / 255;
      const l = 0.299 * cR + 0.587 * cG + 0.114 * cB;

      const sqU = u * aspect;
      const thick = gfFbm(sqU * scale * 2.0, v * scale * 2.0) * 1.5 + l * 0.8;
      const [fR, fG, fB] = gfIridescent(thick * bands * 2.0);
      const ed = gfSobelEdgeUV(src, w, h, u, v, 2.0);
      const flat = 1.0 - smoothstep(0.05, 0.4, ed);
      const m = strength * (0.35 + 0.65 * flat) * (0.4 + 0.6 * l);

      let colR = mix(cR, gfSoftlightCh(cR, fR), m);
      let colG = mix(cG, gfSoftlightCh(cG, fG), m);
      let colB = mix(cB, gfSoftlightCh(cB, fB), m);

      colR = mix(colR, gfScreenCh(colR, fR * 0.35), m * 0.6);
      colG = mix(colG, gfScreenCh(colG, fG * 0.35), m * 0.6);
      colB = mix(colB, gfScreenCh(colB, fB * 0.35), m * 0.6);

      if (islands > 0) {
        const ipx = sqU * ik + 7.3;
        const ipy = v * ik + 2.9;
        const f0 = gfFbm3(ipx, ipy);
        const gx = gfFbm3(ipx + e1, ipy) - f0;
        const gy = gfFbm3(ipx, ipy + e1) - f0;
        const gl = Math.hypot(gx, gy) + 1e-5;
        const dpx = (f0 - th) / gl;
        const inside = smoothstep(-0.8, 0.8, dpx);

        const waterR = cR * 0.36 + 0.012;
        const waterG = cG * 0.40 + 0.016;
        const waterB = cB * 0.45 + 0.022;
        const rim = Math.exp(-((dpx - 1.2) * (dpx - 1.2)) / 1.6);
        const sheen = Math.exp(-Math.max(dpx, 0) / 9.0) * inside;
        const lipR = mix(1.0, fR, 0.3);
        const lipG = mix(0.99, fG, 0.3);
        const lipB = mix(0.96, fB, 0.3);

        colR = mix(waterR, colR, inside);
        colG = mix(waterG, colG, inside);
        colB = mix(waterB, colB, inside);

        colR = mix(colR, gfScreenCh(colR, fR * 0.6), sheen * 0.5);
        colG = mix(colG, gfScreenCh(colG, fG * 0.6), sheen * 0.5);
        colB = mix(colB, gfScreenCh(colB, fB * 0.6), sheen * 0.5);

        const trough = 1.0 - Math.exp(-((dpx + 2.0) * (dpx + 2.0)) / 3.0) * 0.35;
        colR *= trough;
        colG *= trough;
        colB *= trough;

        colR = mix(colR, lipR, rim * 0.8);
        colG = mix(colG, lipG, rim * 0.8);
        colB = mix(colB, lipB, rim * 0.8);
      }

      data[idx] = clampByte(colR * 255);
      data[idx + 1] = clampByte(colG * 255);
      data[idx + 2] = clampByte(colB * 255);
    }
  }
}

export const petrolSheenEffect: EffectDescriptor<PetrolSheenParams> = {
  id: 'petrol_sheen',
  name: 'Petrol Sheen',
  category: 'color',
  description: 'FBM thin-film petrol oil slick interference with softlight/screen blending and optional meniscus puddle islands',
  defaultParams: { scale: 1.0, bands: 0.6, strength: 0.6, islands: 0.0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'scale', label: 'Scale', type: 'range', min: 0.3, max: 3.0, step: 0.05, defaultValue: 1.0 },
    { id: 'bands', label: 'Bands', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.6 },
    { id: 'strength', label: 'Strength', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.6 },
    { id: 'islands', label: 'Puddle Islands', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.0 }
  ],
  apply: (data, width, height, params) => applyPetrolSheen(data, width, height, params)
};

// ============================================================================
// 3. Heat Tint / Anodized Titanium (Verbatim SPEC.md ShaderFX `anodized`)
// ============================================================================
export interface HeatTintParams {
  shift: number;
  brush: number;
  metal: number;
  torch: number;
}

const ANODIZED_STOPS: [number, number, number][] = [
  [0.55, 0.42, 0.25],
  [0.38, 0.22, 0.55],
  [0.15, 0.35, 0.85],
  [0.45, 0.80, 0.95],
  [0.95, 0.85, 0.45]
];

function evalAnodizedRamp(t: number): [number, number, number] {
  const s = fract(t) * 4.0;
  const idx = s < 1 ? 0 : s < 2 ? 1 : s < 3 ? 2 : 3;
  const f = s - idx;
  const a = ANODIZED_STOPS[idx];
  const b = ANODIZED_STOPS[idx + 1];
  return [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)];
}

export function applyHeatTint(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: HeatTintParams
): void {
  const shift = clamp01(Number(params.shift ?? 0.18));
  const brushAmt = clamp01(Number(params.brush ?? 0.5));
  const metal = clamp01(Number(params.metal ?? 0.6));
  const torch = clamp01(Number(params.torch ?? 0.0));
  const aspect = w / Math.max(1, h);
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * invH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * invW;
      const idx = (row + x) * 4;
      const l = luma255(data[idx], data[idx + 1], data[idx + 2]) / 255;
      const brush = gfVNoise(x * 0.02, y * 1.2) * 0.12 * brushAmt;
      const t = l * 0.55 + shift + brush;

      let [cR, cG, cB] = evalAnodizedRamp(t);
      const toneM = 0.55 + 0.75 * l;
      const spec = Math.pow(l, 6.0) * 0.4 * metal;
      const brushMult = mix(1.0, 0.9 + brush * 2.0, metal);

      cR = (cR * toneM + spec) * brushMult;
      cG = (cG * toneM + spec) * brushMult;
      cB = (cB * toneM + spec) * brushMult;

      if (torch > 0) {
        const tqx = (u - 0.7) * aspect;
        const tqy = v - 0.34;
        const tr = Math.hypot(tqx, tqy) * (1.0 + (gfFbm3(u * aspect * 2.6 + 4.1, v * 2.6 + 4.1) - 0.5) * 0.22);
        const heat = 1.0 - smoothstep(0.0, 0.62, tr);
        const hk = heat * torch;
        const tt = t + hk * (1.7 - l * 0.25);
        const s2 = fract(tt) * 4.0;
        let [r2, g2, b2] = evalAnodizedRamp(tt);
        const wrap = smoothstep(3.6, 4.0, s2) * smoothstep(0.0, 0.3, hk);
        r2 = mix(r2, ANODIZED_STOPS[0][0], wrap);
        g2 = mix(g2, ANODIZED_STOPS[0][1], wrap);
        b2 = mix(b2, ANODIZED_STOPS[0][2], wrap);
        cR = (r2 * toneM + spec) * brushMult;
        cG = (g2 * toneM + spec) * brushMult;
        cB = (b2 * toneM + spec) * brushMult;
      }

      data[idx] = clampByte(cR * 255);
      data[idx + 1] = clampByte(cG * 255);
      data[idx + 2] = clampByte(cB * 255);
    }
  }
}

export const heatTintEffect: EffectDescriptor<HeatTintParams> = {
  id: 'heat_tint',
  name: 'Heat Tint',
  category: 'color',
  description: 'Anodized titanium oxide interference sequence over brushed metal with optional blowtorch heat rings',
  defaultParams: { shift: 0.18, brush: 0.5, metal: 0.6, torch: 0.0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'shift', label: 'Oxide Shift', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.18 },
    { id: 'brush', label: 'Brushing', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.5 },
    { id: 'metal', label: 'Metal Sheen', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.6 },
    { id: 'torch', label: 'Torch Rings', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.0 }
  ],
  apply: (data, width, height, params) => applyHeatTint(data, width, height, params)
};

// ============================================================================
// 4. Edge Glow (Verbatim renderEdgeGlow from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface EdgeGlowParams {
  threshold: number;
  intensity: number;
  bgDim: number;
  falloff: number;
  width: number;
}

export function applyEdgeGlow(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: EdgeGlowParams
): void {
  const src = new Uint8ClampedArray(data);
  const f = (Number(params.threshold ?? 30) / 100) * 90;
  const intensity = Number(params.intensity ?? 120) / 100;
  const bgMult = 1 - Number(params.bgDim ?? 80) / 100;
  const falloff = Number(params.falloff ?? 100) / 100;
  const dilate = Math.max(0, Math.min(6, Math.round(params.width ?? 0)));
  const total = w * h;
  const edgeBuf = new Float32Array(total);

  for (let y = 0; y < h; y++) {
    const ny = Math.min(h - 1, y + 1) * w;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const r = row + x;
      const o = r * 4;
      const l0 = luma255(src[o], src[o + 1], src[o + 2]);
      const hIdx = (row + Math.min(w - 1, x + 1)) * 4;
      const vIdx = (ny + x) * 4;
      const u =
        Math.abs(l0 - luma255(src[hIdx], src[hIdx + 1], src[hIdx + 2])) +
        Math.abs(l0 - luma255(src[vIdx], src[vIdx + 1], src[vIdx + 2])) -
        f;
      edgeBuf[r] = u > 0 ? u : 0;
    }
  }

  if (dilate > 0) {
    const dilated = new Float32Array(total);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - dilate);
      const y1 = Math.min(h - 1, y + dilate);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - dilate);
        const x1 = Math.min(w - 1, x + dilate);
        let maxE = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const yyRow = yy * w;
          for (let xx = x0; xx <= x1; xx++) {
            const v = edgeBuf[yyRow + xx];
            if (v > maxE) maxE = v;
          }
        }
        dilated[y * w + x] = maxE;
      }
    }
    edgeBuf.set(dilated);
  }

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const l = Math.min(1, Math.pow(edgeBuf[i] / 90, falloff) * intensity);
    data[o] = clampByte(src[o] * bgMult + 255 * l);
    data[o + 1] = clampByte(src[o + 1] * bgMult + 255 * l);
    data[o + 2] = clampByte(src[o + 2] * bgMult + 255 * l);
  }
}

export const edgeGlowEffect: EffectDescriptor<EdgeGlowParams> = {
  id: 'edge_glow',
  name: 'Edge Glow',
  category: 'color',
  description: 'Luminous neon edge extraction with threshold gating, max-dilation width, falloff curve, and background dimming',
  defaultParams: { threshold: 30, intensity: 120, bgDim: 80, falloff: 100, width: 0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'threshold', label: 'Edge Threshold', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30 },
    { id: 'intensity', label: 'Glow Intensity', type: 'range', min: 0, max: 300, step: 5, defaultValue: 120, unit: '%' },
    { id: 'bgDim', label: 'Background Dim', type: 'range', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' },
    { id: 'falloff', label: 'Falloff Curve', type: 'range', min: 20, max: 200, step: 5, defaultValue: 100 },
    { id: 'width', label: 'Edge Width', type: 'range', min: 0, max: 6, step: 1, defaultValue: 0, unit: 'px' }
  ],
  apply: (data, width, height, params) => applyEdgeGlow(data, width, height, params)
};

// ============================================================================
// 5. Kaleidoscope / Starburst (Verbatim SPEC.md Shader #45)
// ============================================================================
export interface KaleidoscopeMirrorParams {
  segments: number;
  zoom: number;
  twist: number;
  rotation: number;
  chroma: number;
  vignette: number;
}

export function applyKaleidoscopeMirror(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: KaleidoscopeMirrorParams
): void {
  const src = new Uint8ClampedArray(data);
  const N = Math.max(2, Math.floor(Number(params.segments ?? 8) + 0.5));
  const uLength = Math.max(0.25, Math.min(3.5, Number(params.zoom ?? 1.0)));
  const uStreaks = Number(params.twist ?? 0.0);
  const uSpin = (Number(params.rotation ?? 0) * PI) / 180;
  const uChroma = clamp01(Number(params.chroma ?? 0.35));
  const uVignette = clamp01(Number(params.vignette ?? 0.25));

  const aspX = w / Math.max(1, h);
  const seg = TAU / N;
  const halfSeg = seg * 0.5;
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);
  const baseThickness = mix(1.3, 0.4, uVignette);
  const chroma = uChroma * 0.22;
  const tmpRgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * invH;
    const dy = v - 0.5;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * invW;
      const dx = (u - 0.5) * aspX;
      const r = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx) + uSpin + uStreaks * r;

      let aw = ((ang % seg) + seg) % seg;
      aw = Math.abs(aw - halfSeg);

      const zr = r * uLength;
      const bx = 0.5 + (Math.cos(aw) * zr) / aspX;
      const by = 0.5 + Math.sin(aw) * zr;

      let colR: number, colG: number, colB: number;
      if (chroma > 0.0005) {
        const a1 = aw + chroma;
        const a2 = aw - chroma;
        const bRx = 0.5 + (Math.cos(a1) * zr) / aspX;
        const bRy = 0.5 + Math.sin(a1) * zr;
        const bBx = 0.5 + (Math.cos(a2) * zr) / aspX;
        const bBy = 0.5 + Math.sin(a2) * zr;

        gfSampleBilinearUV(src, w, h, gfMirrorUV(bRx), gfMirrorUV(bRy), tmpRgb);
        colR = tmpRgb[0];
        gfSampleBilinearUV(src, w, h, gfMirrorUV(bx), gfMirrorUV(by), tmpRgb);
        colG = tmpRgb[1];
        gfSampleBilinearUV(src, w, h, gfMirrorUV(bBx), gfMirrorUV(bBy), tmpRgb);
        colB = tmpRgb[2];
      } else {
        gfSampleBilinearUV(src, w, h, gfMirrorUV(bx), gfMirrorUV(by), tmpRgb);
        colR = tmpRgb[0];
        colG = tmpRgb[1];
        colB = tmpRgb[2];
      }

      const seamDist = aw / halfSeg;
      const thickness = mix(baseThickness, 0.08, smoothstep(0.0, 1.0, r));
      const gap = smoothstep(thickness - 0.15, thickness + 0.05, seamDist);
      const mask = clamp01(1.0 - gap) * (1.0 - uVignette * 0.6 * smoothstep(0.55, 1.3, r));

      const idx = (row + x) * 4;
      data[idx] = clampByte(colR * mask);
      data[idx + 1] = clampByte(colG * mask);
      data[idx + 2] = clampByte(colB * mask);
    }
  }
}

export const kaleidoscopeMirrorEffect: EffectDescriptor<KaleidoscopeMirrorParams> = {
  id: 'kaleidoscope_mirror',
  name: 'Kaleidoscope',
  category: 'color',
  description: 'Aspect-corrected mandala kaleidoscope shader with spoke twist, prismatic seam fringe, petal negative space, and vignette',
  defaultParams: { segments: 8, zoom: 1.0, twist: 0.0, rotation: 0, chroma: 0.35, vignette: 0.25 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'segments', label: 'Mirrors', type: 'range', min: 2, max: 16, step: 1, defaultValue: 8 },
    { id: 'zoom', label: 'Zoom', type: 'range', min: 0.3, max: 3.0, step: 0.05, defaultValue: 1.0 },
    { id: 'twist', label: 'Swirl Twist', type: 'range', min: -3.0, max: 3.0, step: 0.1, defaultValue: 0.0 },
    { id: 'rotation', label: 'Rotation', type: 'range', min: 0, max: 360, step: 1, defaultValue: 0, unit: '°' },
    { id: 'chroma', label: 'Prismatic Seams', type: 'range', min: 0, max: 1, step: 0.05, defaultValue: 0.35 },
    { id: 'vignette', label: 'Petal & Vignette', type: 'range', min: 0, max: 1, step: 0.05, defaultValue: 0.25 }
  ],
  apply: (data, width, height, params) => applyKaleidoscopeMirror(data, width, height, params)
};
