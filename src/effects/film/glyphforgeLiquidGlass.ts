// Verbatim GlyphForge Glass & Fracture Shaders:
// - Liquid Glass (12 profiles: diamond, fluted, hammered, liquid, pixel, ripple, crackle, chevron, seedy, cross, hexagon, jello)
// - Vitrine Wet Fluted Panes
// - Shatter Voronoi Radial Glass Fracture
// - Lens Refract Bulge/Swirl/Dispersion
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  fract,
  gfFbm5,
  gfGradNoise,
  gfHash21XY,
  gfHash22,
  gfHashInt2D,
  gfSampleGLUV,
  gfVNoiseXY,
  mix,
  smoothstep
} from '../glyphforgeMath';

export interface LiquidGlassParams {
  style: string;
  scale: number;
  refraction: number;
  reflection: number;
  dispersion: number;
  frost: number;
  fog: number;
  depth: number;
  splay: number;
  reedWave: number;
  angle: number;
}

const STYLE_MAP: Record<string, number> = {
  diamond: 0,
  fluted: 1,
  hammered: 2,
  liquid: 3,
  pixel: 4,
  ripple: 5,
  crackle: 6,
  chevron: 7,
  seedy: 8,
  cross: 9,
  hexagon: 10,
  jello: 11
};

function lgHeight(styleId: number, px: number, py: number, splay: number, reedWave: number): number {
  switch (styleId) {
    case 0: {
      const fx = fract(px);
      const fy = fract(py);
      return Math.min(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy)) * 2.0;
    }
    case 1: {
      const rx = px + (reedWave / 100) * 0.2 * Math.sin(py * 1.2);
      const x = fract(rx) * 2 - 1;
      return Math.sqrt(Math.max(0, 1 - x * x));
    }
    case 2: {
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      const fx = px - ix;
      const fy = py - iy;
      let minDist = 1.0;
      const h: [number, number] = [0, 0];
      for (let ny = -1; ny <= 1; ny++) {
        for (let nx = -1; nx <= 1; nx++) {
          gfHash22(ix + nx, iy + ny, h);
          const d = Math.hypot(nx + h[0] - fx, ny + h[1] - fy);
          if (d < minDist) minDist = d;
        }
      }
      return smoothstep(0.0, 1.0, 1.0 - minDist);
    }
    case 3: {
      const qx = px * 0.25;
      const qy = py * 0.25;
      return (gfGradNoise(qx, qy) + 0.16 * gfGradNoise(qx * 2, qy * 2)) * 3.0;
    }
    case 4: {
      const fx = Math.abs(fract(px) - 0.5) * 2.0;
      const fy = Math.abs(fract(py) - 0.5) * 2.0;
      const d = Math.pow(fx ** 6 + fy ** 6, 1 / 6);
      return smoothstep(1.0, 0.6, d);
    }
    case 5: {
      const fx = fract(px) - 0.5;
      const fy = fract(py) - 0.5;
      const d = Math.hypot(fx, fy);
      const rings = 0.5 + 0.5 * Math.cos(d * 26.0);
      return rings * smoothstep(0.7, 0.0, d);
    }
    case 6: {
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      const fx = px - ix;
      const fy = py - iy;
      let d1 = 8.0;
      let d2 = 8.0;
      const h: [number, number] = [0, 0];
      for (let ny = -1; ny <= 1; ny++) {
        for (let nx = -1; nx <= 1; nx++) {
          gfHash22(ix + nx, iy + ny, h);
          const d = Math.hypot(nx + h[0] - fx, ny + h[1] - fy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
      return smoothstep(0.0, 0.14, d2 - d1);
    }
    case 7: {
      const zig = Math.abs(fract(py) - 0.5) * 2.0;
      const t = fract(px + zig * 0.5);
      const u = t * 2 - 1;
      return Math.sqrt(Math.max(0, 1 - u * u));
    }
    case 8: {
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      const fx = px - ix;
      const fy = py - iy;
      let mh = 0.0;
      const h: [number, number] = [0, 0];
      for (let ny = -1; ny <= 1; ny++) {
        for (let nx = -1; nx <= 1; nx++) {
          gfHash22(ix + nx, iy + ny, h);
          if (h[0] < 0.55) continue;
          const cx = nx + 0.25 + h[0] * 0.5;
          const cy = ny + 0.25 + h[1] * 0.5;
          const d = Math.hypot(cx - fx, cy - fy) / (0.14 + h[1] * 0.22);
          const cap = Math.sqrt(Math.max(0, 1 - d * d));
          if (cap > mh) mh = cap;
        }
      }
      return mh;
    }
    case 9: {
      const fx = fract(px) * 2 - 1;
      const fy = fract(py) * 2 - 1;
      return Math.max(Math.sqrt(Math.max(0, 1 - fx * fx)), Math.sqrt(Math.max(0, 1 - fy * fy)));
    }
    case 10: {
      const sx = 1.0;
      const sy = 1.7320508;
      const ax = (px - Math.floor(px / sx) * sx) - sx * 0.5;
      const ay = (py - Math.floor(py / sy) * sy) - sy * 0.5;
      const bx = (px + sx * 0.5 - Math.floor((px + sx * 0.5) / sx) * sx) - sx * 0.5;
      const by = (py + sy * 0.5 - Math.floor((py + sy * 0.5) / sy) * sy) - sy * 0.5;
      const useA = ax * ax + ay * ay < bx * bx + by * by;
      const gx = Math.abs(useA ? ax : bx);
      const gy = Math.abs(useA ? ay : by);
      const d = Math.max(gx, gx * 0.5 + gy * 0.8660254);
      return smoothstep(0.5, 0.33, d);
    }
    default: {
      const wpX = px + 0.1 * Math.sin(py * 2.7);
      const wpY = py + 0.1 * Math.cos(px * 2.7);
      const fx = Math.abs(fract(wpX) - 0.5) * 2.0;
      const fy = Math.abs(fract(wpY) - 0.5) * 2.0;
      const d = Math.min(1.0, Math.pow(Math.pow(fx, 2.4) + Math.pow(fy, 2.4), 1 / 2.4));
      const dome = Math.pow(Math.max(0, 1 - d * d), 0.65);
      const sp = Math.max(0, Math.min(2, splay / 100));
      return dome * smoothstep(1.02 + sp * 0.1, 0.9 - sp * 0.22, d);
    }
  }
}

function lgScreen(base: number, light: number): number {
  const c = clamp01(light);
  return 1 - (1 - base) * (1 - c);
}

function lgFrostGrain(px: number, py: number): number {
  return gfVNoiseXY(px, py) * 0.6 + gfVNoiseXY(px * 2.3 + 11, py * 2.3 + 11) * 0.4;
}

function lgLensOffset(nx: number, ny: number, nz: number, eta: number, thick: number): [number, number] {
  const ndoti = -nz;
  const k = 1 - eta * eta * (1 - ndoti * ndoti);
  if (k < 0) return [0, 0];
  const sqk = Math.sqrt(k);
  const scaleN = -(eta * ndoti + sqk);
  const tx = scaleN * nx;
  const ty = scaleN * ny;
  const tz = -eta + scaleN * nz;
  if (tz > -1e-4) return [0, 0];
  const invNegTz = thick / -tz;
  return [tx * invNegTz, ty * invNegTz];
}

export function applyLiquidGlass(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: LiquidGlassParams
): void {
  const src = new Uint8ClampedArray(data);
  const uStyle = STYLE_MAP[String(params.style ?? 'hammered')] ?? 2;
  const uScaleNorm = clamp01(Number(params.scale ?? 38) / 100);
  const scale = mix(5.0, 80.0, uScaleNorm);
  const uAngle = (Number(params.angle ?? 0) * PI) / 180;
  const cosA = Math.cos(-uAngle);
  const sinA = Math.sin(-uAngle);
  const cosS = Math.cos(uAngle);
  const sinS = Math.sin(uAngle);
  const uRefract = clamp01(Number(params.refraction ?? 65) / 100) * 2;
  const uReflect = clamp01(Number(params.reflection ?? 55) / 100);
  const uDisp = clamp01(Number(params.dispersion ?? 35) / 100);
  const uFrost = clamp01(Number(params.frost ?? 0) / 100);
  const uFog = clamp01(Number(params.fog ?? 0) / 100);
  const uDepth = Math.max(10, Number(params.depth ?? 100));
  const uSplay = Number(params.splay ?? 100);
  const uReedWave = Number(params.reedWave ?? 0);

  const aspect = w / Math.max(1, h);
  const lLen = Math.hypot(-0.6, 0.8, 0.55);
  const lx = -0.6 / lLen;
  const ly = 0.8 / lLen;
  const lz = 0.55 / lLen;
  const hx = lx;
  const hy = ly;
  const hz = lz + 1.0;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const nhx = hx / hLen;
  const nhy = hy / hLen;
  const nhz = hz / hLen;

  const clearGlass = uStyle === 1 || uStyle === 7;
  const tmpRgb: [number, number, number] = [0, 0, 0];
  const rRgb: [number, number, number] = [0, 0, 0];
  const gRgb: [number, number, number] = [0, 0, 0];
  const bRgb: [number, number, number] = [0, 0, 0];
  const frostRad = uFrost * uFrost * 0.085;

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fragY = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const sx0 = u * aspect * scale;
      const sy0 = v * scale;
      const px = cosA * sx0 - sinA * sy0;
      const py = sinA * sx0 + cosA * sy0;

      let nx = 0;
      let ny = 0;
      let nz = 1;
      let reedZ = 1.0;

      if (uStyle === 1) {
        const rx = px + (uReedWave / 100) * 0.2 * Math.sin(py * 1.2);
        const reedX = fract(rx) * 2 - 1;
        reedZ = Math.sqrt(Math.max(1e-4, 1 - reedX * reedX));
        const bowSlope = (uReedWave / 100) * 0.2 * 1.2 * Math.cos(py * 1.2);
        const nl = Math.hypot(reedX, reedX * bowSlope, reedZ) || 1;
        nx = reedX / nl;
        ny = (reedX * bowSlope) / nl;
        nz = reedZ / nl;
      } else {
        const eps = 0.01;
        const hxSlope = lgHeight(uStyle, px + eps, py, uSplay, uReedWave) - lgHeight(uStyle, px - eps, py, uSplay, uReedWave);
        const hySlope = lgHeight(uStyle, px, py + eps, uSplay, uReedWave) - lgHeight(uStyle, px, py - eps, uSplay, uReedWave);
        const nl = Math.hypot(-hxSlope, -hySlope, 0.15) || 1;
        nx = -hxSlope / nl;
        ny = -hySlope / nl;
        nz = 0.15 / nl;
      }

      const wnx = cosS * nx - sinS * ny;
      const wny = sinS * nx + cosS * ny;
      let refX = wnx * uRefract * 0.05 * (uDepth / 100);
      let refY = wny * uRefract * 0.05 * (uDepth / 100);
      const dispX = wnx * uDisp * 0.2;
      const dispY = wny * uDisp * 0.2;

      let r = 0;
      let g = 0;
      let b = 0;

      if (uStyle === 1) {
        const ior = 1.5;
        const spread = uDisp * 0.35;
        const thick = uRefract * 1.1;
        const uvScaleX = 1 / (aspect * scale);
        const uvScaleY = 1 / scale;
        const [gxOff, gyOff] = lgLensOffset(wnx, wny, nz, 1 / ior, thick);
        refX = gxOff * uvScaleX;
        refY = gyOff * uvScaleY;
        const [rxOff, ryOff] = lgLensOffset(wnx, wny, nz, 1 / Math.max(1.05, ior - spread), thick);
        const [bxOff, byOff] = lgLensOffset(wnx, wny, nz, 1 / (ior + spread), thick);
        gfSampleGLUV(src, w, h, u + rxOff * uvScaleX, v + ryOff * uvScaleY, rRgb);
        gfSampleGLUV(src, w, h, u + refX, v + refY, gRgb);
        gfSampleGLUV(src, w, h, u + bxOff * uvScaleX, v + byOff * uvScaleY, bRgb);
        const att = Math.exp(-(thick / Math.max(0.22, reedZ)) * 0.018);
        r = (rRgb[0] / 255) * att;
        g = (gRgb[1] / 255) * att;
        b = (bRgb[2] / 255) * att;
      } else if (uStyle === 4) {
        const hgt = lgHeight(uStyle, px, py, uSplay, uReedWave);
        const cpx = Math.floor(px) + 0.5;
        const cpy = Math.floor(py) + 0.5;
        const cellU = (cosS * cpx - sinS * cpy) / (aspect * scale);
        const cellV = (sinS * cpx + cosS * cpy) / scale;
        const lnsX = refX * 0.35;
        const lnsY = refY * 0.35;
        const dvX = (u - cellU) * uDisp * 0.6;
        const dvY = (v - cellV) * uDisp * 0.6;
        gfSampleGLUV(src, w, h, cellU + lnsX + dvX, cellV + lnsY + dvY, rRgb);
        gfSampleGLUV(src, w, h, cellU + lnsX, cellV + lnsY, gRgb);
        gfSampleGLUV(src, w, h, cellU + lnsX - dvX, cellV + lnsY - dvY, bRgb);
        const body = smoothstep(0.15, 0.75, hgt);
        gfSampleGLUV(src, w, h, u + refX + dispX, v + refY + dispY, tmpRgb);
        const sr = tmpRgb[0] / 255;
        gfSampleGLUV(src, w, h, u + refX, v + refY, tmpRgb);
        const sg = tmpRgb[1] / 255;
        gfSampleGLUV(src, w, h, u + refX - dispX, v + refY - dispY, tmpRgb);
        const sb = tmpRgb[2] / 255;
        r = mix(sr, rRgb[0] / 255, body);
        g = mix(sg, gRgb[1] / 255, body);
        b = mix(sb, bRgb[2] / 255, body);
        const fcx = fract(px) - 0.5;
        const fcy = fract(py) - 0.5;
        const bevel = (0.06 - (fcx + fcy) * 0.06) * hgt * (0.3 + uReflect);
        const grout = mix(0.22, 1.0, smoothstep(0.0, 0.3, hgt));
        r = (r + bevel) * grout;
        g = (g + bevel) * grout;
        b = (b + bevel) * grout;
      } else {
        gfSampleGLUV(src, w, h, u + refX + dispX, v + refY + dispY, rRgb);
        gfSampleGLUV(src, w, h, u + refX, v + refY, gRgb);
        gfSampleGLUV(src, w, h, u + refX - dispX, v + refY - dispY, bRgb);
        r = rRgb[0] / 255;
        g = gRgb[1] / 255;
        b = bRgb[2] / 255;
      }

      const fres = Math.pow(1 - clamp01(nz), 3.0);
      const rvecY = -2 * nz * wny;
      const skyT = clamp01(rvecY * 0.5 + 0.5);
      const skyR = mix(clearGlass ? 0.55 : 0.42, clearGlass ? 0.99 : 0.97, skyT);
      const skyG = mix(clearGlass ? 0.55 : 0.5, clearGlass ? 0.99 : 0.99, skyT);
      const skyB = mix(clearGlass ? 0.55 : 0.62, clearGlass ? 0.99 : 1.0, skyT);
      const fresMix = fres * (0.3 + 0.45 * uReflect);
      r = mix(r, skyR, fresMix);
      g = mix(g, skyG, fresMix);
      b = mix(b, skyB, fresMix);

      const fringe = fres * uDisp * 0.25 * wnx;
      r = lgScreen(r, Math.max(fringe, 0)) - Math.max(-fringe, 0);
      b = lgScreen(b, Math.max(-fringe, 0)) - Math.max(fringe, 0);

      const tilt = 1 - nz * nz;
      const ndoth = Math.max(0, wnx * nhx + wny * nhy + nz * nhz);
      const sheen = Math.pow(ndoth, 6.0) * tilt * (0.12 + 0.3 * uReflect);
      r = lgScreen(r, (clearGlass ? 1.0 : 0.9) * sheen);
      g = lgScreen(g, (clearGlass ? 1.0 : 0.95) * sheen);
      b = lgScreen(b, 1.0 * sheen);

      const glint = Math.pow(ndoth, 110.0) * (clearGlass ? tilt : 1.0) * (0.5 + uReflect);
      r = clamp01(lgScreen(r, glint));
      g = clamp01(lgScreen(g, glint));
      b = clamp01(lgScreen(b, glint));

      if (uFrost > 0.001) {
        const a0 = gfHash21XY(x, fragY) * TAU;
        let fr = 0;
        let fg = 0;
        let fb = 0;
        let wsum = 0;
        for (let i = 0; i < 16; i++) {
          const fi = (i + 0.5) / 16;
          const ang = a0 + i * 2.39996323;
          const rad = Math.sqrt(fi) * frostRad;
          const wgt = 1 - fi * 0.5;
          gfSampleGLUV(src, w, h, u + refX + Math.cos(ang) * rad, v + refY + Math.sin(ang) * aspect * rad, tmpRgb);
          fr += (tmpRgb[0] / 255) * wgt;
          fg += (tmpRgb[1] / 255) * wgt;
          fb += (tmpRgb[2] / 255) * wgt;
          wsum += wgt;
        }
        let dr = fr / wsum;
        let dg = fg / wsum;
        let db = fb / wsum;
        const dLum = 0.299 * dr + 0.587 * dg + 0.114 * db;
        dr = mix(dr, dLum, uFrost * 0.28) + 0.05 * uFrost;
        dg = mix(dg, dLum, uFrost * 0.28) + 0.055 * uFrost;
        db = mix(db, dLum, uFrost * 0.28) + 0.065 * uFrost;
        const fMix = clamp01(uFrost * 1.3);
        r = mix(r, dr, fMix);
        g = mix(g, dg, fMix);
        b = mix(b, db, fMix);

        const gpx = (x + 0.5) * 0.34;
        const gpy = (fragY + 0.5) * 0.34;
        const ggx = lgFrostGrain(gpx + 0.7, gpy) - lgFrostGrain(gpx - 0.7, gpy);
        const ggy = lgFrostGrain(gpx, gpy + 0.7) - lgFrostGrain(gpx, gpy - 0.7);
        const gnLen = Math.hypot(-ggx, -ggy, 0.5) || 1;
        const gnx = -ggx / gnLen;
        const gny = -ggy / gnLen;
        const gnz = 0.5 / gnLen;
        const gdiff = clamp01(gnx * lx + gny * ly + gnz * lz);
        const gspec = Math.pow(Math.max(0, gnx * nhx + gny * nhy + gnz * nhz), 40.0);
        const gMul = mix(1, 0.7 + 0.58 * gdiff, uFrost);
        r = clamp01(lgScreen(r * gMul, gspec * uFrost * 0.55));
        g = clamp01(lgScreen(g * gMul, gspec * uFrost * 0.55));
        b = clamp01(lgScreen(b * gMul, gspec * uFrost * 0.55));
      }

      if (uFog > 0.001) {
        const fAmt = uFog * 0.8;
        r = mix(r, 0.95, fAmt);
        g = mix(g, 0.97, fAmt);
        b = mix(b, 1.0, fAmt);
      }

      const idx = (y * w + x) * 4;
      data[idx] = clampByte(r * 255);
      data[idx + 1] = clampByte(g * 255);
      data[idx + 2] = clampByte(b * 255);
    }
  }
}

