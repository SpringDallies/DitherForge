// Verbatim GlyphForge CRT & Tech Wireframe Effects:
// - CRT Phosphor Monitor (Shader #31: Aperture Grille / Slot Mask / Shadow Dots + Bloom Halo + Barrel Warp)
// - Scanline Drift & Bloom (renderScanline)
// - Neon Grid 3D Luminance Mesh (renderNeonGrid CPU wireframe rasterizer)
// - Schematic 3D Edge Constellation (renderSchematic CPU node-link rasterizer)
import type { EffectDescriptor } from '../types';
import {
  PI,
  TAU,
  clamp01,
  clampByte,
  fract,
  gfBoxBlurFloat,
  gfHash21XY,
  gfSampleGLUV,
  luma01,
  mix,
  parseHexRgb,
  smoothstep
} from '../glyphforgeMath';

// Helper: additive alpha-blended Wu/thick line segment into Float32 RGB planes
function addLineRgb(
  rBuf: Float32Array,
  gBuf: Float32Array,
  bBuf: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cr: number,
  cg: number,
  cb: number,
  alpha: number,
  thickness: number
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
  const rad = Math.max(0, (thickness - 1) * 0.5);
  const ir = Math.ceil(rad);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = x0 + dx * t;
    const py = y0 + dy * t;
    const ix = Math.round(px);
    const iy = Math.round(py);
    for (let oy = -ir; oy <= ir; oy++) {
      const yy = iy + oy;
      if (yy < 0 || yy >= h) continue;
      for (let ox = -ir; ox <= ir; ox++) {
        const xx = ix + ox;
        if (xx < 0 || xx >= w) continue;
        const d = ir === 0 ? 1 : Math.max(0, 1 - Math.hypot(ox, oy) / (rad + 0.6));
        if (d <= 0) continue;
        const a = alpha * d;
        const idx = yy * w + xx;
        rBuf[idx] += cr * a;
        gBuf[idx] += cg * a;
        bBuf[idx] += cb * a;
      }
    }
  }
}

