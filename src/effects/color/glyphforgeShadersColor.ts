// Verbatim GlyphForge Shaders in Color Category:
// - Molten Liquid Metal (Domain-Warped FBM + 5 Metal Palettes + Ember Rim)
// - Blueprint Technical Drawing & Contact Cyanotype (Shader #42, 4 Themes)
// - Beacon Phosphor Rays & Glyph Stamp
import type { EffectDescriptor } from '../types';
import {
  PI,
  clamp01,
  clampByte,
  fract,
  gfBoxBlurFloat,
  gfFbm5,
  gfHash21XY,
  gfSampleBilinearPx,
  gfSampleGLUV,
  gfVNoiseXY,
  luma01,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

// ============================================================================
// 1. Molten Liquid Metal (Verbatim renderMolten from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface MoltenParams {
  palette: string;
  colorA: string;
  colorB: string;
  flow: number;
  viscosity: number;
  drip: number;
  sheen: number;
  relief: number;
  heat: number;
  grain: number;
  contrast: number;
  lightAngle: number;
}

const MOLTEN_PALETTES: Record<string, [string, string, string, string]> = {
  gold: ['#160a06', '#8a1e10', '#e8a01e', '#fff2c8'],
  copper: ['#0f0806', '#5e2410', '#c8712e', '#ffe0b0'],
  mercury: ['#0a0c10', '#3a4756', '#9fb0c0', '#ffffff'],
  obsidian: ['#050507', '#241a2e', '#7d6a8f', '#e8dcff'],
  crimson: ['#0c0304', '#5a0a12', '#d21f2a', '#ff9d86']
};