export const liquidGlassEffect: EffectDescriptor<LiquidGlassParams> = {
  id: 'liquid_glass',
  name: 'Liquid Glass (12 Styles)',
  category: 'film',
  description: 'GlyphForge dielectric glass shader with 12 molded glass profiles, Snell dispersion & ground frost.',
  defaultParams: {
    style: 'hammered',
    scale: 38,
    refraction: 65,
    reflection: 55,
    dispersion: 35,
    frost: 0,
    fog: 0,
    depth: 100,
    splay: 100,
    reedWave: 0,
    angle: 0
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'style',
      label: 'Glass Profile',
      type: 'select',
      defaultValue: 'hammered',
      options: [
        { value: 'hammered', label: 'Hammered Voronoi' },
        { value: 'fluted', label: 'Fluted Cylindrical' },
        { value: 'diamond', label: 'Diamond Pyramid' },
        { value: 'liquid', label: 'Molten Liquid' },
        { value: 'pixel', label: 'Glass Pixels' },
        { value: 'ripple', label: 'Concentric Ripple' },
        { value: 'crackle', label: 'Ice Crackle' },
        { value: 'chevron', label: 'Chevron Prism' },
        { value: 'seedy', label: 'Seedy Bubbles' },
        { value: 'cross', label: 'Cross-Reeded' },
        { value: 'hexagon', label: 'Honeycomb Hex' },
        { value: 'jello', label: 'Jello Domes' }
      ]
    },
    { id: 'scale', label: 'Cell Scale', type: 'range', min: 0, max: 100, step: 1, defaultValue: 38, unit: '%' },
    { id: 'refraction', label: 'Refraction', type: 'range', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    { id: 'reflection', label: 'Reflection', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'dispersion', label: 'Dispersion', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'frost', label: 'Etched Frost', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'fog', label: 'Haze Fog', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'depth', label: 'Pane Depth', type: 'range', min: 20, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'splay', label: 'Jello Splay', type: 'range', min: 0, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'reedWave', label: 'Reed Wave', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'angle', label: 'Rotation Angle', type: 'range', min: -180, max: 180, step: 1, defaultValue: 0, unit: '°' }
  ],
  apply: applyLiquidGlass
};

