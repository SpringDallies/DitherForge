// Verbatim GlyphForge Glass & Blur Effects
// - Glass Orb: 1w_w6bk2u9ijc.js (module 79665 `renderGlassOrb`)
// - Fluted Glass: SPEC.md Shader #49 (module 22754 `renderPaperFluted`)
// - Frosted Glass: 1w_w6bk2u9ijc.js (module 79665 `renderFrostedGlass`)
// - Radial Blur: 1w_w6bk2u9ijc.js (module 79665 `renderRadialBlur`)
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  fract,
  gfBoxBlurRGBA,
  gfHash21,
  gfHashInt2D,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

function mirrorPx(t: number, maxVal: number): number {
  if (maxVal <= 0) return 0;
  let v = t < 0 ? -t : t;
  const span = maxVal * 2;
  if (v > span) v = v % span;
  return v > maxVal ? span - v : v;
}

function sampleMirrorCh(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  ch: number
): number {
  const lx = mirrorPx(x, w - 1);
  const ly = mirrorPx(y, h - 1);
  const x0 = lx | 0;
  const y0 = ly | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = lx - x0;
  const ty = ly - y0;
  const m0 = (y0 * w + x0) * 4 + ch;
  const m1 = (y0 * w + x1) * 4 + ch;
  const m2 = (y1 * w + x0) * 4 + ch;
  const m3 = (y1 * w + x1) * 4 + ch;
  const a = src[m0] + (src[m1] - src[m0]) * tx;
  const b = src[m2] + (src[m3] - src[m2]) * tx;
  return a + (b - a) * ty;
}

// ============================================================================
// 1. Glass Orb (Verbatim renderGlassOrb from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface GlassOrbParams {
  orbSize: number;
  orbRefraction: number;
  orbChroma: number;
  orbRim: number;
  orbX: number;
  orbY: number;
}

