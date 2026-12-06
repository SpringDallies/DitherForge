// Verbatim GlyphForge Optics, Streaks & Advanced Blur Shaders:
// - Lightwind Directional Streaks & Dispersion
// - Lo-Fi Defocus, Grain & Warmth
// - Warpbloom Radial Pull & Highlights
// - Tilt-Shift Miniature Focus Band
// - Gaussian Blur (3-pass box approximation)
// - Directional Motion Blur
// - Dreamdust Gradient Bokeh & Glow
// - Progressive / DoF / Zoom / Glassy Blur (advBlur)
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  gfBoxBlurFloat,
  gfHash21XY,
  gfIgn,
  gfSampleGLUV,
  gfVNoiseXY,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

// Helper: separable 3-pass Gaussian-approx blur of R, G, B planes
function gaussianBlurPlanes(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number
): [Float32Array, Float32Array, Float32Array] {
  const n = w * h;
  const rP = new Float32Array(n);
  const gP = new Float32Array(n);
  const bP = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    rP[i] = src[p];
    gP[i] = src[p + 1];
    bP[i] = src[p + 2];
  }
  const passR = Math.max(1, Math.round(radius / 3));
  if (radius >= 1) {
    for (let k = 0; k < 3; k++) {
      gfBoxBlurFloat(rP, w, h, passR);
      gfBoxBlurFloat(gP, w, h, passR);
      gfBoxBlurFloat(bP, w, h, passR);
    }
  }
  return [rP, gP, bP];
}

// ============================================================================
// 1. Lightwind (Verbatim renderLightwind from 1citd-91emiv-.js)
// ============================================================================
export interface LightwindParams {
  length: number;
  angle: number;
  threshold: number;
  glow: number;
  wave: number;
  decay: number;
  turbulence: number;
  dispersion: number;
}

export function applyLightwind(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: LightwindParams
): void {
  const src = new Uint8ClampedArray(data);
  const uLength = clamp01(Number(params.length ?? 70) / 100);
  const ang = (Number(params.angle ?? 0) * PI) / 180;
  const dirX = Math.cos(ang);
  const dirY = Math.sin(ang);
  const perpX = -dirY;
  const perpY = dirX;
  const uThresh = clamp01(Number(params.threshold ?? 40) / 100);
  const uGlow = 2 * clamp01(Number(params.glow ?? 55) / 100);
  const uWave = clamp01(Number(params.wave ?? 25) / 100);
  const uDecay = clamp01(Number(params.decay ?? 35) / 100);
  const uTurb = clamp01(Number(params.turbulence ?? 12) / 100);
  const uDisp = clamp01(Number(params.dispersion ?? 18) / 100);

  const aspect = w / Math.max(1, h);
  const maxDist = uLength * 2.2;
  if (maxDist <= 0.001) return;

  const steps = 48;
  const smearFall = mix(1.0, 5.5, uDecay);
  const glowFall = mix(0.6, 3.8, uDecay);
  const waveAmp = maxDist * 0.45;
  const rgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fragY = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const idx = (y * w + x) * 4;
      const baseR = src[idx] / 255;
      const baseG = src[idx + 1] / 255;
      const baseB = src[idx + 2] / 255;
      const jitter = gfHash21XY(x + 0.5, fragY + 0.5) - 0.5;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let smW = 0;
      let gr = 0;
      let gg = 0;
      let gb = 0;
      const baseWaveProj = (u * aspect * perpX + v * perpY) * 8.0;

      for (let i = 0; i < steps; i++) {
        const t = Math.max(0, Math.min(1, (i + 0.5 + jitter) / steps));
        const dist = t * maxDist;
        const flow = gfVNoiseXY(u * aspect * 2.2 + dirX * dist * 2.6, v * 2.2 + dirY * dist * 2.6);
        const sway = (flow - 0.5) * uTurb * dist * 0.4;
        const wave = Math.sin(baseWaveProj + t * 2.6) * uWave * waveAmp * Math.pow(t, 1.2);
        const offX = (-dirX * dist + perpX * (sway + wave)) / aspect;
        const offY = -dirY * dist + perpY * (sway + wave);
        const dScale = uDisp * 0.08 * dist;
        const dX = (dirX * dScale) / aspect;
        const dY = dirY * dScale;

        gfSampleGLUV(src, w, h, u + offX - dX, v + offY - dY, rgb);
        const sR = rgb[0] / 255;
        gfSampleGLUV(src, w, h, u + offX, v + offY, rgb);
        const sG = rgb[1] / 255;
        gfSampleGLUV(src, w, h, u + offX + dX, v + offY + dY, rgb);
        const sB = rgb[2] / 255;

        const wSm = Math.exp(-t * smearFall);
        sr += sR * wSm;
        sg += sG * wSm;
        sb += sB * wSm;
        smW += wSm;

        const bright = Math.max(sR, sG, sB);
        const gm = smoothstep(uThresh, uThresh + 0.25, bright) * Math.pow(Math.max(0, 1 - t), glowFall);
        gr += sR * gm;
        gg += sG * gm;
        gb += sB * gm;
      }

      const invW = 1 / Math.max(smW, 1e-3);
      const extR = Math.max(baseR, clamp01(sr * invW));
      const extG = Math.max(baseG, clamp01(sg * invW));
      const extB = Math.max(baseB, clamp01(sb * invW));

      const gMul = (uGlow * 6.0) / steps;
      const gR = clamp01(gr * gMul);
      const gG = clamp01(gg * gMul);
      const gB = clamp01(gb * gMul);

      data[idx] = clampByte((1 - (1 - extR) * (1 - gR)) * 255);
      data[idx + 1] = clampByte((1 - (1 - extG) * (1 - gG)) * 255);
      data[idx + 2] = clampByte((1 - (1 - extB) * (1 - gB)) * 255);
    }
  }
}