// ============================================================================
// 2. Vitrine Wet Fluted Panes (Verbatim renderVitrine)
// ============================================================================
export interface VitrineParams {
  panel: number;
  seam: number;
  refract: number;
  flow: number;
  viscosity: number;
  sheen: number;
  lightAngle: number;
}

function vitrineHeight(uvX: number, uvY: number, asp: number, uPanel: number, uVisc: number): number {
  const gx = uvX * asp * uPanel;
  const fcx = fract(gx) * 2 - 1;
  const reed = Math.sqrt(Math.max(0, 1 - fcx * fcx));
  const rip = gfFbm5(uvX * asp * uVisc, uvY * uVisc);
  return reed * 0.55 + rip * 0.9;
}

export function applyVitrine(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: VitrineParams
): void {
  const src = new Uint8ClampedArray(data);
  const uPanel = 4 + 22 * clamp01(Number(params.panel ?? 45) / 100);
  const uSeam = clamp01(Number(params.seam ?? 55) / 100);
  const uRefract = clamp01(Number(params.refract ?? 50) / 100);
  const uFlow = clamp01(Number(params.flow ?? 55) / 100);
  const uViscosity = 2 + 7 * clamp01(Number(params.viscosity ?? 40) / 100);
  const uSheen = clamp01(Number(params.sheen ?? 60) / 100);
  const uLight = (Number(params.lightAngle ?? 135) * PI) / 180;

  const asp = w / Math.max(1, h);
  const lx = Math.cos(uLight);
  const ly = Math.sin(uLight);
  const lLen = Math.hypot(lx, ly, 0.7) || 1;
  const nlx = lx / lLen;
  const nly = ly / lLen;
  const nlz = 0.7 / lLen;
  const hx = nlx;
  const hy = nly;
  const hz = nlz + 1;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const nhx = hx / hLen;
  const nhy = hy / hLen;
  const nhz = hz / hLen;
  const bw = mix(0.045, 0.1, uSeam);
  const specExp = mix(12, 80, uSheen);
  const disp = uRefract * 0.004 + uFlow * 0.002;
  const ex = 1.5 / w;
  const ey = 1.5 / h;

  const h2: [number, number] = [0, 0];
  const rgb: [number, number, number] = [0, 0, 0];
  const gr: [number, number] = [0, 0];

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const gx = u * asp * uPanel;
      const gy = v * uPanel;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      const fx = gx - cx;
      const fy = gy - cy;

      const wpX = u * asp * uViscosity;
      const wpY = v * uViscosity;
      const nxFlow = gfFbm5(wpX, wpY);
      const nyFlow = gfFbm5(wpX * 1.7 + 5.2, wpY * 1.7 + 1.3);
      const flowX = (nxFlow - 0.5) * uFlow * 0.1;
      const flowY = (nyFlow - 0.5) * 0.3 * uFlow * 0.1;

      const fcx = fx * 2 - 1;
      const lens = fcx * Math.sqrt(Math.max(0, 1 - fcx * fcx));
      gfHash22(cx, cy, h2);
      const refrX = lens * uRefract * 0.05 + (h2[0] - 0.5) * uRefract * 0.018;
      const refrY = (h2[1] - 0.5) * uRefract * 0.018;

      const suvX = u + flowX + refrX;
      const suvY = v + flowY + refrY;
      const dLen = Math.hypot(flowX + refrX + 1e-5, flowY + refrY + 1e-5);
      const dvX = ((flowX + refrX + 1e-5) / dLen) * disp;
      const dvY = ((flowY + refrY + 1e-5) / dLen) * disp;

      gfSampleGLUV(src, w, h, suvX + dvX, suvY + dvY, rgb);
      let r = rgb[0] / 255;
      gfSampleGLUV(src, w, h, suvX, suvY, rgb);
      let g = rgb[1] / 255;
      gfSampleGLUV(src, w, h, suvX - dvX, suvY - dvY, rgb);
      let b = rgb[2] / 255;

      const edx = Math.min(fx, 1 - fx);
      const edy = Math.min(fy, 1 - fy);
      const vert = edx < edy;
      const t = clamp01((vert ? edx : edy) / bw);
      const inBar = 1 - smoothstep(0.82, 1.0, t);
      if (inBar > 0.001) {
        const dome = Math.sqrt(Math.max(0, 1 - t * t));
        const nmx = vert ? (fx < 0.5 ? 1 : -1) * t : 0;
        const nmy = !vert ? (fy < 0.5 ? 1 : -1) * t : 0;
        const bLen = Math.hypot(nmx * 1.6, nmy * 1.6, dome + 0.05) || 1;
        const bnx = (nmx * 1.6) / bLen;
        const bny = (nmy * 1.6) / bLen;
        const bnz = (dome + 0.05) / bLen;
        const lensU = suvX - bnx * (0.03 + uRefract * 0.04);
        const lensV = suvY - bny * (0.03 + uRefract * 0.04);
        gfSampleGLUV(src, w, h, lensU + dvX * 2, lensV + dvY * 2, rgb);
        let grc = rgb[0] / 255;
        gfSampleGLUV(src, w, h, lensU, lensV, rgb);
        let ggc = rgb[1] / 255;
        gfSampleGLUV(src, w, h, lensU - dvX * 2, lensV - dvY * 2, rgb);
        let gbc = rgb[2] / 255;
        const shade = mix(0.9, 1.05, dome);
        grc = mix(grc, grc * 0.88, 0.4) * shade;
        ggc = mix(ggc, ggc * 0.94, 0.4) * shade;
        gbc = mix(gbc, gbc * 1.07, 0.4) * shade;
        r = mix(r, grc, inBar);
        g = mix(g, ggc, inBar);
        b = mix(b, gbc, inBar);

        const crown = smoothstep(0.5, 0.0, t);
        const sb = Math.pow(Math.max(0, bnx * nhx + bny * nhy + bnz * nhz), 30.0);
        const fres = Math.pow(1 - dome, 2.0);
        const wAdd = crown * crown * inBar * (0.35 + 0.6 * uSheen) + sb * inBar * (0.5 + 0.9 * uSheen);
        const fMul = fres * inBar * (0.4 + 0.6 * uSheen);
        r += wAdd + 0.8 * fMul;
        g += wAdd + 0.9 * fMul;
        b += wAdd + 1.0 * fMul;
      }

      const hL = vitrineHeight(u - ex, v, asp, uPanel, uViscosity);
      const hR = vitrineHeight(u + ex, v, asp, uPanel, uViscosity);
      const hD = vitrineHeight(u, v - ey, asp, uPanel, uViscosity);
      const hU = vitrineHeight(u, v + ey, asp, uPanel, uViscosity);
      const wx = (hL - hR) * 3.0;
      const wy = (hD - hU) * 3.0;
      const wLen = Math.hypot(wx, wy, 1.0) || 1;
      const spec = Math.pow(Math.max(0, (wx / wLen) * nhx + (wy / wLen) * nhy + (1 / wLen) * nhz), specExp);
      const projS = (u - 0.5) * lx + (v - 0.5) * ly;
      const gleam = 0.5 + 0.5 * Math.sin(projS * 4.0);
      const sAdd = spec * (0.5 + 0.9 * uSheen);
      const gAdd = gleam * gleam * uSheen * 0.1;

      const idx = (y * w + x) * 4;
      data[idx] = clampByte((r + sAdd + 0.9 * gAdd) * 255);
      data[idx + 1] = clampByte((g + sAdd + 0.95 * gAdd) * 255);
      data[idx + 2] = clampByte((b + sAdd + 1.0 * gAdd) * 255);
    }
  }
  void gr;
}