export function applyGlassOrb(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: GlassOrbParams
): void {
  const src = new Uint8ClampedArray(data);
  const m = 0.0165;
  const c = Math.min(w, h);
  const M = w * (Number(params.orbX ?? 50) / 100);
  const d = h * (Number(params.orbY ?? 50) / 100);
  const p = Number(params.orbSize ?? 55) / 100;
  const g = c * (0.18 + 0.34 * p);
  const wEdge = Math.max(0, (p - 0.55) / 0.45);
  const b = g + Math.max(0, Math.hypot(Math.max(M, w - M), Math.max(d, h - d)) * 1.03 - g) * wEdge * wEdge;
  if (b <= 0.001) return;

  const orbRefraction = Number(params.orbRefraction ?? 55) / 100;
  const orbChroma = Number(params.orbChroma ?? 80) / 100;
  const orbRim = Number(params.orbRim ?? 60) / 100;

  const ambientDim = 0.64;
  const shadowStrength = 0.5;
  const contrastBoost = 1.35;
  const greenBias = 130;
  const blueBias = 140;
  const invB = 1 / b;

  // Offset drop shadow center
  const shadowCx = M + 0.05 * b;
  const shadowCy = d + 0.05 * b;
  // Directional key light
  const lightDen = Math.sqrt(0.45);
  const lx = -0.3 / lightDen;
  const ly = -0.6 / lightDen;
  const lz = 0.74;

  const refractAmp = 0.2 * orbRefraction;
  const chromaThrow = orbChroma * b * 0.34;
  const rimGain = 0.4 + 0.9 * orbRim;
  const refractThrow = b * (0.9 + 0.6 * orbRefraction);
  const K = (1 - m) * (1 - m);
  const J = (1 + m) * (1 + m);

  // Darken full canvas with 0.64 LUT outside orb bounding box first
  const dimLUT = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) dimLUT[i] = clampByte(i * ambientDim);

  const boundR = 1.15 * b + 2;
  const xMin = Math.max(0, Math.floor(Math.min(M, shadowCx) - boundR));
  const xMax = Math.min(w, Math.ceil(Math.max(M, shadowCx) + boundR));
  const yMin = Math.max(0, Math.floor(Math.min(d, shadowCy) - boundR));
  const yMax = Math.min(h, Math.ceil(Math.max(d, shadowCy) + boundR));

  const fillDim = (xs: number, xe: number, ys: number, ye: number) => {
    for (let yy = ys; yy < ye; yy++) {
      let idx = (yy * w + xs) * 4;
      for (let xx = xs; xx < xe; xx++, idx += 4) {
        data[idx] = dimLUT[src[idx]];
        data[idx + 1] = dimLUT[src[idx + 1]];
        data[idx + 2] = dimLUT[src[idx + 2]];
      }
    }
  };
  fillDim(0, w, 0, yMin);
  fillDim(0, w, yMax, h);
  fillDim(0, xMin, yMin, yMax);
  fillDim(xMax, w, yMin, yMax);

  const spanX = Math.max(0, xMax - xMin);
  const xTrig = new Float32Array(spanX * 6);
  for (let x = xMin, k = 0; x < xMax; x++, k += 6) {
    const a = (x - M) * invB;
    const l5 = 5 * a;
    xTrig[k] = Math.sin(9 * a);
    xTrig[k + 1] = Math.sin(6 * a);
    xTrig[k + 2] = Math.sin(l5);
    xTrig[k + 3] = Math.cos(l5);
    xTrig[k + 4] = Math.cos(l5);
    xTrig[k + 5] = Math.sin(l5);
  }

  for (let y = yMin; y < yMax; y++) {
    const ny = (y - d) * invB;
    const ny2 = ny * ny;
    const c9y = Math.cos(9 * ny);
    const c6y = Math.cos(6 * ny);
    const s5y = Math.sin(5 * ny);
    const c5y = Math.cos(5 * ny);
    const sdy = (y - shadowCy) * invB;
    const sdy2 = sdy * sdy;
    let idx = (y * w + xMin) * 4;

    for (let x = xMin, xt = 0; x < xMax; x++, xt += 6, idx += 4) {
      const nx = (x - M) * invB;
      const r2 = nx * nx + ny2;
      let inside: boolean;
      if (r2 <= K) {
        inside = true;
      } else if (r2 >= J) {
        inside = false;
      } else {
        const theta = Math.atan2(ny, nx);
        const edgeR = 1 + 0.01 * Math.sin(4 * theta) + 0.006 * Math.cos(7 * theta);
        inside = r2 <= edgeR * edgeR;
      }

      if (inside) {
        const gClamp = r2 < 1 ? r2 : 1;
        const wz = Math.sqrt(1 - gClamp);
        const ripX = 0.6 * xTrig[xt] + 0.4 * c6y + 0.3 * (xTrig[xt + 2] * c5y - xTrig[xt + 3] * s5y);
        const ripY = 0.6 * c9y + 0.4 * xTrig[xt + 1] + 0.3 * (xTrig[xt + 4] * c5y - xTrig[xt + 5] * s5y);

        let rx = nx + ripX * refractAmp;
        let ry = ny + ripY * refractAmp;
        let rz = wz;
        const norm = Math.sqrt(rx * rx + ry * ry + rz * rz);
        const invNorm = norm > 0 ? 1 / norm : 1;
        rx *= invNorm;
        ry *= invNorm;
        rz *= invNorm;

        const dispX = 2 * rz * rx;
        const dispY = 2 * rz * ry;
        const sampleX = M + dispX * refractThrow;
        const sampleY = d + dispY * refractThrow;
        const chromaL = chromaThrow * gClamp;

        let cr: number, cg: number, cb: number;
        if (chromaL === 0) {
          cr = sampleMirrorCh(src, w, h, sampleX, sampleY, 0);
          cg = sampleMirrorCh(src, w, h, sampleX, sampleY, 1);
          cb = sampleMirrorCh(src, w, h, sampleX, sampleY, 2);
        } else {
          cr = sampleMirrorCh(src, w, h, sampleX + dispX * chromaL, sampleY + dispY * chromaL, 0);
          cg = sampleMirrorCh(src, w, h, sampleX, sampleY, 1);
          cb = sampleMirrorCh(src, w, h, sampleX - dispX * chromaL, sampleY - dispY * chromaL, 2);
        }

        cr = (cr - 128) * contrastBoost + 128;
        cg = (cg - 128) * contrastBoost + greenBias;
        cb = (cb - 128) * contrastBoost + blueBias;

        let ndotl = rx * lx + ry * ly + rz * lz;
        if (ndotl < 0) ndotl = 0;
        const n2 = ndotl * ndotl;
        const rimF = 1 - rz;
        const spec = (n2 * n2 * n2 * 0.32 + rimF * rimF * rimF * rimGain) * 255;

        data[idx] = clampByte(cr + spec);
        data[idx + 1] = clampByte(cg + spec);
        data[idx + 2] = clampByte(cb + spec);
      } else {
        const sdx = (x - shadowCx) * invB;
        const sr2 = sdx * sdx + sdy2;
        if (sr2 < 1.3225) {
          let t = ambientDim;
          if (sr2 > 1) {
            const fade = (1.15 - Math.sqrt(sr2)) / 0.15;
            t *= 1 - shadowStrength * (fade > 0 ? fade : 0);
          } else {
            t *= 1 - shadowStrength;
          }
          data[idx] = clampByte(src[idx] * t);
          data[idx + 1] = clampByte(src[idx + 1] * t);
          data[idx + 2] = clampByte(src[idx + 2] * t);
        } else {
          data[idx] = dimLUT[src[idx]];
          data[idx + 1] = dimLUT[src[idx + 1]];
          data[idx + 2] = dimLUT[src[idx + 2]];
        }
      }
    }
  }
}

