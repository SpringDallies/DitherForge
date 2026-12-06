// Verbatim GlyphForge Print & Paper Effects
// - Honeycomb Screen: SPEC.md ShaderFX `hexhalftone`
// - Crumpled Print: SPEC.md ShaderFX `paperstock`
// - Cyanotype Print: SPEC.md ShaderFX `cyanotype`
// - Emboss Relief: 1w_w6bk2u9ijc.js (`renderEmboss`)
import type { EffectDescriptor } from '../types';
import {
  TAU,
  clamp01,
  clampByte,
  fract,
  gfDiscBlurUV,
  gfFbm,
  gfHash12,
  gfPaperTooth,
  gfSampleBilinearUV,
  gfVNoise,
  luma255,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

// ============================================================================
// 1. Honeycomb Screen (Verbatim SPEC.md ShaderFX `hexhalftone`)
// ============================================================================
export interface HexHalftoneParams {
  dotSize: number;
  angle: number;
  colorMix: number;
  paperTone: number;
  dotShape: number;
}

export function applyHexHalftone(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: HexHalftoneParams
): void {
  const src = new Uint8ClampedArray(data);
  const cell = Math.max(3, Math.min(40, Number(params.dotSize ?? 13)));
  const aRad = (Number(params.angle ?? 0) * Math.PI) / 180;
  const colorMix = clamp01(Number(params.colorMix ?? 0));
  const paperTone = clamp01(Number(params.paperTone ?? 0.45));
  const shape = clamp01(Number(params.dotShape ?? 0));

  const cosA = Math.cos(aRad);
  const sinA = Math.sin(aRad);
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const rxLat = 1.0;
  const ryLat = 1.7320508;
  const hx = rxLat * 0.5;
  const hy = ryLat * 0.5;
  const aa = 1.2 / cell;
  const seam = Math.max(0.75, cell * 0.045) / cell;

  const p0R = mix(0.9, 0.62, paperTone);
  const p0G = mix(0.87, 0.57, paperTone);
  const p0B = mix(0.8, 0.49, paperTone);
  const sampledRgb: [number, number, number] = [0, 0, 0];

  const glMod = (val: number, period: number): number => val - period * Math.floor(val / period);

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * invH;
    const pcY = y + 0.5 - halfH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * invW;
      const pcX = (x + 0.5 - halfW) / cell;
      const pyCell = pcY / cell;

      const px = cosA * pcX - sinA * pyCell;
      const py = sinA * pcX + cosA * pyCell;

      const gaX = glMod(px, rxLat) - hx;
      const gaY = glMod(py, ryLat) - hy;
      const gbX = glMod(px - hx, rxLat) - hx;
      const gbY = glMod(py - hy, ryLat) - hy;

      const useA = gaX * gaX + gaY * gaY < gbX * gbX + gbY * gbY;
      const gx = useA ? gaX : gbX;
      const gy = useA ? gaY : gbY;

      const cenX = px - gx;
      const cenY = py - gy;
      const rotCenX = cosA * cenX + sinA * cenY;
      const rotCenY = -sinA * cenX + cosA * cenY;

      const cuvX = (rotCenX * cell + halfW) * invW;
      const cuvY = (rotCenY * cell + halfH) * invH;
      gfSampleBilinearUV(src, w, h, cuvX, cuvY, sampledRgb);

      const cR = sampledRgb[0] / 255;
      const cG = sampledRgb[1] / 255;
      const cB = sampledRgb[2] / 255;
      const lumC = 0.299 * cR + 0.587 * cG + 0.114 * cB;
      let ink = 1.0 - lumC;
      ink = clamp01((ink - 0.5) * 1.4 + 0.5);

      const rad = Math.sqrt(ink) * 0.62;
      const gLen = Math.hypot(gx, gy);
      let dotm = 1.0 - smoothstep(rad - aa, rad + aa, gLen);

      if (shape > 0) {
        const ax = Math.abs(gx);
        const ay = Math.abs(gy);
        const hexd = Math.max(ax, ax * 0.5 + ay * 0.8660254);
        const apo = Math.min(rad * 0.9523, 0.5 - seam);
        const sd = mix(gLen - rad, hexd - apo, shape);
        dotm = 1.0 - smoothstep(-aa, aa, sd);
      }

      const tooth = (gfPaperTooth(u * w, v * h) - 0.5) * 0.06;
      const paperR = p0R + tooth;
      const paperG = p0G + tooth;
      const paperB = p0B + tooth;

      const inkR = mix(0.12, cR * 0.85, colorMix);
      const inkG = mix(0.11, cG * 0.85, colorMix);
      const inkB = mix(0.1, cB * 0.85, colorMix);

      const idx = (row + x) * 4;
      data[idx] = clampByte(mix(paperR, inkR, dotm) * 255);
      data[idx + 1] = clampByte(mix(paperG, inkG, dotm) * 255);
      data[idx + 2] = clampByte(mix(paperB, inkB, dotm) * 255);
    }
  }
}