function mixRgb01(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function hex01(hex: string, fb: [number, number, number]): [number, number, number] {
  const [r, g, b] = parseHexRgb(hex, fb);
  return [r / 255, g / 255, b / 255];
}

export function applyMolten(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: MoltenParams
): void {
  const n = w * h;
  const palKey = String(params.palette ?? 'gold');
  let palA: [number, number, number];
  let palB: [number, number, number];
  let palC: [number, number, number];
  let palD: [number, number, number];

  if (palKey === 'custom') {
    palA = hex01(params.colorA || '#160a06', [22, 10, 6]);
    palD = hex01(params.colorB || '#fff2c8', [255, 242, 200]);
    palB = mixRgb01(palA, palD, 0.35);
    palC = mixRgb01(palA, palD, 0.72);
  } else {
    const raw = MOLTEN_PALETTES[palKey] ?? MOLTEN_PALETTES.gold;
    palA = hex01(raw[0], [22, 10, 6]);
    palB = hex01(raw[1], [138, 30, 16]);
    palC = hex01(raw[2], [232, 160, 30]);
    palD = hex01(raw[3], [255, 242, 200]);
  }

  const uFlow = clamp01(Number(params.flow ?? 55) / 100);
  const uVisc = 1.5 + 4.5 * clamp01(Number(params.viscosity ?? 45) / 100);
  const uDrip = clamp01(Number(params.drip ?? 45) / 100);
  const uSheen = clamp01(Number(params.sheen ?? 70) / 100);
  const uRelief = clamp01(Number(params.relief ?? 55) / 100);
  const uHeat = clamp01(Number(params.heat ?? 55) / 100);
  const uGrain = clamp01(Number(params.grain ?? 40) / 100);
  const uGamma = 0.6 + 1.8 * clamp01(Number(params.contrast ?? 55) / 100);
  const uLight = (Number(params.lightAngle ?? 135) * PI) / 180;

  const src = new Uint8ClampedArray(data);
  const asp = w / Math.max(1, h);
  const toneG = new Float32Array(n);
  const lumSrc = new Float32Array(n);
  const streakField = new Float32Array(n);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const i = y * w + x;
      const p0 = i * 4;
      lumSrc[i] = luma01(src[p0], src[p0 + 1], src[p0 + 2]);

      const px = u * asp * uVisc;
      const py = v * uVisc;
      const qx = gfFbm5(px, py);
      const qy = gfFbm5(px + 5.2, py + 1.3);
      const rx = gfFbm5(px + 3.5 * qx + 1.7, py + 3.5 * qy + 9.2);
      const ry = gfFbm5(px + 3.5 * qx + 8.3, py + 3.5 * qy + 2.8);
      const fx = rx - 0.5;
      const fy = ry - 0.5 - uDrip * (rx * 0.6 + 0.2);
      const wu = u + (fx / asp) * (uFlow * 0.5);
      const wv = v + fy * (uFlow * 0.5);

      gfSampleGLUV(src, w, h, wu, wv, rgb);
      const lum = clamp01(luma01(rgb[0], rgb[1], rgb[2]));
      toneG[i] = Math.pow(lum, uGamma);
      streakField[i] = 0.5 + 0.5 * Math.sin((wu + wv) * h * 0.09 + (wv - v) * 40.0);
    }
  }

  const reliefZ = 900.0 / mix(0.4, 3.0, uRelief);
  const lx = Math.cos(uLight);
  const ly = Math.sin(uLight);
  const lLen = Math.hypot(lx, ly, 0.75) || 1;
  const nlx = lx / lLen;
  const nly = ly / lLen;
  const nlz = 0.75 / lLen;
  const hVecX = nlx;
  const hVecY = nly;
  const hVecZ = nlz + 1;
  const hLen = Math.hypot(hVecX, hVecY, hVecZ) || 1;
  const nhx = hVecX / hLen;
  const nhy = hVecY / hLen;
  const nhz = hVecZ / hLen;
  const specPow = mix(8.0, 90.0, uSheen);
  const meanScale = (w + h) * 0.5;

  const emberR = mix(palB[0], palD[0], 0.35) * 1.6;
  const emberG = mix(palB[1], palD[1], 0.35) * 1.6;
  const emberB = mix(palB[2], palD[2], 0.35) * 1.6;
  const specColR = mix(1.0, palD[0], 0.35);
  const specColG = mix(1.0, palD[1], 0.35);
  const specColB = mix(1.0, palD[2], 0.35);

  const metalRamp = (t: number): [number, number, number] => {
    const c = clamp01(t);
    if (c < 0.4) return mixRgb01(palA, palB, c / 0.4);
    if (c < 0.75) return mixRgb01(palB, palC, (c - 0.4) / 0.35);
    return mixRgb01(palC, palD, (c - 0.75) / 0.25);
  };

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const fragY = h - 1 - y;
    const yD = y < h - 1 ? y + 1 : h - 1;
    const yU = y > 0 ? y - 1 : 0;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const xL = x > 0 ? x - 1 : 0;
      const xR = x < w - 1 ? x + 1 : w - 1;
      const i = y * w + x;
      const tg = toneG[i];

      const dtdx = (toneG[y * w + xR] - toneG[y * w + xL]) * 0.5 * w;
      const dtdy = (toneG[yU * w + x] - toneG[yD * w + x]) * 0.5 * h;
      const nLen = Math.hypot(-dtdx, -dtdy, reliefZ) || 1;
      const nx = -dtdx / nLen;
      const ny = -dtdy / nLen;
      const nz = reliefZ / nLen;

      const ndl = Math.max(0, nx * nlx + ny * nly + nz * nlz);
      const spec = Math.pow(Math.max(0, nx * nhx + ny * nhy + nz * nhz), specPow);
      const proj = (u - 0.5) * lx + (v - 0.5) * ly;
      const sweep = 0.5 + 0.5 * Math.sin(proj * 3.2);
      const macro = sweep * sweep;

      const metalT = tg * 0.82 + ndl * 0.14 * uRelief + macro * 0.16 * uSheen;
      let [cr, cg, cb] = metalRamp(metalT);

      const specAmp = (0.55 + 0.45 * macro) * (0.35 + 0.9 * uSheen) * spec;
      cr += specColR * specAmp;
      cg += specColG * specAmp;
      cb += specColB * specAmp;

      const lsX = (lumSrc[y * w + xR] - lumSrc[y * w + xL]) * 0.5;
      const lsY = (lumSrc[yU * w + x] - lumSrc[yD * w + x]) * 0.5;
      const edge = Math.hypot(lsX, lsY) * meanScale;
      const rim = Math.pow(clamp01(edge * 0.08), 0.7) * uHeat * (0.5 + 0.5 * tg);
      cr += emberR * rim;
      cg += emberG * rim;
      cb += emberB * rim;

      const strMul = 1 - 0.05 * uSheen + 0.05 * uSheen * streakField[i];
      const gRand = gfHash21XY(x + 0.5, fragY + 0.5);
      const grainMul = 1 + (gRand - 0.5) * uGrain * (0.35 + 0.65 * tg) * 0.9;
      const idx = i * 4;
      data[idx] = clampByte(cr * strMul * grainMul * 255);
      data[idx + 1] = clampByte(cg * strMul * grainMul * 255);
      data[idx + 2] = clampByte(cb * strMul * grainMul * 255);
    }
  }
}