export const glassOrbEffect: EffectDescriptor<GlassOrbParams> = {
  id: 'glass_orb',
  name: 'Glass Orb',
  category: 'film',
  description: 'Physical 3D glass sphere refraction with chromatic dispersion, Fresnel rim, key specular, and drop shadow',
  defaultParams: { orbSize: 55, orbRefraction: 55, orbChroma: 80, orbRim: 60, orbX: 50, orbY: 50 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'orbSize', label: 'Orb Size', type: 'range', min: 15, max: 100, step: 1, defaultValue: 55 },
    { id: 'orbRefraction', label: 'Refraction', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55 },
    { id: 'orbChroma', label: 'Chromatic Split', type: 'range', min: 0, max: 100, step: 1, defaultValue: 80 },
    { id: 'orbRim', label: 'Rim Glow', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60 },
    { id: 'orbX', label: 'Center X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'orbY', label: 'Center Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
  ],
  apply: (data, width, height, params) => applyGlassOrb(data, width, height, params)
};

// ============================================================================
// 2. Fluted Glass (Verbatim SPEC.md Shader #49 / Paper Design `renderPaperFluted`)
// ============================================================================
export type FlutedShape = 'lines' | 'linesIrregular' | 'wave' | 'zigzag' | 'pattern';
export type FlutedDistShape = 'prism' | 'lens' | 'contour' | 'cascade' | 'flat';

export interface FlutedGlassParams {
  shape: FlutedShape;
  distortionShape: FlutedDistShape;
  size: number;
  distortion: number;
  shadows: number;
  highlights: number;
  angle: number;
  stretch: number;
  shift: number;
  edges: number;
  blur: number;
  grainMixer: number;
  grainOverlay: number;
}