export const hexHalftoneEffect: EffectDescriptor<HexHalftoneParams> = {
  id: 'hex_halftone',
  name: 'Honeycomb Screen',
  category: 'print',
  description: 'Hexagonal halftone print screen with ink gain curve, fibrous paper tooth, and circle-to-honeycomb dot morphing',
  defaultParams: { dotSize: 13, angle: 0, colorMix: 0.0, paperTone: 0.45, dotShape: 0.0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'dotSize', label: 'Dot Size', type: 'range', min: 3, max: 40, step: 0.5, defaultValue: 13, unit: 'px' },
    { id: 'angle', label: 'Screen Angle', type: 'range', min: 0, max: 60, step: 1, defaultValue: 0, unit: '°' },
    { id: 'colorMix', label: 'Photo Colour Ink', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.0 },
    { id: 'paperTone', label: 'Paper Tone', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.45 },
    { id: 'dotShape', label: 'Dot Shape', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.0 }
  ],
  apply: (data, width, height, params) => applyHexHalftone(data, width, height, params)
};

// ============================================================================
// 2. Crumpled Print (Verbatim SPEC.md ShaderFX `paperstock`)
// ============================================================================
export interface CrumpledPaperParams {
  intensity: number;
  crumple: number;
  creaseScale: number;
  flatness: number;
  fiber: number;
  tear: number;
}

function psTear(t: number, k: number, seed: number): number {
  return (
    k * (12.0 + 48.0 * gfFbm(t / 150.0, seed * 7.1)) +
    k * 9.0 * (gfVNoise(t / 11.0, seed * 3.3) - 0.5) +
    k * 2.5 * (gfVNoise(t / 2.5, seed * 5.7) - 0.5)
  );
}

function psTorn(x: number, y: number, w: number, h: number, k: number): [number, number, number, number] {
  const dL = x - psTear(y, k, 1.0);
  const dR = w - x - psTear(y, k, 2.0);
  const dT = y - psTear(x, k, 3.0);
  const dB = h - y - psTear(x, k, 4.0);
  const d = Math.min(Math.min(dL, dR), Math.min(dT, dB));
  const taa = 0.7;
  const lipW = (1.5 + 7.0 * gfVNoise(x / 23.0 + 8.0, y / 23.0 + 8.0)) * smoothstep(0.0, 0.3, k);
  const inner = d - lipW + (gfVNoise(x * 0.7, y * 0.7) - 0.5) * 2.0;
  const sheet = smoothstep(-taa, taa, d);
  const fuzz = smoothstep(0.62, 0.78, gfVNoise(x * 0.9 + 3.0, y * 0.9 + 3.0)) * smoothstep(-4.0, 0.0, d);
  const coreN = (gfVNoise(x * 1.3, y * 1.3) - 0.5) * 0.06;
  const coreR = 0.95 - coreN;
  const coreG = 0.94 - coreN;
  const coreB = 0.9 - coreN;
  const gMul = (0.9 + 0.2 * gfVNoise(x * 0.4, y * 0.4)) * mix(0.45, 1.0, smoothstep(0.0, 22.0, -d));
  const groundR = 0.05 * gMul;
  const groundG = 0.048 * gMul;
  const groundB = 0.045 * gMul;
  const a1 = 1.0 - smoothstep(-taa, taa, inner);
  const a2 = 1.0 - Math.max(sheet, fuzz * 0.85);
  const cov = 1.0 - (1.0 - a1) * (1.0 - a2);
  const denom = Math.max(cov, 1e-4);
  return [
    (coreR * a1 * (1.0 - a2) + groundR * a2) / denom,
    (coreG * a1 * (1.0 - a2) + groundG * a2) / denom,
    (coreB * a1 * (1.0 - a2) + groundB * a2) / denom,
    cov
  ];
}