export const moltenEffect: EffectDescriptor<MoltenParams> = {
  id: 'molten',
  name: 'Molten Liquid Metal',
  category: 'color',
  description: 'GlyphForge domain-warped liquid metal chrome with gravity drip & glowing ember rims.',
  defaultParams: {
    palette: 'gold',
    colorA: '#160a06',
    colorB: '#fff2c8',
    flow: 55,
    viscosity: 45,
    drip: 45,
    sheen: 70,
    relief: 55,
    heat: 55,
    grain: 40,
    contrast: 55,
    lightAngle: 135
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'palette',
      label: 'Alloy Palette',
      type: 'select',
      defaultValue: 'gold',
      options: [
        { value: 'gold', label: 'Molten Gold' },
        { value: 'copper', label: 'Copper Forge' },
        { value: 'mercury', label: 'Liquid Mercury' },
        { value: 'obsidian', label: 'Obsidian Chrome' },
        { value: 'crimson', label: 'Crimson Magma' },
        { value: 'custom', label: 'Custom Two-Stop' }
      ]
    },
    { id: 'colorA', label: 'Custom Shadow Metal', type: 'color', defaultValue: '#160a06' },
    { id: 'colorB', label: 'Custom Highlight Tip', type: 'color', defaultValue: '#fff2c8' },
    { id: 'flow', label: 'Domain Flow', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'viscosity', label: 'Viscosity Scale', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'drip', label: 'Gravity Drip', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'sheen', label: 'Metallic Sheen', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'relief', label: 'Relief Depth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'heat', label: 'Ember Rim Heat', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'grain', label: 'Foundry Grain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'contrast', label: 'Gamma Curve', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'lightAngle', label: 'Key Light Angle', type: 'range', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' }
  ],
  apply: applyMolten
};

// ============================================================================
// 2. Blueprint & Cyanotype Technical Drawing (Verbatim Shader #42)
// ============================================================================
export interface BlueprintGfParams {
  theme: string;
  sensitivity: number;
  thickness: number;
  speckle: number;
  grid: number;
  invert: boolean;
}

const BP_THEME_MAP: Record<string, number> = {
  cyanotype: 0,
  draft: 1,
  dark: 2,
  light: 3
};