export const vitrineEffect: EffectDescriptor<VitrineParams> = {
  id: 'vitrine',
  name: 'Vitrine Fluted Panes',
  category: 'film',
  description: 'GlyphForge architectural glass curtain with rounded mullions, wet flow warp & Fresnel sheen.',
  defaultParams: {
    panel: 45,
    seam: 55,
    refract: 50,
    flow: 55,
    viscosity: 40,
    sheen: 60,
    lightAngle: 135
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'panel', label: 'Panel Count', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45 },
    { id: 'seam', label: 'Mullion Width', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'refract', label: 'Reed Refraction', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'flow', label: 'Liquid Flow', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'viscosity', label: 'Viscosity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'sheen', label: 'Wet Sheen', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'lightAngle', label: 'Light Angle', type: 'range', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' }
  ],
  apply: applyVitrine
};

// ============================================================================
// 3. Shatter Radial Glass Fracture (Verbatim renderShatter)
// ============================================================================
export interface ShatterParams {
  focusX: number;
  focusY: number;
  cracks: number;
  spread: number;
  seam: number;
}

function shatterHash(seed: number): number {
  let e = (Math.imul(0x165667b1, seed | 0) + 0x27d4eb2f) >>> 0;
  e = Math.imul(e ^ (e >>> 13), 0x4bf19f61) >>> 0;
  return e / 0x100000000;
}