export function applyCrumpledPaper(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: CrumpledPaperParams
): void {
  const intensity = clamp01(Number(params.intensity ?? 0.8));
  const crumple = Math.max(0, Math.min(2, Number(params.crumple ?? 0.95)));
  const scale = Math.max(1, Math.min(10, Number(params.creaseScale ?? 5)));
  const flatness = Math.max(1, Math.min(60, Number(params.flatness ?? 7)));
  const fiber = clamp01(Number(params.fiber ?? 0.44));
  const tear = clamp01(Number(params.tear ?? 0));
  if (intensity <= 0.001 && tear <= 0.001) return;

  const src = new Uint8ClampedArray(data);
  const aspect = w / Math.max(1, h);
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);

  const la = 0.18 * TAU;
  const lRawZ = mix(0.2, 2.5, 0.52);
  const lLen = Math.hypot(Math.cos(la), Math.sin(la), lRawZ);
  const lx = Math.cos(la) / lLen;
  const ly = Math.sin(la) / lLen;
  const lz = lRawZ / lLen;

  const eps = 0.004 * scale * 10;
  const normScale = 60.0 / flatness;
  const dispScale = 0.0016;
  const fiberScale = 1.7;
  const fibBoost = (1.0 + 1.5 * Math.max(fiber - 0.44, 0.0)) * Math.sqrt(fiberScale / 1.7);
  const tmpRgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * invH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * invW;
      const px = u * aspect * scale;
      const py = v * scale;

      const h0 = gfFbm(px, py) + gfFbm(px * 2.7 + 5.0, py * 2.7 + 5.0) * 0.35;
      const hx = gfFbm(px + eps, py) + gfFbm((px + eps) * 2.7 + 5.0, py * 2.7 + 5.0) * 0.35;
      const hy = gfFbm(px, py + eps) + gfFbm(px * 2.7 + 5.0, (py + eps) * 2.7 + 5.0) * 0.35;

      const nx0 = (h0 - hx) * normScale;
      const ny0 = (h0 - hy) * normScale;
      const nLen = Math.hypot(nx0, ny0, 1.0);
      const nx = nx0 / nLen;
      const ny = ny0 / nLen;
      const nz = 1.0 / nLen;

      const shade = (nx * lx + ny * ly + nz * lz) / lz;
      const su = u + nx * dispScale;
      const sv = v + ny * dispScale;

      gfSampleBilinearUV(src, w, h, su, sv, tmpRgb);
      let cR = (tmpRgb[0] / 255) * 0.86 + 0.015;
      let cG = (tmpRgb[1] / 255) * 0.86 + 0.015;
      let cB = (tmpRgb[2] / 255) * 0.86 + 0.015;

      const creaseMult = 1.0 + Math.max(-1.0, Math.min(1.0, shade - 1.0)) * 0.07 * crumple * intensity;
      cR *= creaseMult;
      cG *= creaseMult;
      cB *= creaseMult;

      const fib =
        gfVNoise((x * 0.6) / fiberScale, (y * 0.08) / fiberScale) *
        gfVNoise((x * 0.08) / fiberScale, (y * 0.6) / fiberScale);
      const fibTerm = (fib - 0.25) * 0.12 * fiber * intensity * fibBoost;
      const grainTerm = (gfHash12(x, y) - 0.5) * 0.42 * 0.26 * intensity;

      cR += fibTerm + grainTerm;
      cG += fibTerm + grainTerm;
      cB += fibTerm + grainTerm;

      if (tear > 0) {
        const [tR, tG, tB, tA] = psTorn(x, y, w, h, tear);
        cR = mix(cR, tR, tA);
        cG = mix(cG, tG, tA);
        cB = mix(cB, tB, tA);
      }

      const idx = (row + x) * 4;
      data[idx] = clampByte(cR * 255);
      data[idx + 1] = clampByte(cG * 255);
      data[idx + 2] = clampByte(cB * 255);
    }
  }
}