export const lightwindEffect: EffectDescriptor<LightwindParams> = {
  id: 'lightwind',
  name: 'Lightwind Streaks',
  category: 'film',
  description: 'GlyphForge one-sided directional light trails with turbulent curl & prismatic split.',
  defaultParams: {
    length: 70,
    angle: 0,
    threshold: 40,
    glow: 55,
    wave: 25,
    decay: 35,
    turbulence: 12,
    dispersion: 18
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'length', label: 'Streak Length', type: 'range', min: 5, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'angle', label: 'Wind Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' },
    { id: 'threshold', label: 'Glow Threshold', type: 'range', min: 0, max: 95, step: 1, defaultValue: 40, unit: '%' },
    { id: 'glow', label: 'Comet Glow', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'wave', label: 'Curl Wave', type: 'range', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    { id: 'decay', label: 'Trail Decay', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'turbulence', label: 'Turbulence', type: 'range', min: 0, max: 100, step: 1, defaultValue: 12, unit: '%' },
    { id: 'dispersion', label: 'Dispersion', type: 'range', min: 0, max: 100, step: 1, defaultValue: 18, unit: '%' }
  ],
  apply: applyLightwind
};

// ============================================================================
// 2. Lo-Fi Optical Defocus & Dust (Verbatim renderLofi)
// ============================================================================
export interface LofiParams {
  blur: number;
  grain: number;
  bloom: number;
  saturation: number;
  warmth: number;
  vignette: number;
}

const LOFI_GOLDEN = 2.399963229728653;

export function applyLofi(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: LofiParams
): void {
  const src = new Uint8ClampedArray(data);
  const uBlur = 0.05 * clamp01(Number(params.blur ?? 42) / 100);
  const uGrain = 0.6 * clamp01(Number(params.grain ?? 55) / 100);
  const uBloom = clamp01(Number(params.bloom ?? 30) / 100);
  const uSat = 2.0 * clamp01(Number(params.saturation ?? 55) / 100);
  const uWarmth = (clamp01(Number(params.warmth ?? 50) / 100) - 0.5) * 2.0;
  const uVig = clamp01(Number(params.vignette ?? 48) / 100);

  const asp = w / Math.max(1, h);
  const samples = 24;
  const thr = mix(0.965, 0.86, clamp01(uGrain / 0.6));
  const rgb: [number, number, number] = [0, 0, 0];

  const taps: [number, number, number][] = [];
  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const rad = Math.sqrt(t) * uBlur;
    const ang = i * LOFI_GOLDEN;
    const weight = Math.exp(-2.2 * t);
    taps.push([(Math.cos(ang) * rad) / asp, Math.sin(ang) * rad, weight]);
  }

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fy = h - 1 - y;
    const gpFy = Math.floor((v * h) / 1.4);
    const gpCy = Math.floor((v * h) / 3.0);
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let br = 0;
      let bg = 0;
      let bb = 0;
      let wsum = 0;

      if (uBlur > 1e-4) {
        for (let i = 0; i < samples; i++) {
          const [ox, oy, wt] = taps[i];
          gfSampleGLUV(src, w, h, u + ox, v + oy, rgb);
          const sr = rgb[0] / 255;
          const sg = rgb[1] / 255;
          const sb = rgb[2] / 255;
          ar += sr * wt;
          ag += sg * wt;
          ab += sb * wt;
          wsum += wt;
          const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
          const bw = lum * lum * wt;
          br += sr * bw;
          bg += sg * bw;
          bb += sb * bw;
        }
      } else {
        const idx0 = (y * w + x) * 4;
        ar = src[idx0] / 255;
        ag = src[idx0 + 1] / 255;
        ab = src[idx0 + 2] / 255;
        wsum = 1;
        const lum = 0.299 * ar + 0.587 * ag + 0.114 * ab;
        br = ar * lum * lum;
        bg = ag * lum * lum;
        bb = ab * lum * lum;
      }

      const invW = 1 / Math.max(wsum, 1e-4);
      let r = ar * invW + br * invW * uBloom * 0.9;
      let g = ag * invW + bg * invW * uBloom * 0.9;
      let b = ab * invW + bb * invW * uBloom * 0.9;

      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      r = mix(l, r, uSat);
      g = mix(l, g, uSat);
      b = mix(l, b, uSat);

      r = clamp01(r + uWarmth * 0.09);
      b = clamp01(b - uWarmth * 0.09);
      g = clamp01(g + uWarmth * 0.02);

      const gpFx = Math.floor((u * w) / 1.4);
      const gpCx = Math.floor((u * w) / 3.0);
      const hF = gfHash21XY(gpFx, gpFy);
      const hC = gfHash21XY(gpCx + 7, gpCy + 7);
      const fine = smoothstep(thr, 1.0, hF) - smoothstep(thr, 1.0, 1.0 - hF);
      const coarse = smoothstep(thr + 0.02, 1.0, hC) - smoothstep(thr + 0.02, 1.0, 1.0 - hC);
      const speck = fine * 0.85 + coarse * 0.45;
      const baseN = (gfHash21XY(gpFx + 3, gpFy + 3) - 0.5) * 0.05;
      const cnR = gfHash21XY(gpFx + 11, gpFy + 11) - 0.5;
      const cnG = gfHash21XY(gpFx + 23, gpFy + 23) - 0.5;
      const cnB = gfHash21XY(gpFx + 41, gpFy + 41) - 0.5;
      const lumNow = 0.299 * r + 0.587 * g + 0.114 * b;
      const grainMod = smoothstep(0.0, 0.12, lumNow) * mix(1.0, 0.55, smoothstep(0.4, 1.0, lumNow));
      const gStr = uGrain * grainMod;
      r += (speck + baseN + cnR * Math.abs(speck) * 0.5) * gStr;
      g += (speck + baseN + cnG * Math.abs(speck) * 0.5) * gStr;
      b += (speck + baseN + cnB * Math.abs(speck) * 0.5) * gStr;

      const radDist = Math.hypot((u - 0.5) * asp, v - 0.5);
      const vigMul = 1.0 - uVig * smoothstep(0.35, 1.1, radDist);
      const idx = (y * w + x) * 4;
      data[idx] = clampByte(r * vigMul * 255);
      data[idx + 1] = clampByte(g * vigMul * 255);
      data[idx + 2] = clampByte(b * vigMul * 255);
      void fy;
    }
  }
}