function flutedValueNoise(sx: number, sy: number): number {
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const fx = sx - ix;
  const fy = sy - iy;
  const a = gfHash21(ix, iy);
  const b = gfHash21(ix + 1, iy);
  const c = gfHash21(ix, iy + 1);
  const d = gfHash21(ix + 1, iy + 1);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function smoothFractCPU(x: number, aaWidth: number): number {
  const f = fract(x);
  const w = Math.max(0.0005, aaWidth);
  const edge = Math.abs(f - 0.5) - 0.5;
  const band = smoothstep(-w, w, edge);
  return mix(f, 1.0 - f, band);
}

export function applyFlutedGlass(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: FlutedGlassParams
): void {
  const src = new Uint8ClampedArray(data);
  const blurAmt = clamp01(Number(params.blur ?? 0));
  let blurSrc = src;
  if (blurAmt > 0.01) {
    // Match vertical getBlur(u_image, uv, ..., vec2(0, 1), mix(0, 50, blur))
    blurSrc = new Uint8ClampedArray(src);
    const sigma = mix(0, 18, blurAmt);
    const rad = Math.max(1, Math.min(20, Math.ceil(sigma)));
    const twoS2 = 2 * sigma * sigma;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let ar = 0, ag = 0, ab = 0, wSum = 0;
        for (let k = -rad; k <= rad; k++) {
          const sy = Math.max(0, Math.min(h - 1, y + k));
          const wt = Math.exp(-(k * k) / twoS2);
          const idx = (sy * w + x) * 4;
          ar += src[idx] * wt;
          ag += src[idx + 1] * wt;
          ab += src[idx + 2] * wt;
          wSum += wt;
        }
        const outIdx = (y * w + x) * 4;
        blurSrc[outIdx] = clampByte(ar / wSum);
        blurSrc[outIdx + 1] = clampByte(ag / wSum);
        blurSrc[outIdx + 2] = clampByte(ab / wSum);
      }
    }
  }

  const uSize = clamp01(Number(params.size ?? 0.5));
  const uShadows = clamp01(Number(params.shadows ?? 0.25));
  const uAngle = Number(params.angle ?? 0);
  const uStretch = clamp01(Number(params.stretch ?? 0));
  const uDistortion = clamp01(Number(params.distortion ?? 0.5));
  const uHighlights = clamp01(Number(params.highlights ?? 0.1));
  const uShift = Math.max(-1, Math.min(1, Number(params.shift ?? 0)));
  const uEdges = clamp01(Number(params.edges ?? 0.25));
  const uGrainMixer = clamp01(Number(params.grainMixer ?? 0));
  const uGrainOverlay = clamp01(Number(params.grainOverlay ?? 0));

  const shapeMap: Record<FlutedShape, number> = {
    lines: 1,
    linesIrregular: 2,
    wave: 3,
    zigzag: 4,
    pattern: 5
  };
  const distShapeMap: Record<FlutedDistShape, number> = {
    prism: 1,
    lens: 2,
    contour: 3,
    cascade: 4,
    flat: 5
  };
  const uShape = shapeMap[params.shape || 'lines'] ?? 1;
  const uDistShape = distShapeMap[params.distortionShape || 'prism'] ?? 1;

  const patternRotation = (-uAngle * PI) / 180;
  const cosR = Math.cos(patternRotation);
  const sinR = Math.sin(patternRotation);
  const cosNeg = cosR;
  const sinNeg = -sinR;
  const patternSize = mix(200, 5, uSize);
  const aspect = w / Math.max(1, h);

  const rotateAspect = (px: number, py: number, c: number, s: number): [number, number] => {
    const sx = px * aspect;
    const rx = sx * c - py * s;
    const ry = sx * s + py * c;
    return [rx / aspect, ry];
  };

  const fwidthApprox = patternSize / Math.max(1, w);
  const invW = 1 / Math.max(1, w);
  const invH = 1 / Math.max(1, h);
  const dudx = invW;
  const dudy = invH;

  const samplePremul = (u: number, v: number): [number, number, number, number] => {
    if (u < 0 || u > 1 || v < 0 || v > 1) return [0, 0, 0, 0];
    const fx = u * (w - 1);
    const fy = v * (h - 1);
    const x0 = fx | 0;
    const y0 = fy | 0;
    const x1 = x0 + 1 < w ? x0 + 1 : x0;
    const y1 = y0 + 1 < h ? y0 + 1 : y0;
    const tx = fx - x0;
    const ty = fy - y0;
    const i00 = (y0 * w + x0) * 4;
    const i10 = (y0 * w + x1) * 4;
    const i01 = (y1 * w + x0) * 4;
    const i11 = (y1 * w + x1) * 4;
    const r = mix(mix(blurSrc[i00], blurSrc[i10], tx), mix(blurSrc[i01], blurSrc[i11], tx), ty) / 255;
    const g = mix(mix(blurSrc[i00 + 1], blurSrc[i10 + 1], tx), mix(blurSrc[i01 + 1], blurSrc[i11 + 1], tx), ty) / 255;
    const b = mix(mix(blurSrc[i00 + 2], blurSrc[i10 + 2], tx), mix(blurSrc[i01 + 2], blurSrc[i11 + 2], tx), ty) / 255;
    return [r, g, b, 1];
  };

  const getUvFrame = (u: number, v: number, softness: number): number => {
    const aax = 2 * invW;
    const aay = 2 * invH;
    const left = smoothstep(0, aax + softness, u);
    const right = 1 - smoothstep(1 - softness - aax, 1, u);
    const bottom = smoothstep(0, aay + softness, v);
    const top = 1 - smoothstep(1 - softness - aay, 1, v);
    return left * right * bottom * top;
  };

  for (let y = 0; y < h; y++) {
    const vImg = (y + 0.5) * invH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const uImg = (x + 0.5) * invW;
      const [ru, rv] = rotateAspect((uImg - 0.5) * patternSize, (vImg - 0.5) * patternSize, cosR, sinR);

      let curve = 0;
      const patternY = rv / aspect;
      if (uShape > 4.5) {
        curve = 0.5 + 0.5 * Math.sin(0.5 * PI * ru) * Math.cos(0.5 * PI * patternY);
      } else if (uShape > 3.5) {
        curve = 10 * Math.abs(fract(0.1 * patternY) - 0.5);
      } else if (uShape > 2.5) {
        curve = 4 * Math.sin(0.23 * patternY);
      } else if (uShape > 1.5) {
        curve = 0.5 + 0.5 * Math.sin(0.5 * ru) * Math.sin(1.7 * ru);
      }

      const uvToFractX = ru + curve;
      let fractOrigX = fract(ru);
      const fractOrigY = fract(rv);
      let floorOrigX = Math.floor(ru);
      let floorOrigY = Math.floor(rv);

      let xx = smoothFractCPU(uvToFractX, fwidthApprox);
      const xNonSmooth = fract(uvToFractX) + 0.0001;

      const highlightsWidth = 2 * Math.max(0.001, fwidthApprox);
      let highlights =
        smoothstep(0, highlightsWidth, xNonSmooth) *
        smoothstep(1, 1 - highlightsWidth, xNonSmooth);
      highlights = clamp01((1 - highlights) * uHighlights);

      let shadows = Math.pow(xx, 1.3);
      let dist = 0;
      let frameFade = 0;
      let aa = Math.max(fwidthApprox, 0.0001);

      if (uDistShape === 1) {
        dist = -Math.pow(1.5 * xx, 3) + (0.5 - uShift);
        frameFade = Math.pow(1.5 * xx, 3);
        aa = Math.max(0.2, aa) + mix(0.2, 0, uSize);
        const fadeX = smoothstep(0, aa, xNonSmooth) * smoothstep(1, 1 - aa, xNonSmooth);
        dist = mix(0.5, dist, fadeX);
      } else if (uDistShape === 2) {
        dist = 2 * Math.pow(xx, 2) - (0.5 + uShift);
        frameFade = Math.pow(Math.abs(xx - 0.5), 4);
        aa = Math.max(0.2, aa) + mix(0.2, 0, uSize);
        const fadeX = smoothstep(0, aa, xNonSmooth) * smoothstep(1, 1 - aa, xNonSmooth);
        dist = mix(0.5, dist, fadeX);
        frameFade = mix(1, frameFade, 0.5 * fadeX);
      } else if (uDistShape === 3) {
        dist = Math.pow(2 * (xNonSmooth - 0.5), 6) - 0.25 - uShift;
        frameFade = 1 - 2 * Math.pow(Math.abs(xx - 0.4), 2);
        aa = 0.15 + mix(0.1, 0, uSize);
        const fadeX = smoothstep(0, aa, xNonSmooth) * smoothstep(1, 1 - aa, xNonSmooth);
        frameFade = mix(1, frameFade, fadeX);
      } else if (uDistShape === 4) {
        xx = xNonSmooth;
        dist = Math.sin((xx + 0.25) * TAU);
        shadows = 0.5 + 0.5 * (Math.asin(Math.max(-1, Math.min(1, dist))) / (0.5 * PI));
        dist = dist * 0.5 - uShift;
        frameFade = 0.5 + 0.5 * Math.sin(xx * TAU);
      } else {
        dist = -Math.pow(Math.abs(xx), 0.2) * xx + 0.33 - 3 * uShift;
        dist *= 0.33;
        frameFade = 0.3 * smoothstep(0, 1, xx);
        shadows = Math.pow(xx, 2.5);
        aa = Math.max(0.1, aa) + mix(0.1, 0, uSize);
        const fadeX = smoothstep(0, aa, xNonSmooth) * smoothstep(1, 1 - aa, xNonSmooth);
        dist *= fadeX;
      }

      const grainUx = (uImg - 0.5) * (0.8 / dudx) + 0.5;
      const grainUy = (vImg - 0.5) * (0.8 / dudy) + 0.5;
      if (uGrainMixer > 0) {
        let g = flutedValueNoise(grainUx, grainUy);
        g = smoothstep(0.4, 0.7, g) * uGrainMixer;
        dist = mix(dist, 0, g);
      }

      shadows = clamp01(Math.min(shadows, 1) * Math.pow(uShadows, 2));
      dist *= 3 * uDistortion;
      frameFade *= uDistortion;

      fractOrigX += dist;
      const [rfx, rfy] = rotateAspect(floorOrigX, floorOrigY, cosNeg, sinNeg);
      const [rpx, rpy] = rotateAspect(fractOrigX, fractOrigY, cosNeg, sinNeg);

      let su = (rfx + rpx) / patternSize + 0.5;
      let sv = (rfy + rpy) / patternSize + 0.5;

      const edgeDistortion = mix(0, 0.04, uEdges) + 0.06 * frameFade * uEdges;
      const frame = getUvFrame(su, sv, edgeDistortion);

      if (uStretch > 0) {
        let st = 1 - smoothstep(0, 0.5, xNonSmooth) * smoothstep(1, 0.5, xNonSmooth);
        st = st * st * getUvFrame(su, sv, 0.1 + 0.05 * frameFade);
        sv = mix(sv, 0.5, uStretch * st);
      }

      const [imgR, imgG, imgB, imgA] = samplePremul(su, sv);

      let colR = highlights;
      let colG = highlights;
      let colB = highlights;
      let op = highlights;

      const sh = mix(shadows, 0, highlights);
      // shadowColor is opaque black (0,0,0,1), backColor is transparent (0,0,0,0)
      colR = mix(colR, 0, 0.5 * sh);
      colG = mix(colG, 0, 0.5 * sh);
      colB = mix(colB, 0, 0.5 * sh);
      op = clamp01(op + sh);
      colR = clamp01(colR);
      colG = clamp01(colG);
      colB = clamp01(colB);

      colR += imgR * (1 - op) * frame;
      colG += imgG * (1 - op) * frame;
      colB += imgB * (1 - op) * frame;
      op += imgA * (1 - op) * frame;

      // Dark neutral backing outside softened edge frame
      if (uGrainOverlay > 0) {
        const c1 = Math.cos(1), s1 = Math.sin(1);
        const c2 = Math.cos(2), s2 = Math.sin(2);
        const g1 = flutedValueNoise(grainUx * c1 - grainUy * s1 + 3, grainUx * s1 + grainUy * c1 + 3);
        const g2 = flutedValueNoise(grainUx * c2 - grainUy * s2 - 1, grainUx * s2 + grainUy * c2 - 1);
        const go = Math.pow(mix(g1, g2, 0.5), 1.3);
        const gv = go * 2 - 1;
        const gCol = gv >= 0 ? 1 : 0;
        const gStr = Math.pow(uGrainOverlay * Math.abs(gv), 0.8);
        colR = mix(colR, gCol, 0.35 * gStr);
        colG = mix(colG, gCol, 0.35 * gStr);
        colB = mix(colB, gCol, 0.35 * gStr);
      }

      const idx = (row + x) * 4;
      data[idx] = clampByte(colR * 255);
      data[idx + 1] = clampByte(colG * 255);
      data[idx + 2] = clampByte(colB * 255);
    }
  }
}