export const crumpledPaperEffect: EffectDescriptor<CrumpledPaperParams> = {
  id: 'crumpled_paper',
  name: 'Crumpled Print',
  category: 'print',
  description: 'FBM crease heightfield with raking directional light, ink sink, pulp fibres, grain, and torn paper borders',
  defaultParams: { intensity: 0.8, crumple: 0.95, creaseScale: 5, flatness: 7, fiber: 0.44, tear: 0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'intensity', label: 'Paper Strength', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.8 },
    { id: 'crumple', label: 'Crush', type: 'range', min: 0, max: 2, step: 0.02, defaultValue: 0.95 },
    { id: 'creaseScale', label: 'Crease Size', type: 'range', min: 1, max: 10, step: 0.1, defaultValue: 5 },
    { id: 'flatness', label: 'Smoothing', type: 'range', min: 1, max: 60, step: 0.5, defaultValue: 7 },
    { id: 'fiber', label: 'Pulp Fibres', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.44 },
    { id: 'tear', label: 'Torn Edge', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0 }
  ],
  apply: (data, width, height, params) => applyCrumpledPaper(data, width, height, params)
};

// ============================================================================
// 3. Cyanotype Print (Verbatim SPEC.md ShaderFX `cyanotype`)
// ============================================================================
export interface CyanotypePrintParams {
  exposure: number;
  blue: number;
  age: number;
  paper: number;
  bleed: number;
  brush: number;
  rinse: number;
}