function bpEdgeAt(lumPlane: Float32Array, w: number, h: number, cx: number, cy: number, step: number): [number, number] {
  const sAt = (ox: number, oy: number): number => {
    const sx = Math.max(0, Math.min(w - 1, cx + ox * step));
    const sy = Math.max(0, Math.min(h - 1, cy + oy * step));
    return lumPlane[sy * w + sx];
  };
  const L = new Float32Array(25);
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      L[(y + 2) * 5 + (x + 2)] = sAt(x, y);
    }
  }
  const lat = (x: number, y: number): number => L[(y + 2) * 5 + (x + 2)];
  const blurAt = (ox: number, oy: number): number =>
    (lat(ox - 1, oy - 1) + 2 * lat(ox, oy - 1) + lat(ox + 1, oy - 1) +
      2 * lat(ox - 1, oy) + 4 * lat(ox, oy) + 2 * lat(ox + 1, oy) +
      lat(ox - 1, oy + 1) + 2 * lat(ox, oy + 1) + lat(ox + 1, oy + 1)) / 16.0;
  const gradMagAt = (ox: number, oy: number): number => {
    const tl = lat(ox - 1, oy - 1), tc = lat(ox, oy - 1), tr = lat(ox + 1, oy - 1);
    const cl = lat(ox - 1, oy), cr = lat(ox + 1, oy);
    const bl = lat(ox - 1, oy + 1), bc = lat(ox, oy + 1), br = lat(ox + 1, oy + 1);
    const gx = (tr + 2 * cr + br - (tl + 2 * cl + bl)) * 0.25;
    const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 0.25;
    return Math.hypot(gx, gy);
  };

  const gx = (blurAt(1, -1) + 2 * blurAt(1, 0) + blurAt(1, 1) - (blurAt(-1, -1) + 2 * blurAt(-1, 0) + blurAt(-1, 1))) * 0.25;
  const gy = (blurAt(-1, 1) + 2 * blurAt(0, 1) + blurAt(1, 1) - (blurAt(-1, -1) + 2 * blurAt(0, -1) + blurAt(1, -1))) * 0.25;
  const mag = Math.hypot(gx, gy);
  const norm = 0.55 + 0.45 * blurAt(0, 0);
  const mCtr = gradMagAt(0, 0);
  let dx = mag > 1e-5 ? gx / mag : 0;
  let dy = mag > 1e-5 ? gy / mag : 0;
  const dMax = Math.max(Math.abs(dx), Math.abs(dy), 1e-5);
  dx /= dMax;
  dy /= dMax;
  const ix = Math.round(Math.max(-1, Math.min(1, dx)));
  const iy = Math.round(Math.max(-1, Math.min(1, dy)));
  const mFwd = gradMagAt(ix, iy);
  const mBck = gradMagAt(-ix, -iy);
  const ridge = mix(0.35, 1.0, smoothstep(-0.02, 0.015, mCtr - Math.max(mFwd, mBck)));
  const nb = Math.max(gradMagAt(1, 0), gradMagAt(-1, 0), gradMagAt(0, 1), gradMagAt(0, -1));
  return [(mag * ridge) / norm, nb / norm];
}