export const flutedGlassEffect: EffectDescriptor<FlutedGlassParams> = {
  id: 'fluted_glass',
  name: 'Fluted Glass',
  category: 'film',
  description: 'Physical architectural fluted glass shader with Prism/Lens/Contour/Cascade/Flat optics, highlights, shadows, and directional blur',
  defaultParams: {
    shape: 'lines',
    distortionShape: 'prism',
    size: 0.5,
    distortion: 0.5,
    shadows: 0.25,
    highlights: 0.1,
    angle: 0,
    stretch: 0,
    shift: 0,
    edges: 0.25,
    blur: 0,
    grainMixer: 0,
    grainOverlay: 0
  },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'shape',
      label: 'Flute Shape',
      type: 'select',
      defaultValue: 'lines',
      options: [
        { value: 'lines', label: 'Lines' },
        { value: 'linesIrregular', label: 'Irregular Lines' },
        { value: 'wave', label: 'Wave' },
        { value: 'zigzag', label: 'Zigzag' },
        { value: 'pattern', label: 'Pattern' }
      ]
    },
    {
      id: 'distortionShape',
      label: 'Optic Profile',
      type: 'select',
      defaultValue: 'prism',
      options: [
        { value: 'prism', label: 'Prism' },
        { value: 'lens', label: 'Lens' },
        { value: 'contour', label: 'Contour' },
        { value: 'cascade', label: 'Cascade' },
        { value: 'flat', label: 'Flat' }
      ]
    },
    { id: 'size', label: 'Rib Size', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
    { id: 'distortion', label: 'Distortion', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.5 },
    { id: 'shadows', label: 'Rib Shadows', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.25 },
    { id: 'highlights', label: 'Rib Highlights', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.1 },
    { id: 'angle', label: 'Angle', type: 'range', min: 0, max: 360, step: 1, defaultValue: 0, unit: '°' },
    { id: 'stretch', label: 'Vertical Stretch', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0 },
    { id: 'shift', label: 'Phase Shift', type: 'range', min: -1, max: 1, step: 0.02, defaultValue: 0 },
    { id: 'edges', label: 'Edge Softness', type: 'range', min: 0, max: 1, step: 0.01, defaultValue: 0.25 },
    { id: 'blur', label: 'Frost Blur', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0 },
    { id: 'grainMixer', label: 'Grain Distortion', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0 },
    { id: 'grainOverlay', label: 'Glass Grain', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0 }
  ],
  apply: (data, width, height, params) => applyFlutedGlass(data, width, height, params)
};