export const lofiEffect: EffectDescriptor<LofiParams> = {
  id: 'lofi',
  name: 'Lo-Fi Soft Defocus',
  category: 'film',
  description: 'GlyphForge golden-angle optical defocus, dream bloom, warm analog grade & scattered dust.',
  defaultParams: {
    blur: 42,
    grain: 55,
    bloom: 30,
    saturation: 55,
    warmth: 50,
    vignette: 48
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'blur', label: 'Defocus Blur', type: 'range', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
    { id: 'grain', label: 'Film Dust', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'bloom', label: 'Highlight Bloom', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'saturation', label: 'Saturation', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'warmth', label: 'Warmth Balance', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'vignette', label: 'Vignette', type: 'range', min: 0, max: 100, step: 1, defaultValue: 48, unit: '%' }
  ],
  apply: applyLofi
};

// ============================================================================
// 3. Warpbloom (Verbatim renderWarpbloom)
// ============================================================================
export interface WarpBloomParams {
  centerX: number;
  centerY: number;
  strength: number;
  focus: number;
  bloom: number;
  twist: number;
}

export function applyWarpBloom(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: WarpBloomParams
): void {
  const src = new Uint8ClampedArray(data);
  const cx = clamp01(Number(params.centerX ?? 50) / 100);
  const cy = 1 - clamp01(Number(params.centerY ?? 50) / 100);
  const pull = Math.min(0.85 * clamp01(Number(params.strength ?? 58) / 100), 0.95);
  const uFocus = 0.6 * clamp01(Number(params.focus ?? 28) / 100);
  const uBloom = clamp01(Number(params.bloom ?? 45) / 100);
  const uTwist = (Number(params.twist ?? 0) / 100) * 3.0;
  const asp = w / Math.max(1, h);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fragY = h - 1 - y;
    const dy = v - cy;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const dx = u - cx;
      const r = Math.hypot(dx * asp, dy);
      const swirl = uTwist * r;
      const cs = Math.cos(swirl);
      const sn = Math.sin(swirl);
      const streakPx = pull * r * h;
      const nTaps = Math.max(8, Math.min(48, Math.trunc(streakPx * 0.85)));
      const jitter = gfIgn(x + 0.5, fragY + 0.5);

      let ar = 0;
      let ag = 0;
      let ab = 0;
      let br = 0;
      let bg = 0;
      let bb = 0;
      let wsum = 0;

      for (let i = 0; i < nTaps; i++) {
        const t = (i + jitter) / nTaps;
        const sc = 1 - pull * t;
        const ox = cs * (dx * sc) - sn * (dy * sc);
        const oy = sn * (dx * sc) + cs * (dy * sc);
        gfSampleGLUV(src, w, h, cx + ox, cy + oy, rgb);
        const sr = rgb[0] / 255;
        const sg = rgb[1] / 255;
        const sb = rgb[2] / 255;
        const wt = mix(1.0, 0.35, t * t * (3 - 2 * t));
        ar += sr * wt;
        ag += sg * wt;
        ab += sb * wt;
        wsum += wt;
        const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const bw = lum * lum * wt;
        br += sr * bw;
        bg += sg * bw;
        bb += sb * bw;
      }

      const invW = 1 / Math.max(wsum, 1e-4);
      let cr = ar * invW;
      let cg = ag * invW;
      let cb = ab * invW;
      if (uFocus > 0.001) {
        const idx0 = (y * w + x) * 4;
        const eye = (1 - smoothstep(uFocus * 0.15, uFocus, r)) * 0.7;
        cr = mix(cr, src[idx0] / 255, eye);
        cg = mix(cg, src[idx0 + 1] / 255, eye);
        cb = mix(cb, src[idx0 + 2] / 255, eye);
      }
      cr += br * invW * uBloom * 0.9;
      cg += bg * invW * uBloom * 0.9;
      cb += bb * invW * uBloom * 0.9;

      const idx = (y * w + x) * 4;
      data[idx] = clampByte(cr * 255);
      data[idx + 1] = clampByte(cg * 255);
      data[idx + 2] = clampByte(cb * 255);
    }
  }
}

export const warpBloomEffect: EffectDescriptor<WarpBloomParams> = {
  id: 'warp_bloom',
  name: 'Warp Bloom Burst',
  category: 'film',
  description: 'GlyphForge radial light zoom-streak burst with central sharp eye & bloom.',
  defaultParams: {
    centerX: 50,
    centerY: 50,
    strength: 58,
    focus: 28,
    bloom: 45,
    twist: 0
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'centerX', label: 'Center X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'centerY', label: 'Center Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'strength', label: 'Radial Pull', type: 'range', min: 0, max: 100, step: 1, defaultValue: 58, unit: '%' },
    { id: 'focus', label: 'Focus Eye', type: 'range', min: 0, max: 100, step: 1, defaultValue: 28, unit: '%' },
    { id: 'bloom', label: 'Streak Bloom', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'twist', label: 'Spiral Twist', type: 'range', min: -100, max: 100, step: 5, defaultValue: 0, unit: '%' }
  ],
  apply: applyWarpBloom
};

// ============================================================================
// 4. Tilt-Shift Miniature Blur (Verbatim renderTiltShift)
// ============================================================================
export interface TiltShiftParams {
  focus: number;
  width: number;
  blur: number;
  angle: number;
  saturation: number;
}