function addDiscRgb(
  rBuf: Float32Array,
  gBuf: Float32Array,
  bBuf: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  cr: number,
  cg: number,
  cb: number,
  alpha: number
): void {
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(w - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(h - 1, Math.ceil(cy + radius));
  const invR = 1 / Math.max(0.5, radius);
  for (let yy = minY; yy <= maxY; yy++) {
    const dy = yy - cy;
    for (let xx = minX; xx <= maxX; xx++) {
      const dist = Math.hypot(xx - cx, dy) * invR;
      if (dist >= 1) continue;
      const a = alpha * smoothstep(1.0, 0.25, dist);
      const idx = yy * w + xx;
      rBuf[idx] += cr * a;
      gBuf[idx] += cg * a;
      bBuf[idx] += cb * a;
    }
  }
}

// ============================================================================
// 1. CRT Phosphor Tube Monitor (Verbatim Shader #31)
// ============================================================================
export interface CrtScreenParams {
  mask: string;
  palette: string;
  pitch: number;
  scanlines: number;
  glow: number;
  curvature: number;
  vignette: number;
  noise: number;
  aberration: number;
  intensity: number;
  hue: number;
}

const CRT_MASK_MAP: Record<string, number> = { grille: 0, slot: 1, dots: 2 };
const CRT_PAL_MAP: Record<string, number> = { phosphor: 0, amber: 1, ice: 2, magenta: 3, vapor: 4, rgb: 5 };

function crtShadowInk(id: number): [number, number, number] {
  if (id < 0.5) return [0.004, 0.075, 0.035];
  if (id < 1.5) return [0.085, 0.028, 0.0];
  if (id < 2.5) return [0.0, 0.045, 0.1];
  if (id < 3.5) return [0.075, 0.0, 0.09];
  return [0.1, 0.0, 0.22];
}

function crtHighlight(id: number): [number, number, number] {
  if (id < 0.5) return [0.55, 1.0, 0.78];
  if (id < 1.5) return [1.0, 0.72, 0.24];
  if (id < 2.5) return [0.62, 0.9, 1.0];
  if (id < 3.5) return [1.0, 0.48, 0.88];
  return [0.42, 1.0, 0.93];
}

function crtHueShift(r: number, g: number, b: number, hueRad: number): [number, number, number] {
  if (Math.abs(hueRad) <= 0.001) return [r, g, b];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  if (d <= 1e-6) return [r, g, b];
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = fract(h / 6 + hueRad / TAU);
  const s = mx > 0 ? d / mx : 0;
  const kr = Math.abs(fract(h + 0.0) * 6 - 3);
  const kg = Math.abs(fract(h + 2 / 3) * 6 - 3);
  const kb = Math.abs(fract(h + 1 / 3) * 6 - 3);
  return [
    mx * mix(1, clamp01(kr - 1), s),
    mx * mix(1, clamp01(kg - 1), s),
    mx * mix(1, clamp01(kb - 1), s)
  ];
}

export function applyCrtScreen(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: CrtScreenParams
): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const uMask = CRT_MASK_MAP[String(params.mask ?? 'dots')] ?? 2;
  const uPal = CRT_PAL_MAP[String(params.palette ?? 'rgb')] ?? 5;
  const pNorm = clamp01(Number(params.pitch ?? 30) / 100);
  const pitch = Math.max(2, 2.5 + 9.5 * pNorm + pNorm * pNorm * pNorm * 22);
  const rowPitch = pitch * 1.3;
  const uScan = clamp01(Number(params.scanlines ?? 30) / 100);
  const uGlow = Number(params.glow ?? 60);
  const uCurve = clamp01(Number(params.curvature ?? 25) / 100);
  const uVig = clamp01(Number(params.vignette ?? 45) / 100);
  const uNoise = clamp01(Number(params.noise ?? 30) / 100);
  const uAberr = (Number(params.aberration ?? 20) / 100) * 3.0;
  const uInt = Math.max(0.1, Number(params.intensity ?? 100) / 100);
  const uHue = (Number(params.hue ?? 0) * PI) / 180;
  const uGlowGain = 0.35 + (uGlow / 100) * 1.15;

  const grR = new Float32Array(n);
  const grG = new Float32Array(n);
  const grB = new Float32Array(n);
  const grA = new Float32Array(n);

  const scanMean = 1 - uScan * 0.325;
  const shCol = crtShadowInk(uPal);
  const hiCol = crtHighlight(uPal);
  const rgb: [number, number, number] = [0, 0, 0];

  // Pass 1: Phosphor mask + subpixel triad / duotone + scanlines
  for (let y = 0; y < h; y++) {
    const py = h - 1 - y + 0.5;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const colI = Math.floor(px / pitch);
      const fx = fract(px / pitch);
      const yOff = uMask > 0.5 ? (colI & 1) * 0.5 : 0;
      const rowI = Math.floor(py / rowPitch + yOff);
      const fy = fract(py / rowPitch + yOff);

      const sampleCol = uPal > 4.5 ? Math.floor(colI / 3) * 3 + 1.5 : colI + 0.5;
      const su = (sampleCol * pitch) / w;
      const sv = ((rowI + 0.5 - yOff) * rowPitch) / h;
      gfSampleGLUV(src, w, h, su, sv, rgb);
      const sr = rgb[0] / 255;
      const sg = rgb[1] / 255;
      const sb = rgb[2] / 255;
      const lum = clamp01(0.299 * sr + 0.587 * sg + 0.114 * sb);
      const l = Math.pow(lum, 0.85);
      const lShape = Math.min(l, 0.92);

      const dxs = Math.abs(fx - 0.5);
      let shape = 1;
      let duty = 1;
      if (uMask > 1.5) {
        const rDot = Math.hypot(dxs, Math.abs(fy - 0.5)) * 2.0;
        const rad = mix(0.52, 0.88, lShape);
        shape = 1 - smoothstep(rad - 0.12, rad + 0.1, rDot);
        duty = PI * 0.7 * 0.7 * 0.25;
      } else {
        const hw = mix(0.2, 0.35, lShape);
        shape = 1 - smoothstep(hw - 0.1, hw + 0.06, dxs);
        duty = 2 * 0.275;
        if (uMask > 0.5) {
          const dys = Math.abs(fy - 0.5);
          const vh = mix(0.26, 0.45, lShape);
          shape *= 1 - smoothstep(vh - 0.12, vh + 0.05, dys);
          duty *= 2 * 0.355;
        }
      }

      let er = 0;
      let eg = 0;
      let eb = 0;
      if (uPal > 4.5) {
        const sub = ((colI % 3) + 3) % 3;
        const hot = 0.3 * smoothstep(0.82, 1.0, lum);
        er = (sub === 0 ? Math.pow(sr, 0.9) : 0) + hot;
        eg = (sub === 1 ? Math.pow(sg, 0.9) : 0) + hot;
        eb = (sub === 2 ? Math.pow(sb, 0.9) : 0) + hot;
      } else {
        const t = smoothstep(0.03, 0.92, lum);
        const whiteCore = smoothstep(0.78, 1.0, lum) * 0.85 * 0.55;
        let br = mix(shCol[0], hiCol[0], t) + whiteCore;
        let bg = mix(shCol[1], hiCol[1], t) + whiteCore;
        let bb = mix(shCol[2], hiCol[2], t) + whiteCore;
        [br, bg, bb] = crtHueShift(br, bg, bb, uHue);
        const amp = 0.06 + 0.94 * l;
        er = br * amp;
        eg = bg * amp;
        eb = bb * amp;
      }

      const scan = 1 - uScan * 0.65 * (0.5 + 0.5 * Math.cos((py / rowPitch) * TAU));
      const maskA = shape * scan;
      const d = Math.max(0.25, Math.min(1.0, duty)) * scanMean;
      const gain = maskA / d;
      const idx = y * w + x;
      grR[idx] = er * gain;
      grG[idx] = eg * gain;
      grB[idx] = eb * gain;
      grA[idx] = maskA;
    }
  }

  // Pass 3: Downsampled phosphor halo bloom
  const qw = Math.max(1, w >> 2);
  const qh = Math.max(1, h >> 2);
  const qR = new Float32Array(qw * qh);
  const qG = new Float32Array(qw * qh);
  const qB = new Float32Array(qw * qh);
  for (let qy = 0; qy < qh; qy++) {
    const sy = Math.min(h - 1, qy * 4);
    for (let qx = 0; qx < qw; qx++) {
      const sx = Math.min(w - 1, qx * 4);
      const si = sy * w + sx;
      const qi = qy * qw + qx;
      qR[qi] = grR[si];
      qG[qi] = grG[si];
      qB[qi] = grB[si];
    }
  }
  const hRad = Math.max(1, Math.round(1.5 + (uGlow / 100) * 3.5));
  gfBoxBlurFloat(qR, qw, qh, hRad);
  gfBoxBlurFloat(qG, qw, qh, hRad);
  gfBoxBlurFloat(qB, qw, qh, hRad);

  const samplePlane = (buf: Float32Array, pw: number, ph: number, uu: number, vv: number): number => {
    const cx = clamp01(uu) * (pw - 1);
    const cy = (1 - clamp01(vv)) * (ph - 1);
    const x0 = cx | 0;
    const y0 = cy | 0;
    const x1 = x0 + 1 < pw ? x0 + 1 : x0;
    const y1 = y0 + 1 < ph ? y0 + 1 : y0;
    const tx = cx - x0;
    const ty = cy - y0;
    const i00 = buf[y0 * pw + x0];
    const i10 = buf[y0 * pw + x1];
    const i01 = buf[y1 * pw + x0];
    const i11 = buf[y1 * pw + x1];
    return mix(mix(i00, i10, tx), mix(i01, i11, tx), ty);
  };

  // Pass 4: Curvature warp + convergence error + glow screen + vignette + shoulder compression
  const kCurve = uCurve * 0.3;
  const ab = uAberr / w;
  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const cu = u - 0.5;
      const cv = v - 0.5;
      const r2 = cu * cu + cv * cv;
      const warpM = 1 + kCurve * r2 + kCurve * 0.6 * r2 * r2;
      const wu = 0.5 + cu * warpM;
      const wv = 0.5 + cv * warpM;

      const minD = Math.min(Math.min(wu, 1 - wu), Math.min(wv, 1 - wv));
      const di = (y * w + x) * 4;
      if (minD < 0) {
        data[di] = 0;
        data[di + 1] = 0;
        data[di + 2] = 0;
        continue;
      }

      const edgeFade = smoothstep(0, 0.006 + uCurve * 0.006, minD);
      let cr = samplePlane(grR, w, h, wu - ab, wv);
      let cg = samplePlane(grG, w, h, wu, wv);
      let cb = samplePlane(grB, w, h, wu + ab, wv);
      const hr = samplePlane(qR, qw, qh, wu, wv);
      const hg = samplePlane(qG, qw, qh, wu, wv);
      const hb = samplePlane(qB, qw, qh, wu, wv);

      const gFac = uGlowGain * uInt * 1.8;
      cr = cr * uInt + (1 - Math.exp(-hr * gFac)) * (1 - 0.5 * cr);
      cg = cg * uInt + (1 - Math.exp(-hg * gFac)) * (1 - 0.5 * cg);
      cb = cb * uInt + (1 - Math.exp(-hb * gFac)) * (1 - 0.5 * cb);

      if (uNoise > 0.001) {
        const nVal = gfHash21XY(x + 0.5, y + 0.5);
        const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        const amp = (nVal - 0.5) * uNoise * mix(0.16, 0.05, clamp01(lum * 2));
        cr += amp; cg += amp; cb += amp;
      }

      const vig = 1 - uVig * smoothstep(0.08, 0.55, (wu - 0.5) ** 2 + (wv - 0.5) ** 2);
      cr *= vig * edgeFade;
      cg *= vig * edgeFade;
      cb *= vig * edgeFade;

      const shoulder = (c: number) => (c >= 0.75 ? 0.75 + 0.25 * (1 - Math.exp(-(c - 0.75) / 0.25)) : c);
      data[di] = clampByte(shoulder(cr) * 255);
      data[di + 1] = clampByte(shoulder(cg) * 255);
      data[di + 2] = clampByte(shoulder(cb) * 255);
    }
  }
}

