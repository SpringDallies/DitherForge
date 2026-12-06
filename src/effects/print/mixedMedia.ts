// Mixed Media Print & Impasto Effects:
// 1. Lick (Wet Mixed-Media Bleed & Pigment Swipe)
// 2. Stress Relief (Impasto Canvas Relief, Crackle & Dry-Brush Splatter)
// Deterministic pure-CPU implementations (1:1 parity with desktop Rust).

import type { EffectDescriptor } from '../types';
import {
  clamp01,
  clampByte,
  gfBoxBlurFloat,
  gfFbm,
  gfHash21XY,
  gfHash22,
  gfSampleBilinearPx,
  gfVNoiseXY,
  luma255,
  mix,
  PI,
  smoothstep,
} from '../glyphforgeMath';

// ============================================================================
// 1. Lick — Mixed Media Bleed & Wet Pigment Swipe
// ============================================================================
export interface LickParams {
  smearLength: number; // 0..100 %
  wetness: number;     // 0..100 %
  angle: number;       // -180..180 deg
  bleedEdge: number;   // 0..100 %
  pigmentMix: number;  // 0..100 %
  grain: number;       // 0..100 %
}

export function applyLick(data: Uint8ClampedArray, w: number, h: number, p: LickParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const uLen = (1 + 14 * clamp01((p.smearLength ?? 55) / 100));
  const uWet = clamp01((p.wetness ?? 60) / 100);
  const ang = ((p.angle ?? 25) * PI) / 180;
  const uBleed = clamp01((p.bleedEdge ?? 50) / 100);
  const uMix = clamp01((p.pigmentMix ?? 75) / 100);
  const uGrain = clamp01((p.grain ?? 35) / 100);

  const cosA = Math.cos(ang);
  const sinA = Math.sin(ang);

  // Softened bleed layer guiding edge pooling
  const blurR = new Float32Array(n);
  const blurG = new Float32Array(n);
  const blurB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    blurR[i] = src[idx];
    blurG[i] = src[idx + 1];
    blurB[i] = src[idx + 2];
  }
  const bRad = Math.max(1, Math.round(1 + uWet * 4));
  gfBoxBlurFloat(blurR, w, h, bRad);
  gfBoxBlurFloat(blurG, w, h, bRad);
  gfBoxBlurFloat(blurB, w, h, bRad);

  const smp: [number, number, number] = [0, 0, 0];
  const taps = 7;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const idx = i << 2;
      const sr = src[idx];
      const sg = src[idx + 1];
      const sb = src[idx + 2];

      // Organic noise flow wobble along lick stroke direction
      const f = gfFbm(x * 0.025, y * 0.025);
      const jitter = (gfVNoiseXY(x * 0.14, y * 0.14) - 0.5) * 1.4;
      const strokeAng = ang + (f - 0.5) * 1.15 * uWet;
      const dx = Math.cos(strokeAng);
      const dy = Math.sin(strokeAng);

      // Accumulate wet directional pigment sweep weighted toward darker dither ink anchors
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let wSum = 0;
      for (let t = 0; t < taps; t++) {
        const frac = (t / (taps - 1)) - 0.35;
        const stepDist = frac * uLen * (0.6 + 0.8 * f) + jitter * uWet;
        const sx = Math.max(0, Math.min(w - 1, x - dx * stepDist));
        const sy = Math.max(0, Math.min(h - 1, y - dy * stepDist));
        gfSampleBilinearPx(src, w, h, sx, sy, smp);
        const lum = luma255(smp[0], smp[1], smp[2]) / 255;
        const tapW = (1.15 - lum * 0.55 * uWet) * (1 - Math.abs(frac) * 0.45);
        accR += smp[0] * tapW;
        accG += smp[1] * tapW;
        accB += smp[2] * tapW;
        wSum += tapW;
      }

      const swR = accR / Math.max(1e-5, wSum);
      const swG = accG / Math.max(1e-5, wSum);
      const swB = accB / Math.max(1e-5, wSum);

      // Pigment boundary darkening where wet edge meets dry contrast
      const edgeDelta =
        (Math.abs(swR - blurR[i]) + Math.abs(swG - blurG[i]) + Math.abs(swB - blurB[i])) / 765;
      const edgeRing = smoothstep(0.03, 0.28, edgeDelta) * uBleed;

      // Preserve crisp dither micro-grain speckling inside translucent pigment wash
      const tooth = (gfHash21XY(x * 0.75 + cosA, y * 0.75 + sinA) - 0.5) * 34 * uGrain;
      let outR = mix(sr, mix(swR, blurR[i], uWet * 0.38), uMix);
      let outG = mix(sg, mix(swG, blurG[i], uWet * 0.38), uMix);
      let outB = mix(sb, mix(swB, blurB[i], uWet * 0.38), uMix);

      const darken = 1 - edgeRing * 0.32;
      data[idx] = clampByte(outR * darken + tooth);
      data[idx + 1] = clampByte(outG * darken + tooth);
      data[idx + 2] = clampByte(outB * darken + tooth);
    }
  }
}