// ============================================================================
// 3. Frosted Glass (Verbatim renderFrostedGlass from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface FrostedGlassParams {
  frostScatter: number;
  frostHaze: number;
  frostMilk: number;
  frostGrain: number;
  frostScale: number;
  frostTint: string;
}

export function applyFrostedGlass(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: FrostedGlassParams
): void {
  const src = new Uint8ClampedArray(data);
  const scatterPct = Number(params.frostScatter ?? 45);
  const hazePct = Number(params.frostHaze ?? 40);
  const milk = clamp01(Number(params.frostMilk ?? 14) / 100);
  const grain = clamp01(Number(params.frostGrain ?? 18) / 100);
  const scale = Number(params.frostScale ?? 100) / 100;
  const [tr, tg, tb] = parseHexRgb(params.frostTint ?? '#ffffff', [255, 255, 255]);

  const maxDim = Math.max(w, h);
  const wRad = Math.round((scatterPct / 100) * maxDim * 0.02 * scale);
  const bRad = Math.round((hazePct / 100) * maxDim * 0.015 * scale);

  if (wRad > 0) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const dx = (2 * gfHashInt2D(x, y) - 1) * wRad;
        const dy = (2 * gfHashInt2D(x, y + 9871) - 1) * wRad;
        let sx = (x + dx) | 0;
        let sy = (y + dy) | 0;
        if (sx < 0) sx = 0;
        else if (sx >= w) sx = w - 1;
        if (sy < 0) sy = 0;
        else if (sy >= h) sy = h - 1;
        const sIdx = (sy * w + sx) * 4;
        const dIdx = (row + x) * 4;
        data[dIdx] = src[sIdx];
        data[dIdx + 1] = src[sIdx + 1];
        data[dIdx + 2] = src[sIdx + 2];
      }
    }
  }

  if (bRad >= 1) {
    gfBoxBlurRGBA(data, w, h, bRad);
  }

  if (milk > 0 || grain > 0) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = (row + x) * 4;
        if (milk > 0) {
          data[idx] = data[idx] + (tr - data[idx]) * milk;
          data[idx + 1] = data[idx + 1] + (tg - data[idx + 1]) * milk;
          data[idx + 2] = data[idx + 2] + (tb - data[idx + 2]) * milk;
        }
        if (grain > 0) {
          const n = (gfHashInt2D(3 * x + 17, 7 * y) - 0.5) * 255 * grain;
          data[idx] = clampByte(data[idx] + n);
          data[idx + 1] = clampByte(data[idx + 1] + n);
          data[idx + 2] = clampByte(data[idx + 2] + n);
        }
      }
    }
  }
}