export const crtScreenEffect: EffectDescriptor<CrtScreenParams> = {
  id: 'crt_screen',
  name: 'CRT Phosphor Tube',
  category: 'crt',
  description: 'GlyphForge multi-pass cathode tube with Aperture/Slot/Dot mask, phosphor halo bloom & barrel glass.',
  defaultParams: {
    mask: 'dots',
    palette: 'rgb',
    pitch: 30,
    scanlines: 30,
    glow: 60,
    curvature: 25,
    vignette: 45,
    noise: 30,
    aberration: 20,
    intensity: 100,
    hue: 0
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'mask',
      label: 'Shadow Mask',
      type: 'select',
      defaultValue: 'dots',
      options: [
        { value: 'dots', label: 'Delta Dot Triads' },
        { value: 'slot', label: 'Slot Mask' },
        { value: 'grille', label: 'Aperture Grille' }
      ]
    },
    {
      id: 'palette',
      label: 'Phosphor Tint',
      type: 'select',
      defaultValue: 'rgb',
      options: [
        { value: 'rgb', label: 'Full RGB Triads' },
        { value: 'phosphor', label: 'P1 Green Phosphor' },
        { value: 'amber', label: 'P3 Amber Mono' },
        { value: 'ice', label: 'Ice Blue' },
        { value: 'magenta', label: 'Plasma Magenta' },
        { value: 'vapor', label: 'Vapor Indigo/Cyan' }
      ]
    },
    { id: 'pitch', label: 'Mask Pitch', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'scanlines', label: 'Scanline Depth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'glow', label: 'Phosphor Halo', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'curvature', label: 'Tube Curvature', type: 'range', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    { id: 'aberration', label: 'Gun Convergence', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'vignette', label: 'Bezel Vignette', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'noise', label: 'Static Grain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'intensity', label: 'Drive Intensity', type: 'range', min: 30, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'hue', label: 'Phosphor Hue Shift', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' }
  ],
  apply: applyCrtScreen
};