export function applyBlueprintGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: BlueprintGfParams
): void {
  const n = w * h;
  const themeId = BP_THEME_MAP[String(params.theme ?? 'cyanotype')] ?? 0;
  const sens = clamp01(Number(params.sensitivity ?? 55) / 100);
  const thick = clamp01(Number(params.thickness ?? 35) / 100);
  const speckle = clamp01(Number(params.speckle ?? 40) / 100);
  const gridAmt = clamp01(Number(params.grid ?? 35) / 100);
  const invert = Boolean(params.invert);

  const lumFine = new Float32Array(n);
  const lumCoarse = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let v = luma01(data[p], data[p + 1], data[p + 2]);
    if (invert) v = 1 - v;
    lumFine[i] = v;
    lumCoarse[i] = v;
  }
  gfBoxBlurFloat(lumCoarse, w, h, 2);

  const edgeThresh = mix(0.085, 0.006, Math.pow(sens, 0.6));
  const band = edgeThresh * 0.55 + 0.004;
  const isPhoto = themeId === 0;

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const pyGrid = v * h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const pxGrid = u * w;
      const i = y * w + x;
      const cc = lumFine[i];

      const [efX, efY] = bpEdgeAt(lumFine, w, h, x, y, 1);
      const [ecX, ecY] = bpEdgeAt(lumCoarse, w, h, x, y, 3);
      const edgeC = Math.max(efX, ecX * 0.45);
      const edgeNb = Math.max(efY, ecY * 0.45);

      let lineWeight = smoothstep(edgeThresh, edgeThresh + band, edgeC);
      if (thick > 0.01) {
        const lineN = smoothstep(edgeThresh, edgeThresh + band, edgeNb);
        lineWeight = mix(lineWeight, Math.max(lineWeight, lineN), thick);
      }
      lineWeight = clamp01(lineWeight);

      let bgR = 0;
      let bgG = 0;
      let bgB = 0;
      let lnR = 0;
      let lnG = 0;
      let lnB = 0;

      if (isPhoto) {
        let t = Math.pow(clamp01(cc), invert ? 1.0 : 0.55);
        t = smoothstep(0.06, 0.95, t);
        t = mix(t, t * t * (3 - 2 * t), 0.5);
        const deep: [number, number, number] = [0.055, 0.105, 0.36];
        const mid: [number, number, number] = [0.17, 0.27, 0.66];
        const paper: [number, number, number] = [0.6, 0.68, 0.88];
        if (t < 0.5) {
          bgR = mix(deep[0], mid[0], t * 2);
          bgG = mix(deep[1], mid[1], t * 2);
          bgB = mix(deep[2], mid[2], t * 2);
        } else {
          bgR = mix(mid[0], paper[0], (t - 0.5) * 2);
          bgG = mix(mid[1], paper[1], (t - 0.5) * 2);
          bgB = mix(mid[2], paper[2], (t - 0.5) * 2);
        }
        lnR = deep[0] * 0.72;
        lnG = deep[1] * 0.72;
        lnB = deep[2] * 0.72;
      } else {
        if (themeId === 1) {
          bgR = 0.2; bgG = 0.25; bgB = 0.35;
          lnR = 0.9; lnG = 0.9; lnB = 0.85;
        } else if (themeId === 2) {
          bgR = 0.02; bgG = 0.05; bgB = 0.1;
          lnR = 0.1; lnG = 0.7; lnB = 1.0;
        } else {
          bgR = 0.95; bgG = 0.95; bgB = 0.95;
          lnR = 0.05; lnG = 0.2; lnB = 0.6;
        }
        if (invert) {
          const sr = bgR; const sg = bgG; const sb = bgB;
          bgR = lnR; bgG = lnG; bgB = lnB;
          lnR = sr; lnG = sg; lnB = sb;
        }
      }

      const hFine = gfHash21XY(pxGrid, pyGrid);
      let grainBg = (hFine - 0.5) * 0.3 * speckle;
      let grainLine = (hFine - 0.5) * 0.8 * speckle;
      if (isPhoto) {
        const clump = gfHash21XY(Math.floor(pxGrid * 0.5) + 7.3, Math.floor(pyGrid * 0.5) + 7.3);
        const mottle = gfVNoiseXY(u * 9, v * 9) - 0.5;
        const tone = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
        grainBg = ((hFine - 0.5) * 0.62 + (clump - 0.5) * 0.38) * 0.55 * speckle * (0.35 + 0.85 * tone) + mottle * 0.14 * speckle;
        grainLine = grainBg;
      }

      bgR = clamp01(bgR + grainBg);
      bgG = clamp01(bgG + grainBg);
      bgB = clamp01(bgB + grainBg);

      let grid = 0;
      if (gridAmt > 0) {
        const gmx = fract(pxGrid / 100);
        const gmy = fract(pyGrid / 100);
        const major = (gmx >= 0.98 ? 1 : 0) + (gmy >= 0.98 ? 1 : 0);
        const gsx = fract(pxGrid / 20);
        const gsy = fract(pyGrid / 20);
        const minor = (gsx >= 0.95 ? 1 : 0) + (gsy >= 0.95 ? 1 : 0);
        grid = clamp01(major * 0.6 + minor * 0.2) * gridAmt;
      }

      const gridMix = grid * (isPhoto ? 0.14 : 0.3);
      let cr = mix(bgR, lnR, gridMix);
      let cg = mix(bgG, lnG, gridMix);
      let cb = mix(bgB, lnB, gridMix);

      const markAmt = lineWeight * (isPhoto ? 0.4 : 1.0);
      cr = mix(cr, clamp01(lnR + grainLine), markAmt);
      cg = mix(cg, clamp01(lnG + grainLine), markAmt);
      cb = mix(cb, clamp01(lnB + grainLine), markAmt);

      const p = i * 4;
      data[p] = clampByte(cr * 255);
      data[p + 1] = clampByte(cg * 255);
      data[p + 2] = clampByte(cb * 255);
    }
  }
}