export function applyShatter(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ShatterParams
): void {
  const src = new Uint8ClampedArray(data);
  const fx = (Number(params.focusX ?? 50) / 100) * w;
  const fy = (Number(params.focusY ?? 42) / 100) * h;
  const cracksNorm = clamp01(Number(params.cracks ?? 45) / 100);
  const uWedges = Math.round(8 + 40 * cracksNorm);
  const uRings = Math.round(2 + 10 * cracksNorm);
  const spreadPx = (Number(params.spread ?? 30) / 100) * (0.03 * Math.min(w, h));
  const seamWidth = 1 + (Number(params.seam ?? 45) / 100) * 4;
  const maxD = Math.max(
    Math.hypot(fx, fy),
    Math.hypot(w - fx, fy),
    Math.hypot(fx, h - fy),
    Math.hypot(w - fx, h - fy)
  );
  const ringStep = maxD / (uRings + 0.5);
  const angStep = TAU / uWedges;

  for (let y = 0; y < h; y++) {
    const dy = y - fy;
    for (let x = 0; x < w; x++) {
      const dx = x - fx;
      const r = Math.sqrt(dx * dx + dy * dy) || 0.001;
      const theta = Math.atan2(dy, dx) + 0.15 * Math.sin(0.02 * r + 1.3);
      const wf = theta / angStep;
      const wi = Math.floor(wf);
      const wfrac = wf - wi;
      const rf = r / ringStep + 0.35 * Math.sin(3 * theta);
      const ri = Math.floor(rf);
      const rfrac = rf - ri;
      const shardSeed = 131 * wi + 17 * ri + 1000;
      const sx = Math.max(0, Math.min(w - 1, Math.trunc(x + (2 * shatterHash(shardSeed) - 1) * spreadPx)));
      const sy = Math.max(0, Math.min(h - 1, Math.trunc(y + (2 * shatterHash(shardSeed + 7) - 1) * spreadPx)));
      const sIdx = (sy * w + sx) * 4;
      const tint = 0.82 + 0.34 * shatterHash(shardSeed + 13);
      let cr = src[sIdx] * tint;
      let cg = src[sIdx + 1] * tint;
      let cb = src[sIdx + 2] * tint;

      const edgeAng = Math.min(wfrac, 1 - wfrac) * angStep * r;
      const edgeRad = Math.min(rfrac, 1 - rfrac) * ringStep;
      const edgeDist = edgeAng < edgeRad ? edgeAng : edgeRad;
      if (edgeDist < seamWidth) {
        const ratio = edgeDist / seamWidth;
        const mul = ratio < 0.4 ? 1 - 0.85 * (1 - ratio / 0.4) : 1 + 0.9 * (1 - (ratio - 0.4) / 0.6);
        cr *= mul;
        cg *= mul;
        cb *= mul;
      }

      const idx = (y * w + x) * 4;
      data[idx] = clampByte(cr);
      data[idx + 1] = clampByte(cg);
      data[idx + 2] = clampByte(cb);
    }
  }
}