// ============================================================================
// 2. Scanline Drift & Bloom (Verbatim renderScanline from 1w_w6bk2u9ijc.js)
// ============================================================================
export interface ScanlineGfParams {
  spacing: number;
  darkness: number;
  drift: number;
  thickness: number;
  bloom: number;
  tint: string;
}

export function applyScanlineGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: ScanlineGfParams
): void {
  const src = new Uint8ClampedArray(data);
  const spacing = Math.max(2, Math.round(Number(params.spacing ?? 4)));
  const darkMul = 1 - (Number(params.darkness ?? 55) / 100) * 0.9;
  const drift = Number(params.drift ?? 15) / 100;
  const thick = Math.max(1, Math.min(spacing, Math.round(Number(params.thickness ?? 1))));
  const bloomMul = 1 + (Number(params.bloom ?? 0) / 100) * 0.6;
  const [tr, tg, tb] = parseHexRgb(params.tint || '#ffffff', [255, 255, 255]);
  const ir = tr / 255;
  const ig = tg / 255;
  const ib = tb / 255;

  for (let y = 0; y < h; y++) {
    const lineMul = y % spacing < thick ? darkMul : bloomMul;
    const dShift = Math.round(Math.sin(0.08 * y) * drift * spacing * 2);
    for (let x = 0; x < w; x++) {
      const rx = Math.max(0, Math.min(w - 1, x + dShift));
      const bx = Math.max(0, Math.min(w - 1, x - dShift));
      const di = (y * w + x) * 4;
      data[di] = clampByte(src[(y * w + rx) * 4] * lineMul * ir);
      data[di + 1] = clampByte(src[di + 1] * lineMul * ig);
      data[di + 2] = clampByte(src[(y * w + bx) * 4 + 2] * lineMul * ib);
    }
  }
}