export const blueprintGfEffect: EffectDescriptor<BlueprintGfParams> = {
  id: 'blueprint_gf',
  name: 'Blueprint CAD & Cyanotype',
  category: 'color',
  description: 'GlyphForge dual-scale NMS edge contours with Prussian cyanotype, drafting sheet & neon dark modes.',
  defaultParams: {
    theme: 'cyanotype',
    sensitivity: 55,
    thickness: 35,
    speckle: 40,
    grid: 35,
    invert: false
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'theme',
      label: 'Sheet Theme',
      type: 'select',
      defaultValue: 'cyanotype',
      options: [
        { value: 'cyanotype', label: 'Cyanotype Photo' },
        { value: 'draft', label: 'Drafting Slate' },
        { value: 'dark', label: 'Neon Technical Dark' },
        { value: 'light', label: 'Light Architectural' }
      ]
    },
    { id: 'sensitivity', label: 'Line Sensitivity', type: 'range', min: 5, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'thickness', label: 'Line Weight', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'speckle', label: 'Paper Speckle', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'grid', label: 'Drafting Grid', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'invert', label: 'Invert Mapping', type: 'boolean', defaultValue: false }
  ],
  apply: applyBlueprintGf
};

// ============================================================================
// 3. Beacon Phosphor Streaks & Glyphs (Verbatim pure-CPU renderBeacon)
// ============================================================================
export interface BeaconParams {
  scale: number;
  bloomIntensity: number;
  bloomRadius: number;
  bloomOpacity: number;
  decay: number;
  angle: number;
  autoDirection: boolean;
  colorMode: string;
  spacing: number;
}

// 5x7 glyphs for ["■", "8", "X", "*", "+", "·"]
const BEACON_GLYPHS: number[][] = [
  [0x1f, 0x1f, 0x1f, 0x1f, 0x1f, 0x1f, 0x1f], // ■
  [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e], // 8
  [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11], // X
  [0x04, 0x15, 0x0e, 0x1f, 0x0e, 0x15, 0x04], // *
  [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00], // +
  [0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]  // ·
];