export const lickEffect: EffectDescriptor<LickParams> = {
  id: 'lick',
  name: 'Lick (Mixed Media Bleed)',
  category: 'print',
  description: 'Wet mixed-media pigment lick with directional sweep, watercolor edge bleed, and preserved dither tooth.',
  defaultParams: { smearLength: 55, wetness: 60, angle: 25, bleedEdge: 50, pigmentMix: 75, grain: 35 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'smearLength', label: 'Stroke Length', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'wetness', label: 'Wet Spread', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'angle', label: 'Stroke Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 25, unit: '°' },
    { id: 'bleedEdge', label: 'Edge Pooling', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'pigmentMix', label: 'Pigment Blend', type: 'range', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
    { id: 'grain', label: 'Canvas Tooth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
  ],
  apply: applyLick,
};

// ============================================================================
// 2. Stress Relief — Mixed Media Impasto & Crackle Relief
// ============================================================================
export interface StressReliefParams {
  relief: number;     // 0..100 %
  crackle: number;    // 0..100 %
  impasto: number;    // 0..100 %
  speckle: number;    // 0..100 %
  lightAngle: number; // 0..360 deg
  warmth: number;     // 0..100 %
}

export function applyStressRelief(data: Uint8ClampedArray, w: number, h: number, p: StressReliefParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const uRelief = clamp01((p.relief ?? 65) / 100);
  const uCrackle = clamp01((p.crackle ?? 45) / 100);
  const uImpasto = clamp01((p.impasto ?? 55) / 100);
  const uSpeckle = clamp01((p.speckle ?? 40) / 100);
  const uWarmth = clamp01((p.warmth ?? 25) / 100);
  const ang = ((p.lightAngle ?? 135) * PI) / 180;

  const lx = Math.cos(ang);
  const ly = Math.sin(ang);
  const lLen = Math.hypot(lx, ly, 1.1) || 1;
  const nlx = lx / lLen;
  const nly = ly / lLen;
  const nlz = 1.1 / lLen;

  // Heightfield built from dithered luminance + box smooth for thick paint body
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma255(src[idx], src[idx + 1], src[idx + 2]) / 255;
  }
  const paintBody = new Float32Array(lum);
  gfBoxBlurFloat(paintBody, w, h, Math.max(1, Math.round(1 + uImpasto * 3)));

  const voronoiCrackle = (px: number, py: number): number => {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    let d1 = 99;
    let d2 = 99;
    const o: [number, number] = [0, 0];
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        gfHash22(ix + i, iy + j, o);
        const rx = i + o[0] - fx;
        const ry = j + o[1] - fy;
        const dist = Math.hypot(rx, ry);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
        } else if (dist < d2) {
          d2 = dist;
        }
      }
    }
    return d2 - d1;
  };

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      const i = y * w + x;
      const idx = i << 2;

      const hC = paintBody[i] * 0.65 + lum[i] * 0.35;
      const hR = paintBody[y * w + x1] * 0.65 + lum[y * w + x1] * 0.35;
      const hL = paintBody[y * w + x0] * 0.65 + lum[y * w + x0] * 0.35;
      const hD = paintBody[y1 * w + x] * 0.65 + lum[y1 * w + x] * 0.35;
      const hU = paintBody[y0 * w + x] * 0.65 + lum[y0 * w + x] * 0.35;

      const gx = (hR - hL) * (2.5 + 8.5 * uRelief);
      const gy = (hD - hU) * (2.5 + 8.5 * uRelief);
      const nLen = Math.hypot(-gx, -gy, 1) || 1;
      const nx = -gx / nLen;
      const ny = -gy / nLen;
      const nz = 1 / nLen;

      const ndl = nx * nlx + ny * nly + nz * nlz;
      const shade = 0.85 + 0.42 * ndl * uRelief;
      const ridgeSpec = Math.pow(Math.max(0, ndl), 14) * 38 * uImpasto;

      // Crackle craquelure fissures seeded organically
      const seam = voronoiCrackle(x * 0.055, y * 0.055);
      const crackMask = (1 - smoothstep(0.015, 0.095, seam)) * uCrackle;

      // Dry-brush speckle & paint grit guided by local relief contrast
      const gradMag = Math.hypot(hR - hL, hD - hU);
      const speckRand = gfHash21XY(x * 1.13, y * 1.13);
      const spk = speckRand > 0.94 ? -(speckRand - 0.94) * 1400 * uSpeckle * (0.4 + gradMag * 2) : 0;

      const baseR = mix(src[idx], src[idx] * shade, 0.65 + 0.35 * uImpasto);
      const baseG = mix(src[idx + 1], src[idx + 1] * shade, 0.65 + 0.35 * uImpasto);
      const baseB = mix(src[idx + 2], src[idx + 2] * shade, 0.65 + 0.35 * uImpasto);

      const r = baseR + ridgeSpec + spk - crackMask * 48;
      const g = baseG + ridgeSpec * 0.96 + spk - crackMask * 52;
      const b = baseB + ridgeSpec * 0.88 + spk - crackMask * 56;

      // Aged pigment varnish warmth
      data[idx] = clampByte(mix(r, r * 1.08 + 10, uWarmth * 0.65));
      data[idx + 1] = clampByte(mix(g, g * 1.02 + 4, uWarmth * 0.65));
      data[idx + 2] = clampByte(mix(b, b * 0.88 - 6, uWarmth * 0.65));
    }
  }
}

export const stressReliefEffect: EffectDescriptor<StressReliefParams> = {
  id: 'stress_relief',
  name: 'Stress Relief (Impasto Crackle)',
  category: 'print',
  description: 'Sculpted impasto oil and acrylic relief with directional paint ridges, craquelure fissures, and speckle.',
  defaultParams: { relief: 65, crackle: 45, impasto: 55, speckle: 40, lightAngle: 135, warmth: 25 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'relief', label: 'Paint Relief', type: 'range', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    { id: 'crackle', label: 'Craquelure Seams', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'impasto', label: 'Impasto Body', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'speckle', label: 'Pigment Speckle', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'lightAngle', label: 'Light Direction', type: 'range', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
    { id: 'warmth', label: 'Varnish Warmth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
  ],
  apply: applyStressRelief,
};