export const scanlineGfEffect: EffectDescriptor<ScanlineGfParams> = {
  id: 'scanline_gf',
  name: 'Scanline Raster & Drift',
  category: 'crt',
  description: 'GlyphForge hard raster scanlines with chromatic line drift, bloom lift & phosphor tint.',
  defaultParams: {
    spacing: 4,
    darkness: 55,
    drift: 15,
    thickness: 1,
    bloom: 0,
    tint: '#ffffff'
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'spacing', label: 'Line Spacing', type: 'range', min: 2, max: 16, step: 1, defaultValue: 4, unit: 'px' },
    { id: 'thickness', label: 'Dark Thickness', type: 'range', min: 1, max: 8, step: 1, defaultValue: 1, unit: 'px' },
    { id: 'darkness', label: 'Line Darkness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'bloom', label: 'Clear-Row Lift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'drift', label: 'Chroma Drift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 15, unit: '%' },
    { id: 'tint', label: 'Phosphor Tint', type: 'color', defaultValue: '#ffffff' }
  ],
  apply: applyScanlineGf
};

// ============================================================================
// 3. Neon Grid 3D Luminance Mesh (Pure CPU renderNeonGrid)
// ============================================================================
export interface NeonGridParams {
  scale: number;
  glow: number;
  warp: number;
  color: string;
}