export const shatterEffect: EffectDescriptor<ShatterParams> = {
  id: 'shatter',
  name: 'Shatter Impact Glass',
  category: 'film',
  description: 'GlyphForge radial impact fracture with displaced shards & beveled crack seams.',
  defaultParams: {
    focusX: 50,
    focusY: 42,
    cracks: 45,
    spread: 30,
    seam: 45
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'focusX', label: 'Impact X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'focusY', label: 'Impact Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
    { id: 'cracks', label: 'Crack Density', type: 'range', min: 5, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'spread', label: 'Shard Shift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'seam', label: 'Crack Seam Width', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' }
  ],
  apply: applyShatter
};

// ============================================================================
// 4. Lens Refract (Verbatim renderLens from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface LensRefractParams {
  bulge: number;
  dispersion: number;
  swirl: number;
  zoom: number;
}

export function applyLensRefract(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: LensRefractParams
): void {
  const src = new Uint8ClampedArray(data);
  const bulge = Number(params.bulge ?? 40) / 100;
  const dispersion = Number(params.dispersion ?? 30) / 100;
  const swirl = (Number(params.swirl ?? 0) / 100) * PI;
  const zoom = Math.max(0.1, 1 + Number(params.zoom ?? 0) / 100);
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.hypot(cx, cy) || 1;
  const expPow = 1 + bulge;

  const sampleIdx = (sx: number, sy: number): number => {
    const ix = Math.max(0, Math.min(w - 1, sx | 0));
    const iy = Math.max(0, Math.min(h - 1, sy | 0));
    return (iy * w + ix) * 4;
  };

  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const rNorm = Math.hypot(dx, dy) / maxR;
      const ang = Math.atan2(dy, dx) + swirl * rNorm * rNorm;
      const rw = (Math.pow(rNorm, expPow) / zoom) * maxR;
      const cosT = Math.cos(ang);
      const sinT = Math.sin(ang);
      const dShift = 0.06 * dispersion * rNorm;
      const iR = sampleIdx(cx + cosT * rw * (1 + dShift), cy + sinT * rw * (1 + dShift));
      const iG = sampleIdx(cx + cosT * rw, cy + sinT * rw);
      const iB = sampleIdx(cx + cosT * rw * (1 - dShift), cy + sinT * rw * (1 - dShift));
      const idx = (y * w + x) * 4;
      data[idx] = src[iR];
      data[idx + 1] = src[iG + 1];
      data[idx + 2] = src[iB + 2];
    }
  }
}

export const lensRefractEffect: EffectDescriptor<LensRefractParams> = {
  id: 'lens_refract',
  name: 'Fisheye Lens Warp',
  category: 'film',
  description: 'GlyphForge radial barrel/pincushion lens warp with rotational swirl & chromatic split.',
  defaultParams: {
    bulge: 40,
    dispersion: 30,
    swirl: 0,
    zoom: 0
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'bulge', label: 'Bulge / Pinch', type: 'range', min: -80, max: 150, step: 5, defaultValue: 40, unit: '%' },
    { id: 'dispersion', label: 'Dispersion', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'swirl', label: 'Swirl Twist', type: 'range', min: -100, max: 100, step: 5, defaultValue: 0, unit: '%' },
    { id: 'zoom', label: 'Optical Zoom', type: 'range', min: -50, max: 100, step: 5, defaultValue: 0, unit: '%' }
  ],
  apply: applyLensRefract
};