export function applyTiltShift(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: TiltShiftParams
): void {
  const n = w * h;
  const r0 = new Float32Array(n);
  const g0 = new Float32Array(n);
  const b0 = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    r0[i] = data[p];
    g0[i] = data[p + 1];
    b0[i] = data[p + 2];
  }
  const rad = Math.max(1, Math.min(48, Math.round((Number(params.blur ?? 45) / 100) * 48)));
  const hw = (w + 1) >> 1;
  const hh = (h + 1) >> 1;
  const rHalf = new Float32Array(hw * hh);
  const gHalf = new Float32Array(hw * hh);
  const bHalf = new Float32Array(hw * hh);
  for (let ty = 0; ty < hh; ty++) {
    const sy0 = ty << 1;
    const sy1 = sy0 + 1 < h ? sy0 + 1 : h - 1;
    for (let tx = 0; tx < hw; tx++) {
      const sx0 = tx << 1;
      const sx1 = sx0 + 1 < w ? sx0 + 1 : w - 1;
      const d = ty * hw + tx;
      rHalf[d] = (r0[sy0 * w + sx0] + r0[sy0 * w + sx1] + r0[sy1 * w + sx0] + r0[sy1 * w + sx1]) * 0.25;
      gHalf[d] = (g0[sy0 * w + sx0] + g0[sy0 * w + sx1] + g0[sy1 * w + sx0] + g0[sy1 * w + sx1]) * 0.25;
      bHalf[d] = (b0[sy0 * w + sx0] + b0[sy0 * w + sx1] + b0[sy1 * w + sx0] + b0[sy1 * w + sx1]) * 0.25;
    }
  }
  const rad1 = Math.max(1, rad >> 2);
  const rad2 = Math.max(1, rad >> 1);
  const r1h = new Float32Array(rHalf);
  const g1h = new Float32Array(gHalf);
  const b1h = new Float32Array(bHalf);
  gfBoxBlurFloat(r1h, hw, hh, rad1);
  gfBoxBlurFloat(g1h, hw, hh, rad1);
  gfBoxBlurFloat(b1h, hw, hh, rad1);
  const r2h = new Float32Array(rHalf);
  const g2h = new Float32Array(gHalf);
  const b2h = new Float32Array(bHalf);
  gfBoxBlurFloat(r2h, hw, hh, rad2);
  gfBoxBlurFloat(g2h, hw, hh, rad2);
  gfBoxBlurFloat(b2h, hw, hh, rad2);

  const focusY = (Number(params.focus ?? 50) / 100) * h;
  const bandHalf = Math.max(2, (Number(params.width ?? 28) / 100) * h) / 2;
  const ang = (Number(params.angle ?? 0) * PI) / 180;
  const sinA = Math.sin(ang);
  const cosA = Math.cos(ang);
  const sat = Math.max(0, Math.min(2, Number(params.saturation ?? 145) / 100));
  const halfW = w / 2;
  const rampH = Math.max(1, 0.42 * h);
  const maxHx = Math.max(0, hw - 1);
  const maxHy = Math.max(0, hh - 1);

  for (let y = 0; y < h; y++) {
    let hy = 0.5 * y - 0.25;
    if (hy < 0) hy = 0;
    else if (hy > maxHy) hy = maxHy;
    const y0 = hy | 0;
    const y1 = y0 < maxHy ? y0 + 1 : y0;
    const wy = hy - y0;
    for (let x = 0; x < w; x++) {
      let hx = 0.5 * x - 0.25;
      if (hx < 0) hx = 0;
      else if (hx > maxHx) hx = maxHx;
      const x0 = hx | 0;
      const x1 = x0 < maxHx ? x0 + 1 : x0;
      const wx = hx - x0;
      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;
      const i00 = y0 * hw + x0;
      const i10 = y0 * hw + x1;
      const i01 = y1 * hw + x0;
      const i11 = y1 * hw + x1;

      const dist = Math.abs((x - halfW) * sinA + (y - focusY) * cosA);
      let m = Math.min(1, Math.max(0, dist - bandHalf) / rampH);
      m *= m;

      const p = y * w + x;
      const qR = r1h[i00] * w00 + r1h[i10] * w10 + r1h[i01] * w01 + r1h[i11] * w11;
      const qG = g1h[i00] * w00 + g1h[i10] * w10 + g1h[i01] * w01 + g1h[i11] * w11;
      const qB = b1h[i00] * w00 + b1h[i10] * w10 + b1h[i01] * w01 + b1h[i11] * w11;

      let rr: number;
      let rg: number;
      let rb: number;
      if (m < 0.5) {
        const t = m * 2;
        rr = mix(r0[p], qR, t);
        rg = mix(g0[p], qG, t);
        rb = mix(b0[p], qB, t);
      } else {
        const t = (m - 0.5) * 2;
        const cR = r2h[i00] * w00 + r2h[i10] * w10 + r2h[i01] * w01 + r2h[i11] * w11;
        const cG = g2h[i00] * w00 + g2h[i10] * w10 + g2h[i01] * w01 + g2h[i11] * w11;
        const cB = b2h[i00] * w00 + b2h[i10] * w10 + b2h[i01] * w01 + b2h[i11] * w11;
        rr = mix(qR, cR, t);
        rg = mix(qG, cG, t);
        rb = mix(qB, cB, t);
      }

      const luma = 0.299 * rr + 0.587 * rg + 0.114 * rb;
      const idx = p * 4;
      data[idx] = clampByte(luma + (rr - luma) * sat);
      data[idx + 1] = clampByte(luma + (rg - luma) * sat);
      data[idx + 2] = clampByte(luma + (rb - luma) * sat);
    }
  }
}

export const tiltShiftEffect: EffectDescriptor<TiltShiftParams> = {
  id: 'tilt_shift',
  name: 'Tilt-Shift Miniature',
  category: 'film',
  description: 'GlyphForge two-tier optical tilt-shift plane with miniature saturation boost.',
  defaultParams: {
    focus: 50,
    width: 28,
    blur: 45,
    angle: 0,
    saturation: 145
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'focus', label: 'Focus Band Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'width', label: 'Focus Width', type: 'range', min: 5, max: 80, step: 1, defaultValue: 28, unit: '%' },
    { id: 'blur', label: 'Out-of-Focus Blur', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'angle', label: 'Plane Angle', type: 'range', min: -90, max: 90, step: 1, defaultValue: 0, unit: '°' },
    { id: 'saturation', label: 'Vibrance Boost', type: 'range', min: 0, max: 200, step: 5, defaultValue: 145, unit: '%' }
  ],
  apply: applyTiltShift
};

// ============================================================================
// 5. Gaussian Blur GF (Verbatim renderGaussianBlur — 3-pass separable box)
// ============================================================================
export interface GaussianBlurGfParams {
  amount: number;
}