export function applyNeonGrid(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: NeonGridParams
): void {
  const s = Math.max(8, Math.round(2.1 * Math.max(3, Math.round((w / 900) * (4 + (Number(params.scale ?? 45) / 100) * 24)))));
  const glow = clamp01(Number(params.glow ?? 60) / 100);
  const warp = clamp01(Number(params.warp ?? 35) / 100);
  const [gcR, gcG, gcB] = parseHexRgb(params.color || '#69ffeb', [105, 255, 235]);

  const vStep = Math.max(2, Math.round(0.5 * s));
  const gw = Math.ceil(w / vStep) + 1;
  const gh = Math.ceil(h / vStep) + 1;
  const lumGrid = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(h - 1, gy * vStep);
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(w - 1, gx * vStep);
      const p = (sy * w + sx) * 4;
      lumGrid[gy * gw + gx] = luma01(data[p], data[p + 1], data[p + 2]);
    }
  }

  const gradX = new Float32Array(gw * gh);
  const gradY = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.max(0, gy - 1);
    const y1 = Math.min(gh - 1, gy + 1);
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.max(0, gx - 1);
      const x1 = Math.min(gw - 1, gx + 1);
      gradX[gy * gw + gx] = (lumGrid[gy * gw + x1] - lumGrid[gy * gw + x0]) * 0.5;
      gradY[gy * gw + gx] = (lumGrid[y1 * gw + gx] - lumGrid[y0 * gw + gx]) * 0.5;
    }
  }

  const cols = Math.max(1, Math.ceil(w / s));
  const rows = Math.max(1, Math.ceil(h / s));
  const vx = new Float32Array((cols + 1) * (rows + 1));
  const vy = new Float32Array((cols + 1) * (rows + 1));
  const vL = new Float32Array((cols + 1) * (rows + 1));

  const H = s * (0.55 + 3.6 * warp);
  const sampleG = (buf: Float32Array, px: number, py: number): number => {
    const gx = Math.max(0, Math.min(gw - 1, px / vStep));
    const gy = Math.max(0, Math.min(gh - 1, py / vStep));
    const x0 = gx | 0; const y0 = gy | 0;
    const x1 = x0 + 1 < gw ? x0 + 1 : x0;
    const y1 = y0 + 1 < gh ? y0 + 1 : y0;
    return mix(mix(buf[y0 * gw + x0], buf[y0 * gw + x1], gx - x0), mix(buf[y1 * gw + x0], buf[y1 * gw + x1], gx - x0), gy - y0);
  };

  for (let ry = 0; ry <= rows; ry++) {
    const py = Math.min(h, ry * s);
    for (let cx = 0; cx <= cols; cx++) {
      const px = Math.min(w, cx * s);
      const l = sampleG(lumGrid, px, py);
      const dx = sampleG(gradX, px, py);
      const dy = sampleG(gradY, px, py);
      let wx = -dx * H * 2.2;
      let wy = -dy * H * 1.1 - l * H;
      const len = Math.hypot(wx, wy);
      const maxLim = 0.72 * s;
      if (len > maxLim) {
        wx = (wx / len) * maxLim;
        wy = (wy / len) * maxLim;
      }
      const vi = ry * (cols + 1) + cx;
      vx[vi] = px + wx;
      vy[vi] = py + wy;
      const edgeAmp = Math.abs(dx) + Math.abs(dy);
      vL[vi] = clamp01(0.04 + 0.96 * Math.pow(l, 1.9) + 0.42 * (edgeAmp / (edgeAmp + 0.05)));
    }
  }

  const lineR = new Float32Array(w * h);
  const lineG = new Float32Array(w * h);
  const lineB = new Float32Array(w * h);
  const c01R = gcR / 255;
  const c01G = gcG / 255;
  const c01B = gcB / 255;

  for (let ry = 0; ry < rows; ry++) {
    for (let cx = 0; cx < cols; cx++) {
      const i00 = ry * (cols + 1) + cx;
      const i10 = i00 + 1;
      const i11 = i10 + (cols + 1);
      const i01 = i00 + (cols + 1);
      const intensity = (vL[i00] + vL[i10] + vL[i11] + vL[i01]) * 0.25;
      if (intensity < 0.1) continue;
      const alpha = intensity * (0.25 + 0.65 * glow);
      const thick = 1.0 + glow * 0.6;
      const lr = mix(c01R, 1, intensity * 0.45);
      const lg = mix(c01G, 1, intensity * 0.45);
      const lb = mix(c01B, 1, intensity * 0.45);
      addLineRgb(lineR, lineG, lineB, w, h, vx[i00], vy[i00], vx[i10], vy[i10], lr, lg, lb, alpha, thick);
      addLineRgb(lineR, lineG, lineB, w, h, vx[i10], vy[i10], vx[i11], vy[i11], lr, lg, lb, alpha, thick);
      addLineRgb(lineR, lineG, lineB, w, h, vx[i11], vy[i11], vx[i01], vy[i01], lr, lg, lb, alpha, thick);
      addLineRgb(lineR, lineG, lineB, w, h, vx[i01], vy[i01], vx[i00], vy[i00], lr, lg, lb, alpha, thick);
    }
  }

  const bloomR = new Float32Array(lineR);
  const bloomG = new Float32Array(lineG);
  const bloomB = new Float32Array(lineB);
  const bRad = Math.max(2, Math.round(s * (0.3 + 0.6 * glow)));
  gfBoxBlurFloat(bloomR, w, h, bRad);
  gfBoxBlurFloat(bloomG, w, h, bRad);
  gfBoxBlurFloat(bloomB, w, h, bRad);

  const bAmp = 0.5 + glow * 1.4;
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const rr = (0.11 * data[p]) / 255 + lineR[i] + bloomR[i] * bAmp;
    const rg = (0.13 * data[p + 1]) / 255 + lineG[i] + bloomG[i] * bAmp;
    const rb = (0.19 * data[p + 2]) / 255 + lineB[i] + bloomB[i] * bAmp;
    data[p] = clampByte(rr * 255);
    data[p + 1] = clampByte(rg * 255);
    data[p + 2] = clampByte(rb * 255);
  }
}