export const frostedGlassEffect: EffectDescriptor<FrostedGlassParams> = {
  id: 'frosted_glass',
  name: 'Frosted Glass',
  category: 'film',
  description: 'Etched frosted glass combining micro-crystal scatter, separable haze blur, milky tint, and crystal grain',
  defaultParams: {
    frostScatter: 45,
    frostHaze: 40,
    frostMilk: 14,
    frostGrain: 18,
    frostScale: 100,
    frostTint: '#ffffff'
  },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'frostScatter', label: 'Scatter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45 },
    { id: 'frostHaze', label: 'Haze Blur', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40 },
    { id: 'frostMilk', label: 'Milky Tint', type: 'range', min: 0, max: 100, step: 1, defaultValue: 14, unit: '%' },
    { id: 'frostGrain', label: 'Frost Grain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 18 },
    { id: 'frostScale', label: 'Crystal Scale', type: 'range', min: 25, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'frostTint', label: 'Glass Tint', type: 'color', defaultValue: '#ffffff' }
  ],
  apply: (data, width, height, params) => applyFrostedGlass(data, width, height, params)
};

// ============================================================================
// 4. Radial Blur (Verbatim renderRadialBlur from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface RadialBlurParams {
  mode: 'zoom' | 'spin';
  amount: number;
  centerX: number;
  centerY: number;
}