export function applyGaussianBlurGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: GaussianBlurGfParams
): void {
  const rad = Math.round((Number(params.amount ?? 40) / 100) * 60);
  if (rad < 1) return;
  const [rP, gP, bP] = gaussianBlurPlanes(data, w, h, rad);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    data[p] = clampByte(rP[i]);
    data[p + 1] = clampByte(gP[i]);
    data[p + 2] = clampByte(bP[i]);
  }
}

export const gaussianBlurGfEffect: EffectDescriptor<GaussianBlurGfParams> = {
  id: 'gaussian_blur_gf',
  name: 'Gaussian Soft Blur',
  category: 'film',
  description: 'GlyphForge 3-pass isotropic Gaussian blur filter.',
  defaultParams: { amount: 40 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'amount', label: 'Blur Radius', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' }
  ],
  apply: applyGaussianBlurGf
};

// ============================================================================
// 6. Directional Motion Blur (Verbatim renderMotionBlur)
// ============================================================================
export interface MotionBlurParams {
  amount: number;
  angle: number;
}

export function applyMotionBlur(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: MotionBlurParams
): void {
  const f = (Number(params.amount ?? 35) / 100) * Math.max(w, h) * 0.12;
  if (f < 0.5) return;
  const src = new Uint8ClampedArray(data);
  const rad = (Number(params.angle ?? 0) * PI) / 180;
  const cA = Math.cos(rad);
  const sA = Math.sin(rad);
  const taps = Math.max(3, Math.min(32, Math.round(f)));
  const dxArr = new Int32Array(taps);
  const dyArr = new Int32Array(taps);
  for (let i = 0; i < taps; i++) {
    const t = taps > 1 ? (2 * i) / (taps - 1) - 1 : 0;
    dxArr[i] = Math.round(cA * t * f);
    dyArr[i] = Math.round(sA * t * f);
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let ar = 0;
      let ag = 0;
      let ab = 0;
      for (let i = 0; i < taps; i++) {
        const sx = Math.max(0, Math.min(w - 1, x + dxArr[i]));
        const sy = Math.max(0, Math.min(h - 1, y + dyArr[i]));
        const si = (sy * w + sx) * 4;
        ar += src[si];
        ag += src[si + 1];
        ab += src[si + 2];
      }
      const idx = (y * w + x) * 4;
      data[idx] = clampByte(ar / taps);
      data[idx + 1] = clampByte(ag / taps);
      data[idx + 2] = clampByte(ab / taps);
    }
  }
}

export const motionBlurEffect: EffectDescriptor<MotionBlurParams> = {
  id: 'motion_blur',
  name: 'Directional Motion Blur',
  category: 'film',
  description: 'GlyphForge multi-tap directional shutter blur along an arbitrary motion angle.',
  defaultParams: { amount: 35, angle: 0 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'amount', label: 'Motion Amount', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'angle', label: 'Motion Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' }
  ],
  apply: applyMotionBlur
};

// ============================================================================
// 7. Dreamdust Bokeh Cloud (Verbatim CPU renderDreamdust from 14oy7epej0wf_.js)
// ============================================================================
export interface DreamdustParams {
  palette: string;
  colorMode: string;
  density: number;
  threshold: number;
  softness: number;
  grain: number;
  dispersion: number;
  swirl: number;
  glow: number;
}

const DREAM_PALETTES: Record<string, { bg: string; shadow: [number, number, number]; mid: [number, number, number]; high: [number, number, number] }> = {
  moonlight: { bg: '#04060f', shadow: [12, 30, 78], mid: [63, 111, 216], high: [223, 233, 255] },
  rose: { bg: '#12040a', shadow: [90, 16, 46], mid: [216, 79, 127], high: [255, 227, 236] },
  amber: { bg: '#100a02', shadow: [92, 52, 12], mid: [224, 144, 47], high: [255, 242, 216] },
  mint: { bg: '#03100c', shadow: [10, 78, 54], mid: [53, 197, 138], high: [224, 255, 242] },
  violet: { bg: '#0a0412', shadow: [58, 12, 104], mid: [154, 79, 216], high: [240, 227, 255] }
};

function dreamHashInt(seed: number): number {
  let t = Math.imul(0x9e3779b1, seed | 0) >>> 0;
  t ^= t >>> 13;
  t = Math.imul(0x4bf19f61, t) >>> 0;
  return ((t ^ (t >>> 16)) >>> 0) / 0x100000000;
}

function dreamKernel(tNorm: number): number {
  if (tNorm >= 1) return 0;
  if (tNorm <= 0) return 1;
  if (tNorm < 0.18) return mix(1.0, 0.72, tNorm / 0.18);
  if (tNorm < 0.45) return mix(0.72, 0.26, (tNorm - 0.18) / 0.27);
  if (tNorm < 0.75) return mix(0.26, 0.06, (tNorm - 0.45) / 0.3);
  return mix(0.06, 0.0, (tNorm - 0.75) / 0.25);
}