export function applyCyanotypePrint(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: CyanotypePrintParams
): void {
  const src = new Uint8ClampedArray(data);
  const exposure = Math.max(0.2, Math.min(2.0, Number(params.exposure ?? 1.0)));
  const blue = clamp01(Number(params.blue ?? 0.65));
  const age = clamp01(Number(params.age ?? 0.5));
  const paperAmt = clamp01(Number(params.paper ?? 0.3));
  const bleed = clamp01(Number(params.bleed ?? 0.25));
  const brush = clamp01(Number(params.brush ?? 0.0));
  const rinse = clamp01(Number(params.rinse ?? 0.0));

  const prScale = mix(1.55, 0.75, blue) / 1.03;
  const prOff = 1.0 - blue;
  let prR = 0.0 * prScale + 0.06 * prOff;
  let prG = 0.105 * prScale + 0.07 * prOff;
  let prB = 0.303 * prScale + 0.06 * prOff;

  const paperR = mix(0.965, 0.925, age);
  const paperG = mix(0.955, 0.9, age);
  const paperB = mix(0.89, 0.77, age);
  const ageWarm = Math.max(age - 0.5, 0.0);
  prR = mix(prR, prR + 0.05, ageWarm);
  prG = mix(prG, prG + 0.05, ageWarm);
  prB = mix(prB, prB + 0.02, ageWarm);

  const aspect = w / Math.max(1, h);
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);
  const blurRgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * invH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) * invW;
      const idx = (row + x) * 4;
      let cR = src[idx] / 255;
      let cG = src[idx + 1] / 255;
      let cB = src[idx + 2] / 255;

      if (bleed > 0.001) {
        gfDiscBlurUV(src, w, h, u, v, 2.5, blurRgb);
        cR = mix(cR, blurRgb[0], bleed);
        cG = mix(cG, blurRgb[1], bleed);
        cB = mix(cB, blurRgb[2], bleed);
      }

      const l = Math.pow(Math.max(0, 0.299 * cR + 0.587 * cG + 0.114 * cB), exposure);
      let d = 1.0 - smoothstep(0.22, 0.64, l);

      if (rinse > 0) {
        const runs =
          gfVNoise(x / 70.0, y / 900.0) * 0.6 +
          gfVNoise(x / 23.0 + 5.0, y / 420.0) * 0.28 +
          gfVNoise(x / 7.0 + 9.0, y / 180.0) * 0.12;
        const start = gfVNoise(x / 90.0, 7.0) * 0.75 * h;
        const streak = smoothstep(0.52, 0.7, runs) * smoothstep(start, start + 160.0, y);
        const mid = smoothstep(0.0, 0.3, d) * (1.0 - 0.45 * smoothstep(0.55, 1.0, d));
        const tide = streak * (1.0 - streak) * 4.0;
        d *= 1.0 - rinse * (0.7 * streak - 0.12 * tide) * mid;
      }

      let colR = mix(paperR, prR, d);
      let colG = mix(paperG, prG, d);
      let colB = mix(paperB, prB, d);

      const tooth = gfPaperTooth(x, y) - 0.5;
      const toothGain = tooth * paperAmt * mix(0.05, 0.2, d);
      colR += toothGain;
      colG += toothGain;
      colB += toothGain;

      const coat = 0.9 + 0.2 * gfFbm(u * aspect * 3.0, v * 3.0);
      const coatBlend = paperAmt * d;
      colR = mix(colR, colR * coat, coatBlend);
      colG = mix(colG, colG * coat, coatBlend);
      colB = mix(colB, colB * coat, coatBlend);

      if (brush > 0) {
        const qx = Math.min(u, 1.0 - u);
        const qy = Math.min(v, 1.0 - v);
        const m = Math.min(qx * aspect, qy);
        const rag =
          gfFbm(u * aspect * 6.0, v * 30.0) * 0.06 +
          gfFbm(u * aspect * 40.0, v * 40.0) * 0.02;
        const inside = smoothstep(0.0, 0.01, m - brush * 0.12 + rag * brush);
        colR = mix(paperR + tooth * 0.04, colR, inside);
        colG = mix(paperG + tooth * 0.04, colG, inside);
        colB = mix(paperB + tooth * 0.04, colB, inside);
      }

      data[idx] = clampByte(colR * 255);
      data[idx + 1] = clampByte(colG * 255);
      data[idx + 2] = clampByte(colB * 255);
    }
  }
}

export const cyanotypePrintEffect: EffectDescriptor<CyanotypePrintParams> = {
  id: 'cyanotype_print',
  name: 'Cyanotype Print',
  category: 'print',
  description: 'Photochemical sun-print response with Prussian blue iron-salt curves, wicking bleed, rag tooth, brush coat, and rinse streaks',
  defaultParams: { exposure: 1.0, blue: 0.65, age: 0.5, paper: 0.3, bleed: 0.25, brush: 0.0, rinse: 0.0 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'exposure', label: 'Sun Time', type: 'range', min: 0.2, max: 2.0, step: 0.02, defaultValue: 1.0 },
    { id: 'blue', label: 'Prussian Depth', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.65 },
    { id: 'age', label: 'Yellowing', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.5 },
    { id: 'paper', label: 'Paper Tooth', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.3 },
    { id: 'bleed', label: 'Wick Bleed', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.25 },
    { id: 'brush', label: 'Ragged Coat', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.0 },
    { id: 'rinse', label: 'Rinse Streaks', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.0 }
  ],
  apply: (data, width, height, params) => applyCyanotypePrint(data, width, height, params)
};