export function applyBeacon(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: BeaconParams
): void {
  const cell = Math.max(4, Math.round((4 + (Number(params.scale ?? 8) / 100) * 24) * 1.4));
  const bInt = clamp01(Number(params.bloomIntensity ?? 45) / 100);
  const bRad = clamp01(Number(params.bloomRadius ?? 0) / 100);
  const bOpa = clamp01(Number(params.bloomOpacity ?? 14) / 100);
  const hasBloom = bInt > 0.001 && bOpa > 0.001;
  const gain = 0.5 + 1.4 * bInt;
  const decay = Math.max(4, (Number(params.decay ?? 36) / 100) * 40 + 4);
  const colorMode = String(params.colorMode ?? 'source');
  const autoDir = Boolean(params.autoDirection ?? false);
  let angle = Number(params.angle ?? 0);
  const glyphScale = 1.12 - (Number(params.spacing ?? 0) / 100) * 0.52;

  const gw = Math.max(1, Math.ceil(w / cell));
  const gh = Math.max(1, Math.ceil(h / cell));
  const gn = gw * gh;

  const gR = new Float32Array(gn);
  const gG = new Float32Array(gn);
  const gB = new Float32Array(gn);
  const gL = new Float32Array(gn);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let cy = 0; cy < gh; cy++) {
    const sy = Math.min(h - 1, cy * cell + cell * 0.5);
    for (let cx = 0; cx < gw; cx++) {
      const sx = Math.min(w - 1, cx * cell + cell * 0.5);
      gfSampleBilinearPx(data, w, h, sx, sy, rgb);
      const i = cy * gw + cx;
      gR[i] = rgb[0];
      gG[i] = rgb[1];
      gB[i] = rgb[2];
      gL[i] = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    }
  }

  if (autoDir) {
    let tx = 0;
    let ty = 0;
    for (let cy = 1; cy < gh - 1; cy++) {
      for (let cx = 1; cx < gw - 1; cx++) {
        const i = cy * gw + cx;
        tx += -(gL[i + 1] - gL[i - 1]) * gL[i];
        ty += -(gL[i + gw] - gL[i - gw]) * gL[i];
      }
    }
    if (tx !== 0 || ty !== 0) {
      angle = (Math.atan2(ty, tx) * 180) / PI;
    }
  }

  const rad = (angle * PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);

  const outR = new Float32Array(w * h);
  const outG = new Float32Array(w * h);
  const outB = new Float32Array(w * h);

  if (hasBloom) {
    const steps = Math.round(decay);
    const sR = new Float32Array(gn);
    const sG = new Float32Array(gn);
    const sB = new Float32Array(gn);
    for (let cy = 0; cy < gh; cy++) {
      for (let cx = 0; cx < gw; cx++) {
        let ar = 0;
        let ag = 0;
        let ab = 0;
        for (let k = 0; k < steps; k++) {
          const sx = Math.round(cx - dx * k);
          const sy = Math.round(cy - dy * k);
          if (sx < 0 || sy < 0 || sx >= gw || sy >= gh) break;
          const si = sy * gw + sx;
          const wt = Math.pow(gL[si], 2.2) * Math.exp(-k / (0.5 * decay));
          ar += gR[si] * wt;
          ag += gG[si] * wt;
          ab += gB[si] * wt;
        }
        const i = cy * gw + cx;
        const selfWt = 0.6 * Math.pow(gL[i], 2.2);
        const rr = (ar + gR[i] * selfWt) * gain;
        const rg = (ag + gG[i] * selfWt) * gain;
        const rb = (ab + gB[i] * selfWt) * gain;
        sR[i] = (235 * rr) / (rr + 210);
        sG[i] = (235 * rg) / (rg + 210);
        sB[i] = (235 * rb) / (rb + 210);
      }
    }

    const b1R = new Float32Array(sR);
    const b1G = new Float32Array(sG);
    const b1B = new Float32Array(sB);
    const rLow = Math.max(1, Math.round(0.35 + 1.4 * bRad));
    gfBoxBlurFloat(b1R, gw, gh, rLow);
    gfBoxBlurFloat(b1G, gw, gh, rLow);
    gfBoxBlurFloat(b1B, gw, gh, rLow);

    const b2R = new Float32Array(sR);
    const b2G = new Float32Array(sG);
    const b2B = new Float32Array(sB);
    const rHigh = Math.max(1, Math.round(0.8 + 11 * bRad));
    gfBoxBlurFloat(b2R, gw, gh, rHigh);
    gfBoxBlurFloat(b2G, gw, gh, rHigh);
    gfBoxBlurFloat(b2B, gw, gh, rHigh);

    const a1 = 0.8 * bOpa;
    const a2 = bOpa * Math.min(1, 0.25 + 1.1 * bInt);
    for (let y = 0; y < h; y++) {
      const gy = (y / h) * (gh - 1);
      const y0 = Math.min(gh - 1, gy | 0);
      const y1 = Math.min(gh - 1, y0 + 1);
      const wy = gy - y0;
      for (let x = 0; x < w; x++) {
        const gx = (x / w) * (gw - 1);
        const x0 = Math.min(gw - 1, gx | 0);
        const x1 = Math.min(gw - 1, x0 + 1);
        const wx = gx - x0;
        const w00 = (1 - wx) * (1 - wy);
        const w10 = wx * (1 - wy);
        const w01 = (1 - wx) * wy;
        const w11 = wx * wy;
        const i00 = y0 * gw + x0;
        const i10 = y0 * gw + x1;
        const i01 = y1 * gw + x0;
        const i11 = y1 * gw + x1;
        const p = y * w + x;
        outR[p] = (b1R[i00] * w00 + b1R[i10] * w10 + b1R[i01] * w01 + b1R[i11] * w11) * a1 +
          (b2R[i00] * w00 + b2R[i10] * w10 + b2R[i01] * w01 + b2R[i11] * w11) * a2;
        outG[p] = (b1G[i00] * w00 + b1G[i10] * w10 + b1G[i01] * w01 + b1G[i11] * w11) * a1 +
          (b2G[i00] * w00 + b2G[i10] * w10 + b2G[i01] * w01 + b2G[i11] * w11) * a2;
        outB[p] = (b1B[i00] * w00 + b1B[i10] * w10 + b1B[i01] * w01 + b1B[i11] * w11) * a1 +
          (b2B[i00] * w00 + b2B[i10] * w10 + b2B[i01] * w01 + b2B[i11] * w11) * a2;
      }
    }
  }

  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const i = cy * gw + cx;
      const lum = gL[i];
      if (lum < 0.06) continue;
      const glyphIdx = Math.min(BEACON_GLYPHS.length - 1, Math.floor((1 - lum) * BEACON_GLYPHS.length));
      const mask = BEACON_GLYPHS[glyphIdx];
      let cr = gR[i];
      let cg = gG[i];
      let cb = gB[i];
      if (colorMode === 'white') {
        cr = 255; cg = 255; cb = 255;
      } else {
        const boost = 1 + (0.5 + 0.7 * lum);
        cr = Math.min(255, cr * boost);
        cg = Math.min(255, cg * boost);
        cb = Math.min(255, cb * boost);
        if (lum > 0.82) {
          const t = (lum - 0.82) / 0.18;
          cr += (255 - cr) * t;
          cg += (255 - cg) * t;
          cb += (255 - cb) * t;
        }
      }

      const drawW = Math.max(3, Math.round(cell * glyphScale * 0.72));
      const drawH = Math.max(4, Math.round(cell * glyphScale * 0.92));
      const x0 = Math.round(cx * cell + (cell - drawW) * 0.5);
      const y0 = Math.round(cy * cell + (cell - drawH) * 0.5);
      for (let py = 0; py < drawH; py++) {
        const yy = y0 + py;
        if (yy < 0 || yy >= h) continue;
        const rowBits = mask[Math.min(6, ((py * 7) / drawH) | 0)];
        for (let px = 0; px < drawW; px++) {
          const xx = x0 + px;
          if (xx < 0 || xx >= w) continue;
          const colBit = 4 - Math.min(4, ((px * 5) / drawW) | 0);
          if ((rowBits >> colBit) & 1) {
            const p = yy * w + xx;
            outR[p] = cr;
            outG[p] = cg;
            outB[p] = cb;
          }
        }
      }
    }
  }

  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    data[p] = clampByte(outR[i]);
    data[p + 1] = clampByte(outG[i]);
    data[p + 2] = clampByte(outB[i]);
  }
}