export function applyDreamdust(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: DreamdustParams
): void {
  const n = w * h;
  const density = clamp01(Number(params.density ?? 55) / 100);
  const threshold = clamp01(Number(params.threshold ?? 15) / 100) * 0.9;
  const softness = clamp01(Number(params.softness ?? 60) / 100);
  const grain = clamp01(Number(params.grain ?? 40) / 100);
  const dispersion = clamp01(Number(params.dispersion ?? 50) / 100);
  const swirl = clamp01(Number(params.swirl ?? 40) / 100);
  const glow = clamp01(Number(params.glow ?? 55) / 100);
  const colorMode = String(params.colorMode ?? 'dream');
  const pal = DREAM_PALETTES[String(params.palette ?? 'moonlight')] ?? DREAM_PALETTES.moonlight;

  const H = Math.max(3, 14 - 10 * density);
  const blurPre = Math.max(1, Math.round(H / 3));
  const [preR, preG, preB] = gaussianBlurPlanes(data, w, h, blurPre);
  const mField = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const invLum = 1 - clamp01((0.299 * preR[i] + 0.587 * preG[i] + 0.114 * preB[i]) / 255);
    mField[i] = invLum;
    hist[Math.min(255, invLum * 255) | 0]++;
  }

  let acc = 0;
  let loIdx = 0;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= 0.01 * n) {
      loIdx = b;
      break;
    }
  }
  acc = 0;
  let hiIdx = 255;
  for (let b = 255; b >= 0; b--) {
    acc += hist[b];
    if (acc >= 0.01 * n) {
      hiIdx = b;
      break;
    }
  }
  let lo = loIdx / 255;
  let hi = hiIdx / 255;
  if (hi <= lo) {
    lo = 0;
    hi = 1;
  }
  const invSpan = 1 / Math.max(0.12, hi - lo);
  for (let i = 0; i < n; i++) {
    mField[i] = clamp01((mField[i] - lo) * invSpan);
  }

  // Tint map blurred with eu
  const eu = Math.max(6, Math.round(3 * H));
  const tintR = new Float32Array(n);
  const tintG = new Float32Array(n);
  const tintB = new Float32Array(n);
  if (colorMode === 'source') {
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      tintR[i] = Math.max(0, Math.min(255, mix(lum, data[p], 1.25)));
      tintG[i] = Math.max(0, Math.min(255, mix(lum, data[p + 1], 1.25)));
      tintB[i] = Math.max(0, Math.min(255, mix(lum, data[p + 2], 1.25)));
    }
  } else if (colorMode === 'mono') {
    for (let i = 0; i < n; i++) {
      const v = 40 + 215 * mField[i];
      tintR[i] = v;
      tintG[i] = v;
      tintB[i] = v;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const u = mField[i];
      if (u < 0.5) {
        const t = u * 2;
        tintR[i] = mix(pal.shadow[0], pal.mid[0], t);
        tintG[i] = mix(pal.shadow[1], pal.mid[1], t);
        tintB[i] = mix(pal.shadow[2], pal.mid[2], t);
      } else {
        const t = (u - 0.5) * 2;
        tintR[i] = mix(pal.mid[0], pal.high[0], t);
        tintG[i] = mix(pal.mid[1], pal.high[1], t);
        tintB[i] = mix(pal.mid[2], pal.high[2], t);
      }
    }
  }
  gfBoxBlurFloat(tintR, w, h, Math.max(2, Math.round(eu * 0.45)));
  gfBoxBlurFloat(tintG, w, h, Math.max(2, Math.round(eu * 0.45)));
  gfBoxBlurFloat(tintB, w, h, Math.max(2, Math.round(eu * 0.45)));

  // Splat Dreamdust bokeh spots additively
  const dustMap = new Float32Array(n);
  const K = Math.min(40000, Math.ceil(n / (H * H)));
  const rBase = H * (0.5 + 1.6 * softness);
  const ev = Math.max(1, Math.round(H / 2));
  const ew = H * (2 + 22 * dispersion);
  const eb = swirl * ew * 0.6;
  const jitterR = 0.6 * H;

  for (let i = 0; i < K; i++) {
    let sx = ((0.5 + (i + 1) * 0.7548776662466927) % 1) * w + (dreamHashInt(2 * i + 11) - 0.5) * jitterR;
    let sy = ((0.5 + (i + 1) * 0.5698402909980532) % 1) * h + (dreamHashInt(2 * i + 12) - 0.5) * jitterR;
    if (sx < 0) sx += w;
    else if (sx >= w) sx -= w;
    if (sy < 0) sy += h;
    else if (sy >= h) sy -= h;

    const ix = Math.max(0, Math.min(w - 1, sx | 0));
    const iy = Math.max(0, Math.min(h - 1, sy | 0));
    const l = mField[iy * w + ix];
    if (l <= threshold) continue;
    const rankCut = Math.pow((l - threshold) / (1 - threshold + 1e-4), 1.35) * (0.35 + 1.2 * density);
    if ((i + 0.5) / K >= rankCut) continue;

    const xL = ix > ev ? ix - ev : 0;
    const xR = ix < w - ev ? ix + ev : w - 1;
    const yU = iy > ev ? iy - ev : 0;
    const yD = iy < h - ev ? iy + ev : h - 1;
    const gx = mField[iy * w + xR] - mField[iy * w + xL];
    const gy = mField[yD * w + ix] - mField[yU * w + ix];
    const gMag = Math.sqrt(gx * gx + gy * gy) + 1e-4;
    const cVal = dreamHashInt(3 * i + 7);
    const hVal = dreamHashInt(5 * i + 3);
    const phi = TAU * cVal;
    const vSpread = eb * (hVal - 0.5) * 2;
    const px = sx - (gx / gMag) * ew * gMag * 3.2 + Math.cos(phi) * vSpread;
    const py = sy - (gy / gMag) * ew * gMag * 3.2 + Math.sin(phi) * vSpread;

    const radius = rBase * (0.42 + 0.75 * l) * Math.max(0.25, 1 + (hVal - 0.5) * 1.4 * grain);
    const alpha = Math.min(1, (0.1 + 0.55 * l) * (1 - 0.5 * grain * cVal));
    if (alpha < 0.01 || radius < 0.5) continue;

    const minX = Math.max(0, Math.floor(px - radius));
    const maxX = Math.min(w - 1, Math.ceil(px + radius));
    const minY = Math.max(0, Math.floor(py - radius));
    const maxY = Math.min(h - 1, Math.ceil(py + radius));
    const invR = 1 / radius;
    for (let yy = minY; yy <= maxY; yy++) {
      const ddy = yy - py;
      for (let xx = minX; xx <= maxX; xx++) {
        const dist = Math.hypot(xx - px, ddy) * invR;
        if (dist < 1) {
          dustMap[yy * w + xx] = Math.min(1, dustMap[yy * w + xx] + alpha * dreamKernel(dist));
        }
      }
    }
  }

  const litR = new Float32Array(n);
  const litG = new Float32Array(n);
  const litB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dm = dustMap[i];
    litR[i] = dm * (tintR[i] / 255);
    litG[i] = dm * (tintG[i] / 255);
    litB[i] = dm * (tintB[i] / 255);
  }

  const glowR = glow > 0 ? new Float32Array(litR) : null;
  const glowG = glow > 0 ? new Float32Array(litG) : null;
  const glowB = glow > 0 ? new Float32Array(litB) : null;
  if (glowR && glowG && glowB) {
    const gRad = Math.max(2, Math.round((H * (1.5 + 6 * glow)) / 3));
    gfBoxBlurFloat(glowR, w, h, gRad);
    gfBoxBlurFloat(glowG, w, h, gRad);
    gfBoxBlurFloat(glowB, w, h, gRad);
  }

  const bgRgb = colorMode === 'source'
    ? [5, 6, 10]
    : colorMode === 'mono'
      ? [0, 0, 0]
      : parseHexRgb(pal.bg, [4, 6, 15]);
  const gBoost = glow > 0 ? 0.35 + 0.6 * glow : 0;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let rr = bgRgb[0] / 255 + litR[i];
    let rg = bgRgb[1] / 255 + litG[i];
    let rb = bgRgb[2] / 255 + litB[i];
    if (glowR && glowG && glowB) {
      rr += glowR[i] * gBoost;
      rg += glowG[i] * gBoost;
      rb += glowB[i] * gBoost;
    }
    data[p] = clampByte(rr * 255);
    data[p + 1] = clampByte(rg * 255);
    data[p + 2] = clampByte(rb * 255);
  }
}