export const neonGridEffect: EffectDescriptor<NeonGridParams> = {
  id: 'neon_grid',
  name: 'Neon 3D Wireframe Grid',
  category: 'crt',
  description: 'GlyphForge height-warped neon vector terrain mesh with glowing additive edge bloom.',
  defaultParams: { scale: 45, glow: 60, warp: 35, color: '#69ffeb' },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'scale', label: 'Mesh Cell Scale', type: 'range', min: 10, max: 100, step: 1, defaultValue: 45 },
    { id: 'warp', label: 'Height Relief', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'glow', label: 'Neon Bloom', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'color', label: 'Wire Color', type: 'color', defaultValue: '#69ffeb' }
  ],
  apply: applyNeonGrid
};

// ============================================================================
// 4. Schematic 3D Node Constellation (Pure CPU renderSchematic)
// ============================================================================
export interface SchematicParams {
  threshold: number;
  density: number;
  colorMode: string;
  color: string;
  glow: number;
}

export function applySchematic(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: SchematicParams
): void {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    lum[i] = luma01(data[p], data[p + 1], data[p + 2]);
  }
  const grad = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1] + lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1];
      const gy = -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] + lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      grad[i] = Math.hypot(gx, gy);
    }
  }

  const dens = clamp01(Number(params.density ?? 55) / 100);
  const block = Math.max(4, Math.floor(w / mix(16, 60, dens)));
  const cols = Math.ceil(w / block);
  const rows = Math.ceil(h / block);
  const edgeCut = 0.3 + (Number(params.threshold ?? 40) / 100) * 1.1;
  const isCustom = String(params.colorMode ?? 'source') === 'custom';
  const [cuR, cuG, cuB] = parseHexRgb(params.color || '#7fd4ff', [127, 212, 255]);
  const glowAmt = clamp01(Number(params.glow ?? 65) / 100);

  interface NodePt {
    x: number; y: number; z: number; str: number; r: number; g: number; b: number;
  }
  const nodes: NodePt[] = [];

  for (let gy = 0; gy < rows; gy++) {
    const yEnd = Math.min(h, (gy + 1) * block);
    for (let gx = 0; gx < cols; gx++) {
      const xEnd = Math.min(w, (gx + 1) * block);
      let bestG = 0; let bestX = gx * block; let bestY = gy * block;
      let sumL = 0; let cnt = 0;
      for (let yy = gy * block; yy < yEnd; yy++) {
        for (let xx = gx * block; xx < xEnd; xx++) {
          const idx = yy * w + xx;
          sumL += lum[idx];
          cnt++;
          if (grad[idx] > bestG) {
            bestG = grad[idx];
            bestX = xx;
            bestY = yy;
          }
        }
      }
      if (bestG < edgeCut) continue;
      const p = (bestY * w + bestX) * 4;
      let cr = 1; let cg = 1; let cb = 1;
      if (isCustom) {
        const shade = 0.78 + 0.44 * lum[bestY * w + bestX];
        cr = clamp01((cuR / 255) * shade);
        cg = clamp01((cuG / 255) * shade);
        cb = clamp01((cuB / 255) * shade);
      } else {
        const r = data[p] / 255; const g = data[p + 1] / 255; const b = data[p + 2] / 255;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const hi = 0.5 + 0.5 * (l < 0.9 ? l / 0.9 : 1);
        cr = clamp01(l + 1.25 * (r - l)) * hi;
        cg = clamp01(l + 1.25 * (g - l)) * hi;
        cb = clamp01(l + 1.25 * (b - l)) * hi;
      }
      nodes.push({
        x: bestX / w,
        y: bestY / h,
        z: sumL / Math.max(1, cnt) - 0.5,
        str: clamp01(Math.max(0.35, bestG / (2.2 * edgeCut))),
        r: cr, g: cg, b: cb
      });
    }
  }

  if (nodes.length > 700) {
    nodes.sort((a, b) => b.str - a.str);
    nodes.length = 700;
  }

  // Project with slight pitch (0.209 rad) like renderSchematic
  const aspect = w / Math.max(1, h);
  const cx = w / 2;
  const cy = h / 2;
  const focal = 1.35 * Math.max(w, h);
  const depth = 0.3 * Math.min(w, h);
  const cosX = Math.cos(0.209);
  const sinX = Math.sin(0.209);
  const projX = new Float32Array(nodes.length);
  const projY = new Float32Array(nodes.length);
  const projS = new Float32Array(nodes.length);
  const projD = new Float32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const px0 = nd.x * w - cx;
    const py0 = nd.y * h - cy;
    const pz0 = nd.z * depth;
    const py1 = py0 * cosX - pz0 * sinX;
    const pz1 = py0 * sinX + pz0 * cosX;
    const k = focal / Math.max(focal - pz1, 0.35 * focal);
    projX[i] = cx + px0 * k;
    projY[i] = cy + py1 * k;
    projS[i] = k;
    projD[i] = clamp01(pz1 / Math.max(depth, 1) + 0.5);
  }

  const outR = new Float32Array(n);
  const outG = new Float32Array(n);
  const outB = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    outR[i] = (data[p] / 255) * 0.28;
    outG[i] = (data[p + 1] / 255) * 0.28;
    outB[i] = (data[p + 2] / 255) * 0.28;
  }

  const maxR2 = 0.14 * 0.14;
  let edgeCount = 0;
  for (let i = 0; i < nodes.length && edgeCount < 1600; i++) {
    const a = nodes[i];
    const nearest: { j: number; d2: number }[] = [];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const dx = (b.x - a.x) * aspect;
      const dy = b.y - a.y;
      const dz = (b.z - a.z) * 0.7;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < maxR2) nearest.push({ j, d2 });
    }
    nearest.sort((u, v) => u.d2 - v.d2);
    for (let k = 0; k < Math.min(4, nearest.length); k++) {
      const j = nearest[k].j;
      const b = nodes[j];
      const df = 1 - Math.sqrt(nearest[k].d2) / 0.14;
      const depthMix = 0.5 + 0.75 * ((projD[i] + projD[j]) * 0.5);
      const str = Math.min(a.str, b.str) * (0.3 + 0.7 * df);
      const alpha = clamp01(str * (0.4 + 0.6 * glowAmt) * depthMix);
      addLineRgb(
        outR, outG, outB, w, h,
        projX[i], projY[i], projX[j], projY[j],
        (a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5,
        alpha, Math.max(1, ((projS[i] + projS[j]) * 0.5))
      );
      edgeCount++;
    }
  }

  const dotBase = Math.max(1.5, Math.min(w, h) * 0.0045);
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const alpha = clamp01(a.str * (0.55 + 0.5 * glowAmt) * (0.5 + 0.75 * projD[i]));
    const rDot = dotBase * (0.6 + 0.4 * a.str) * projS[i];
    addDiscRgb(outR, outG, outB, w, h, projX[i], projY[i], rDot, a.r, a.g, a.b, alpha);
  }

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    data[p] = clampByte(outR[i] * 255);
    data[p + 1] = clampByte(outG[i] * 255);
    data[p + 2] = clampByte(outB[i] * 255);
  }
}

export const schematicEffect: EffectDescriptor<SchematicParams> = {
  id: 'schematic',
  name: 'Schematic 3D Constellation',
  category: 'crt',
  description: 'GlyphForge Sobel node constellation projected into 3D perspective with CAD wire links.',
  defaultParams: {
    threshold: 40,
    density: 55,
    colorMode: 'source',
    color: '#7fd4ff',
    glow: 65
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'threshold', label: 'Node Threshold', type: 'range', min: 5, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'density', label: 'Grid Density', type: 'range', min: 10, max: 100, step: 1, defaultValue: 55, unit: '%' },
    {
      id: 'colorMode',
      label: 'Wire Coloring',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Source Tint' },
        { value: 'custom', label: 'CAD Custom Color' }
      ]
    },
    { id: 'color', label: 'CAD Wire Color', type: 'color', defaultValue: '#7fd4ff' },
    { id: 'glow', label: 'Additive Brightness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' }
  ],
  apply: applySchematic
};