export const beaconEffect: EffectDescriptor<BeaconParams> = {
  id: 'beacon',
  name: 'Beacon Streak Matrix',
  category: 'color',
  description: 'GlyphForge exponential highlight trails with luminous phosphor glyph matrix.',
  defaultParams: {
    scale: 8,
    bloomIntensity: 45,
    bloomRadius: 20,
    bloomOpacity: 24,
    decay: 36,
    angle: 0,
    autoDirection: false,
    colorMode: 'source',
    spacing: 0
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'scale', label: 'Cell Size', type: 'range', min: 2, max: 40, step: 1, defaultValue: 8 },
    { id: 'bloomIntensity', label: 'Ray Intensity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'bloomRadius', label: 'Ray Softness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'bloomOpacity', label: 'Ray Opacity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 24, unit: '%' },
    { id: 'decay', label: 'Streak Length', type: 'range', min: 5, max: 100, step: 1, defaultValue: 36, unit: '%' },
    { id: 'angle', label: 'Ray Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' },
    { id: 'autoDirection', label: 'Auto Flow Direction', type: 'boolean', defaultValue: false },
    {
      id: 'colorMode',
      label: 'Glyph Color',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Source Phosphor' },
        { value: 'white', label: 'Monochrome White' }
      ]
    },
    { id: 'spacing', label: 'Glyph Tightness', type: 'range', min: 0, max: 80, step: 1, defaultValue: 0, unit: '%' }
  ],
  apply: applyBeacon
};