export function applyRadialBlur(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: RadialBlurParams
): void {
  const amt = clamp01(Number(params.amount ?? 40) / 100);
  if (amt <= 0.001) return;
  const src = new Uint8ClampedArray(data);
  const cx = (Number(params.centerX ?? 50) / 100) * w;
  const cy = (Number(params.centerY ?? 50) / 100) * h;
  const isSpin = params.mode === 'spin';

  const zoomScale = new Float32Array(14);
  const spinCos = new Float32Array(14);
  const spinSin = new Float32Array(14);
  for (let i = 0; i < 14; i++) {
    const f = i / 13 - 0.5;
    if (isSpin) {
      const ang = f * amt * 0.6;
      spinCos[i] = Math.cos(ang);
      spinSin[i] = Math.sin(ang);
    } else {
      zoomScale[i] = 1 - f * amt * 0.5;
    }
  }

  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      let ar = 0, ag = 0, ab = 0;
      for (let i = 0; i < 14; i++) {
        let sx: number, sy: number;
        if (isSpin) {
          sx = cx + dx * spinCos[i] - dy * spinSin[i];
          sy = cy + dx * spinSin[i] + dy * spinCos[i];
        } else {
          sx = cx + dx * zoomScale[i];
          sy = cy + dy * zoomScale[i];
        }
        let ix = sx | 0;
        let iy = sy | 0;
        if (ix < 0) ix = 0;
        else if (ix >= w) ix = w - 1;
        if (iy < 0) iy = 0;
        else if (iy >= h) iy = h - 1;
        const p = (iy * w + ix) << 2;
        ar += src[p];
        ag += src[p + 1];
        ab += src[p + 2];
      }
      const dIdx = (row + x) << 2;
      data[dIdx] = ar / 14;
      data[dIdx + 1] = ag / 14;
      data[dIdx + 2] = ab / 14;
    }
  }
}

export const radialBlurEffect: EffectDescriptor<RadialBlurParams> = {
  id: 'radial_blur',
  name: 'Radial Blur',
  category: 'film',
  description: '14-tap optical zoom or rotational spin blur around configurable focal center',
  defaultParams: { mode: 'zoom', amount: 40, centerX: 50, centerY: 50 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'mode',
      label: 'Blur Mode',
      type: 'select',
      defaultValue: 'zoom',
      options: [
        { value: 'zoom', label: 'Zoom' },
        { value: 'spin', label: 'Spin' }
      ]
    },
    { id: 'amount', label: 'Blur Amount', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40 },
    { id: 'centerX', label: 'Center X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'centerY', label: 'Center Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
  ],
  apply: (data, width, height, params) => applyRadialBlur(data, width, height, params)
};