export const dreamdustEffect: EffectDescriptor<DreamdustParams> = {
  id: 'dreamdust',
  name: 'Dreamdust Bokeh',
  category: 'film',
  description: 'GlyphForge gradient-driven glowing bokeh particles over deep atmospheric backdrop.',
  defaultParams: {
    palette: 'moonlight',
    colorMode: 'dream',
    density: 55,
    threshold: 15,
    softness: 60,
    grain: 40,
    dispersion: 50,
    swirl: 40,
    glow: 55
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'colorMode',
      label: 'Color Mode',
      type: 'select',
      defaultValue: 'dream',
      options: [
        { value: 'dream', label: 'Dream Palette' },
        { value: 'source', label: 'Source Tint' },
        { value: 'mono', label: 'Monochrome' }
      ]
    },
    {
      id: 'palette',
      label: 'Palette',
      type: 'select',
      defaultValue: 'moonlight',
      options: [
        { value: 'moonlight', label: 'Moonlight' },
        { value: 'rose', label: 'Rose' },
        { value: 'amber', label: 'Amber' },
        { value: 'mint', label: 'Mint' },
        { value: 'violet', label: 'Violet' }
      ]
    },
    { id: 'density', label: 'Particle Density', type: 'range', min: 5, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'threshold', label: 'Luma Threshold', type: 'range', min: 0, max: 90, step: 1, defaultValue: 15, unit: '%' },
    { id: 'softness', label: 'Bokeh Softness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'grain', label: 'Size Jitter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'dispersion', label: 'Gradient Drift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'swirl', label: 'Drift Scatter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'glow', label: 'Atmosphere Glow', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' }
  ],
  apply: applyDreamdust
};

// ============================================================================
// 8. Progressive & DoF Multi-Mode Blur (Verbatim advBlur from 14oy7epej0wf_.js)
// ============================================================================
export interface ProgressiveBlurParams {
  mode: string;
  amount: number;
  near: number;
  far: number;
  angle: number;
  focus: number;
  spread: number;
  anchorX: number;
  anchorY: number;
}