// ============================================================================
// 4. Emboss Relief (Verbatim renderEmboss from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface EmbossReliefParams {
  depth: number;
  angle: number;
  shine: number;
  detail: number;
  colorMode: 'metal' | 'source';
  tint: string;
}

export function applyEmbossRelief(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: EmbossReliefParams
): void {
  const src = new Uint8ClampedArray(data);
  const depth = Number(params.depth ?? 60) / 100;
  const angleRad = (Number(params.angle ?? -45) * Math.PI) / 180;
  const shine = Number(params.shine ?? 45) / 100;
  const stepT = Math.max(1, Math.min(6, Math.round(params.detail ?? 1)));
  const isSource = params.colorMode === 'source';
  const [tr, tg, tb] = parseHexRgb(params.tint ?? '#c9cdd6', [201, 205, 214]);

  const bx = Math.cos(angleRad);
  const by = Math.sin(angleRad);
  const lDen = Math.hypot(bx, by, 0.6) || 1;
  const lx = bx / lDen;
  const ly = by / lDen;
  const lz = 0.6 / lDen;
  const k = 1 / (1 + 7 * depth);

  const total = w * h;
  const lums = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    lums[i] = luma255(src[p], src[p + 1], src[p + 2]) / 255;
  }

  for (let y = 0; y < h; y++) {
    const yPrev = y >= stepT ? y - stepT : 0;
    const yNext = y + stepT < h ? y + stepT : h - 1;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const f = row + x;
      const xPrev = x >= stepT ? x - stepT : 0;
      const xNext = x + stepT < w ? x + stepT : w - 1;
      const gx = (lums[row + xNext] - lums[row + xPrev]) / stepT;
      const gy = (lums[yNext * w + x] - lums[yPrev * w + x]) / stepT;
      const norm = Math.hypot(gx, gy, k) || 1;
      const ndotl = (gx / norm) * lx + (gy / norm) * ly + (k / norm) * lz;
      const shade = Math.max(0, Math.min(1, 0.5 + 0.9 * ndotl));
      const spec = ndotl > 0 ? Math.pow(ndotl, 14) * shine * 255 : 0;
      const idx = f * 4;
      if (isSource) {
        data[idx] = clampByte(src[idx] * shade * 1.5 + spec);
        data[idx + 1] = clampByte(src[idx + 1] * shade * 1.5 + spec);
        data[idx + 2] = clampByte(src[idx + 2] * shade * 1.5 + spec);
      } else {
        data[idx] = clampByte(tr * shade + spec);
        data[idx + 1] = clampByte(tg * shade + spec);
        data[idx + 2] = clampByte(tb * shade + spec);
      }
    }
  }
}

export const embossReliefEffect: EffectDescriptor<EmbossReliefParams> = {
  id: 'emboss_relief',
  name: 'Emboss Relief',
  category: 'print',
  description: '3D stamped relief heightmap with directional raking key light and metallic specular glint',
  defaultParams: { depth: 60, angle: -45, shine: 45, detail: 1, colorMode: 'metal', tint: '#c9cdd6' },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'depth', label: 'Relief Depth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60 },
    { id: 'angle', label: 'Light Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: -45, unit: '°' },
    { id: 'shine', label: 'Specular Shine', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45 },
    { id: 'detail', label: 'Step Size', type: 'range', min: 1, max: 6, step: 1, defaultValue: 1, unit: 'px' },
    {
      id: 'colorMode',
      label: 'Surface Color',
      type: 'select',
      defaultValue: 'metal',
      options: [
        { value: 'metal', label: 'Stamped Metal' },
        { value: 'source', label: 'Source Tint' }
      ]
    },
    { id: 'tint', label: 'Metal Tint', type: 'color', defaultValue: '#c9cdd6' }
  ],
  apply: (data, width, height, params) => applyEmbossRelief(data, width, height, params)
};