export function applyProgressiveBlur(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ProgressiveBlurParams
): void {
  const mode = String(params.mode ?? 'progressive');
  const amount = clamp01(Number(params.amount ?? 50) / 100);
  const near = clamp01(Number(params.near ?? 0) / 100);
  const far = clamp01(Number(params.far ?? 80) / 100);
  const ang = (Number(params.angle ?? 0) * PI) / 180;
  const focus = clamp01(Number(params.focus ?? 40) / 100);
  const spread = Math.max(0.05, Number(params.spread ?? 100) / 100);
  const anchorX = clamp01(Number(params.anchorX ?? 50) / 100) * w;
  const anchorY = clamp01(Number(params.anchorY ?? 50) / 100) * h;

  if (mode === 'progressive') {
    const maxRamp = Math.max(near, far);
    const rad = Math.max(1, Math.round(0.32 * maxRamp * 48));
    if (maxRamp <= 0.01) return;
    const [rB, gB, bB] = gaussianBlurPlanes(data, w, h, rad);
    const cA = Math.cos(ang);
    const sA = Math.sin(ang);
    const hx = w / 2;
    const hy = h / 2;
    const halfSpan = Math.max(1, Math.abs(cA) * hx + Math.abs(sA) * hy);
    const invMax = maxRamp > 0 ? 1 / maxRamp : 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const proj = ((x - hx) * cA + (y - hy) * sA) / halfSpan;
        const gradT = clamp01(0.5 + 0.5 * proj);
        const mask = clamp01(mix(near, far, gradT) * invMax);
        const idx = (y * w + x) * 4;
        const i = y * w + x;
        data[idx] = clampByte(mix(data[idx], rB[i], mask));
        data[idx + 1] = clampByte(mix(data[idx + 1], gB[i], mask));
        data[idx + 2] = clampByte(mix(data[idx + 2], bB[i], mask));
      }
    }
    return;
  }

  if (mode === 'zoom') {
    if (amount <= 0.005) return;
    const src = new Uint8ClampedArray(data);
    const cx = anchorX;
    const cy = anchorY;
    const maxR = Math.hypot(w, h) / 2 || 1;
    const nTaps = Math.max(8, Math.round(12 + 24 * amount));
    const zoomMax = 1 + 0.6 * amount;
    const r0 = Math.max(1, maxR * focus * 0.45);
    const r1 = Math.max(r0 + 2, maxR * (0.28 + 0.6 * focus));
    const rgb: [number, number, number] = [0, 0, 0];

    for (let y = 0; y < h; y++) {
      const dy = y - cy;
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const r = Math.hypot(dx, dy);
        const blurMask = smoothstep(r0, r1, r);
        if (blurMask <= 0.005) continue;
        let ar = 0;
        let ag = 0;
        let ab = 0;
        let wsum = 0;
        for (let k = 0; k < nTaps; k++) {
          const wt = 1 / (k + 1);
          const scale = 1 + (k / Math.max(1, nTaps - 1)) * (zoomMax - 1);
          const sx = Math.max(0, Math.min(w - 1, cx + dx / scale));
          const sy = Math.max(0, Math.min(h - 1, cy + dy / scale));
          rgb[0] = src[(Math.round(sy) * w + Math.round(sx)) * 4];
          rgb[1] = src[(Math.round(sy) * w + Math.round(sx)) * 4 + 1];
          rgb[2] = src[(Math.round(sy) * w + Math.round(sx)) * 4 + 2];
          ar += rgb[0] * wt;
          ag += rgb[1] * wt;
          ab += rgb[2] * wt;
          wsum += wt;
        }
        const idx = (y * w + x) * 4;
        data[idx] = clampByte(mix(src[idx], ar / wsum, blurMask));
        data[idx + 1] = clampByte(mix(src[idx + 1], ag / wsum, blurMask));
        data[idx + 2] = clampByte(mix(src[idx + 2], ab / wsum, blurMask));
      }
    }
    return;
  }

  if (mode === 'glassy') {
    if (amount <= 0.005) return;
    const rad = Math.max(2, Math.round(3 + 24 * amount));
    const [rB, gB, bB] = gaussianBlurPlanes(data, w, h, rad);
    const sat = 1 + 0.4 * amount;
    const ctr = 1.06 + 0.26 * amount;
    const cellScale = 1.6 + 2.4 * amount;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        let rr = (rB[i] / 255 - 0.5) * ctr + 0.5;
        let gg = (gB[i] / 255 - 0.5) * ctr + 0.5;
        let bb = (bB[i] / 255 - 0.5) * ctr + 0.5;
        const l = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        rr = clamp01(mix(l, rr, sat));
        gg = clamp01(mix(l, gg, sat));
        bb = clamp01(mix(l, bb, sat));
        const sheenT = (x / Math.max(1, w) + y / Math.max(1, h)) * 0.5;
        const sheen = mix(0.55, -0.35, sheenT) * (0.22 + 0.22 * amount);
        const noise = (gfVNoiseXY(x / (4 * cellScale), y / (4 * cellScale)) - 0.5) * (0.08 + 0.1 * amount);
        data[p] = clampByte((rr + sheen + noise) * 255);
        data[p + 1] = clampByte((gg + sheen + noise) * 255);
        data[p + 2] = clampByte((bb + sheen + noise) * 255);
      }
    }
    return;
  }

  // dof_radial / dof_tilt
  if (amount <= 0.005) return;
  const maxRad = Math.max(2, Math.round(amount * 30));
  const [r1, g1, b1] = gaussianBlurPlanes(data, w, h, Math.max(1, Math.round(maxRad * 0.35)));
  const [r2, g2, b2] = gaussianBlurPlanes(data, w, h, maxRad);
  const maxDist = Math.max(
    Math.hypot(anchorX, anchorY),
    Math.hypot(w - anchorX, anchorY),
    Math.hypot(anchorX, h - anchorY),
    Math.hypot(w - anchorX, h - anchorY)
  ) || 1;
  const cA = Math.cos(ang);
  const sA = Math.sin(ang);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let t = 0;
      if (mode === 'dof_tilt') {
        const d = Math.abs((x - anchorX) * -sA + (y - anchorY) * cA) / Math.max(1, h * 0.5);
        t = smoothstep(0.15 * spread, 0.85 * spread, d);
      } else {
        const d = Math.hypot(x - anchorX, y - anchorY) / maxDist;
        t = smoothstep(0.15 * spread, 0.75 * spread, d);
      }
      const i = y * w + x;
      const p = i * 4;
      let rr: number;
      let gg: number;
      let bb: number;
      if (t < 0.5) {
        const k = t * 2;
        rr = mix(data[p], r1[i], k);
        gg = mix(data[p + 1], g1[i], k);
        bb = mix(data[p + 2], b1[i], k);
      } else {
        const k = (t - 0.5) * 2;
        rr = mix(r1[i], r2[i], k);
        gg = mix(g1[i], g2[i], k);
        bb = mix(b1[i], b2[i], k);
      }
      data[p] = clampByte(rr);
      data[p + 1] = clampByte(gg);
      data[p + 2] = clampByte(bb);
    }
  }
}

export const progressiveBlurEffect: EffectDescriptor<ProgressiveBlurParams> = {
  id: 'progressive_blur',
  name: 'Progressive & DoF Blur',
  category: 'film',
  description: 'GlyphForge multi-mode progressive gradient blur, radial DoF, tilt DoF, zoom blur & frosted glass blur.',
  defaultParams: {
    mode: 'progressive',
    amount: 50,
    near: 0,
    far: 80,
    angle: 0,
    focus: 40,
    spread: 100,
    anchorX: 50,
    anchorY: 50
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'mode',
      label: 'Blur Mode',
      type: 'select',
      defaultValue: 'progressive',
      options: [
        { value: 'progressive', label: 'Linear Progressive' },
        { value: 'dof_radial', label: 'Radial DoF' },
        { value: 'dof_tilt', label: 'Tilt Band DoF' },
        { value: 'zoom', label: 'Radial Zoom Blur' },
        { value: 'glassy', label: 'Glassy Frost' }
      ]
    },
    { id: 'amount', label: 'Blur Amount', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'near', label: 'Progressive Near', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'far', label: 'Progressive Far', type: 'range', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' },
    { id: 'angle', label: 'Gradient Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' },
    { id: 'focus', label: 'Zoom Focus Eye', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'spread', label: 'DoF Spread', type: 'range', min: 10, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'anchorX', label: 'Anchor X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'anchorY', label: 'Anchor Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
  ],
  apply: applyProgressiveBlur
};
