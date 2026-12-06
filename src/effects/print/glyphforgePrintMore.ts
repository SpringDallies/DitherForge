// DitherForge - Verbatim GlyphForge Print, Engraving, Halftone, Woodblock & Sticker Effects (Batch 5D-1)
// Deterministic pure-CPU implementations (1:1 parity with desktop Rust).

import type { EffectDescriptor } from '../types';
import {
  clamp01,
  clampByte,
  fract,
  gfBoxBlurFloat,
  gfBoxBlurRGBA,
  gfHash21,
  gfHash22,
  gfVNoise,
  luma01,
  luma255,
  mix,
  parseHexRgb,
  PI,
  smoothstep,
  TAU,
} from '../glyphforgeMath';
import {
  drawAsciiGlyph5x7,
  drawCapsuleLine,
} from '../glyphforgeRaster';

// ---------------------------------------------------------------------------
// 1. Comic Ink & Posterize (1w renderComic)
// ---------------------------------------------------------------------------
export interface ComicParams {
  levels: number;    // 2..8
  ink: number;       // 0..100
  threshold: number; // 0..100
  thickness: number; // 1..3
  smooth: number;    // 0..100
}

function applyComic(data: Uint8ClampedArray, w: number, h: number, p: ComicParams): void {
  const n = w * h;
  const levels = Math.max(2, Math.min(8, Math.round(p.levels ?? 5)));
  const inkAmt = clamp01((p.ink ?? 90) / 100);
  const edgeSens = clamp01((p.threshold ?? 45) / 100);
  const thick = Math.max(1, Math.min(3, Math.round(p.thickness ?? 1)));
  const smoothAmt = clamp01((p.smooth ?? 40) / 100);

  const src = new Uint8ClampedArray(data);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma255(src[idx], src[idx + 1], src[idx + 2]);
  }

  const blurR = Math.round(3 * smoothAmt);
  if (blurR > 0) {
    gfBoxBlurRGBA(src, w, h, blurR);
  }

  const thresh = 20 + 420 * edgeSens;
  const edges = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1] +
        lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1];
      const gy =
        -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] +
        lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      if (Math.hypot(gx, gy) > thresh) edges[i] = 1;
    }
  }

  if (thick > 1) {
    const dilated = new Uint8Array(edges);
    const pad = thick - 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!edges[y * w + x]) continue;
        for (let dy = -pad; dy <= pad; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -pad; dx <= pad; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < w) dilated[yy * w + xx] = 1;
          }
        }
      }
    }
    edges.set(dilated);
  }

  const qStep = 255 / (levels - 1);
  const edgeDarken = 1 - inkAmt;
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    let r = Math.round(src[idx] / qStep) * qStep;
    let g = Math.round(src[idx + 1] / qStep) * qStep;
    let b = Math.round(src[idx + 2] / qStep) * qStep;
    if (edges[i]) {
      r *= edgeDarken;
      g *= edgeDarken;
      b *= edgeDarken;
    }
    data[idx] = clampByte(r);
    data[idx + 1] = clampByte(g);
    data[idx + 2] = clampByte(b);
  }
}

export const comicEffect: EffectDescriptor<ComicParams> = {
  id: 'comic',
  name: 'Comic Book',
  category: 'print',
  description: 'Posterized flat color fills with dilated Sobel black ink outlines.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'levels', label: 'Color Levels', type: 'range', min: 2, max: 8, step: 1, defaultValue: 5 },
    { id: 'ink', label: 'Ink Strength', type: 'range', min: 0, max: 100, step: 1, defaultValue: 90, unit: '%' },
    { id: 'threshold', label: 'Edge Threshold', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'thickness', label: 'Line Thickness', type: 'range', min: 1, max: 3, step: 1, defaultValue: 1, unit: 'px' },
    { id: 'smooth', label: 'Pre-Smooth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
  ],
  defaultParams: { levels: 5, ink: 90, threshold: 45, thickness: 1, smooth: 40 },
  apply: applyComic,
};

// ---------------------------------------------------------------------------
// 2. Crosshatch (1w renderCrosshatch)
// ---------------------------------------------------------------------------
export interface CrosshatchParams {
  scale: number;      // 10..100
  weight: number;     // 0.2..3.0
  darkness: number;   // 0..100
  angle: number;      // -90..90 deg
  inkColor: string;
  paperColor: string;
}

function applyCrosshatch(data: Uint8ClampedArray, w: number, h: number, p: CrosshatchParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const f = Math.max(5, Math.round((w / 900) * (4 + (clamp01((p.scale ?? 50) / 100) * 24))));
  const [ir, ig, ib] = parseHexRgb(p.inkColor ?? '#172044', [23, 32, 68]);
  const [pr, pg, pb] = parseHexRgb(p.paperColor ?? '#f2efe7', [242, 239, 231]);
  const lw = Math.max(0.5, (f / 8) * Math.max(0.2, p.weight ?? 1));
  const off = (((p.darkness ?? 50) - 50) / 50) * 60;
  const t3 = 85 + off;
  const t2 = 160 + off;
  const ang = ((p.angle ?? 0) * PI) / 180;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);

  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    data[idx] = pr;
    data[idx + 1] = pg;
    data[idx + 2] = pb;
  }

  for (let cy = 0; cy < h; cy += f) {
    const sy = Math.min(h - 1, cy);
    for (let cx = 0; cx < w; cx += f) {
      const sx = Math.min(w - 1, cx);
      const sIdx = (sy * w + sx) << 2;
      const lum = luma255(src[sIdx], src[sIdx + 1], src[sIdx + 2]);
      const strokes = lum < t3 ? 3 : lum < t2 ? 2 : 1;
      const mx = cx + f * 0.5;
      const my = cy + f * 0.5;

      const rotSeg = (x0: number, y0: number, x1: number, y1: number) => {
        const dx0 = x0 - mx;
        const dy0 = y0 - my;
        const dx1 = x1 - mx;
        const dy1 = y1 - my;
        drawCapsuleLine(
          data,
          w,
          h,
          mx + dx0 * ca - dy0 * sa,
          my + dx0 * sa + dy0 * ca,
          mx + dx1 * ca - dy1 * sa,
          my + dx1 * sa + dy1 * ca,
          lw,
          ir,
          ig,
          ib,
          1
        );
      };

      for (let k = 0; k < strokes; k++) {
        const dy = 2 * k;
        rotSeg(cx, cy + dy, cx + f, cy + f + dy);
        if (strokes === 3) {
          rotSeg(cx + f, cy + dy, cx, cy + f + dy);
        }
      }
    }
  }
}

export const crosshatchEffect: EffectDescriptor<CrosshatchParams> = {
  id: 'crosshatch',
  name: 'Crosshatch',
  category: 'print',
  description: 'Multi-stroke architectural pen hatching rotated around cell centers.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'scale', label: 'Cell Scale', type: 'range', min: 10, max: 100, step: 1, defaultValue: 50 },
    { id: 'weight', label: 'Stroke Weight', type: 'range', min: 0.2, max: 3.0, step: 0.05, defaultValue: 1.0 },
    { id: 'darkness', label: 'Density Bias', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'angle', label: 'Hatch Angle', type: 'range', min: -90, max: 90, step: 1, defaultValue: 0, unit: '°' },
    { id: 'inkColor', label: 'Ink Color', type: 'color', defaultValue: '#172044' },
    { id: 'paperColor', label: 'Paper Color', type: 'color', defaultValue: '#f2efe7' },
  ],
  defaultParams: { scale: 50, weight: 1.0, darkness: 50, angle: 0, inkColor: '#172044', paperColor: '#f2efe7' },
  apply: applyCrosshatch,
};

// ---------------------------------------------------------------------------
// 3. Banknote Engraving (1w renderEngraving)
// ---------------------------------------------------------------------------
export interface EngravingParams {
  spacing: number;     // 2..16 px
  wave: number;        // 0..100
  relief: number;      // 0..100
  contrast: number;    // 0..100
  colorScheme: 'ink' | 'mono' | 'blueprint' | 'currency';
}

function applyEngraving(data: Uint8ClampedArray, w: number, h: number, p: EngravingParams): void {
  const s = Math.max(2, Math.round(p.spacing ?? 6));
  const u = ((p.wave ?? 30) / 100) * 1.2;
  const m = ((p.relief ?? 40) / 100) * 2.0;
  const c = 1 + ((p.contrast ?? 45) / 100) * 3.0;

  let ink: [number, number, number];
  let paper: [number, number, number];
  switch (p.colorScheme ?? 'ink') {
    case 'mono':
      ink = [15, 15, 15];
      paper = [248, 248, 248];
      break;
    case 'blueprint':
      ink = [224, 231, 245];
      paper = [16, 32, 66];
      break;
    case 'currency':
      ink = [18, 58, 42];
      paper = [233, 226, 205];
      break;
    default:
      ink = [22, 19, 15];
      paper = [239, 230, 210];
      break;
  }

  const freq4 = (TAU * 4) / w;
  const freq9 = (TAU * 9) / w;
  const aa = 0.8 / s;

  const sin4 = new Float32Array(w);
  const sin9 = new Float32Array(w);
  const cos9 = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    sin4[x] = Math.sin(x * freq4);
    sin9[x] = Math.sin(x * freq9);
    cos9[x] = Math.cos(x * freq9);
  }

  for (let y = 0; y < h; y++) {
    const cy = Math.cos(0.02 * y);
    const sy = Math.sin(0.02 * y);
    const row = y / s;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) << 2;
      const lum = luma01(data[idx], data[idx + 1], data[idx + 2]);
      const invLum = 1 - lum;
      const phase =
        row +
        u * (sin4[x] + 0.5 * (sin9[x] * cy + cos9[x] * sy)) +
        m * (lum - 0.5);
      const d = clamp01((invLum - 0.5) * c + 0.5);
      const width = 0.05 + 0.95 * d;
      const mask = clamp01((0.5 * width - Math.abs(phase - Math.floor(phase) - 0.5)) / aa + 0.5);
      data[idx] = clampByte(paper[0] + (ink[0] - paper[0]) * mask);
      data[idx + 1] = clampByte(paper[1] + (ink[1] - paper[1]) * mask);
      data[idx + 2] = clampByte(paper[2] + (ink[2] - paper[2]) * mask);
    }
  }
}

export const engravingEffect: EffectDescriptor<EngravingParams> = {
  id: 'engraving',
  name: 'Banknote Engraving',
  category: 'print',
  description: 'Intaglio banknote line engraving with dual-wave guilloche distortion and tonal line weights.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'spacing', label: 'Line Spacing', type: 'range', min: 2, max: 16, step: 1, defaultValue: 6, unit: 'px' },
    { id: 'wave', label: 'Guilloche Wave', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'relief', label: 'Tonal Relief', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'contrast', label: 'Line Contrast', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    {
      id: 'colorScheme',
      label: 'Ink & Stock',
      type: 'select',
      options: [
        { value: 'ink', label: 'Archival Ink' },
        { value: 'mono', label: 'Pure Mono' },
        { value: 'blueprint', label: 'Blueprint' },
        { value: 'currency', label: 'Currency Green' },
      ],
      defaultValue: 'ink',
    },
  ],
  defaultParams: { spacing: 6, wave: 30, relief: 40, contrast: 45, colorScheme: 'ink' },
  apply: applyEngraving,
};

// ---------------------------------------------------------------------------
// 4. Mezzotint (1w renderMezzotint)
// ---------------------------------------------------------------------------
export interface MezzotintParams {
  patternType: 'grain' | 'dots' | 'coarse' | 'lines' | 'strokes';
  density: number;   // 0..100
  contrast: number;  // 0..100
  colorMode: 'mono' | 'source' | 'saturated';
}

function applyMezzotint(data: Uint8ClampedArray, w: number, h: number, p: MezzotintParams): void {
  const kind = p.patternType ?? 'grain';
  const density = clamp01((p.density ?? 55) / 100);
  const contrast = clamp01((p.contrast ?? 75) / 100);
  const colorMode = p.colorMode ?? 'mono';
  const densShift = (density - 0.5) * 0.6;

  const hsh = (v: number): number => fract(43758.5453 * Math.sin(127.1 * v));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) << 2;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = luma01(r, g, b);

      let nVal: number;
      if (kind === 'dots') {
        nVal = hsh((y >> 1) * 263.1 + (x >> 1) * 71.7 + 1.3);
      } else if (kind === 'coarse') {
        nVal = hsh((y >> 2) * 263.1 + (x >> 2) * 71.7 + 2.7);
      } else if (kind === 'lines') {
        nVal = hsh(131.7 * y + ((x / 6) | 0) * 57.3 + 3.1);
      } else if (kind === 'strokes') {
        nVal = hsh(131.7 * y + ((x / 24) | 0) * 57.3 + 4.3);
      } else {
        nVal = hsh(0.15 * idx + 0.5);
      }

      const thr = nVal + densShift;
      const a = (lum > thr ? 1 : 0) * contrast + lum * (1 - contrast);

      if (colorMode === 'source') {
        data[idx] = clampByte(r * a);
        data[idx + 1] = clampByte(g * a);
        data[idx + 2] = clampByte(b * a);
      } else if (colorMode === 'saturated') {
        const l255 = 255 * lum;
        data[idx] = clampByte(clampByte(l255 + (r - l255) * 1.9) * a);
        data[idx + 1] = clampByte(clampByte(l255 + (g - l255) * 1.9) * a);
        data[idx + 2] = clampByte(clampByte(l255 + (b - l255) * 1.9) * a);
      } else {
        const v = clampByte(255 * a);
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
      }
    }
  }
}

export const mezzotintEffect: EffectDescriptor<MezzotintParams> = {
  id: 'mezzotint',
  name: 'Mezzotint',
  category: 'print',
  description: 'Roulette-roughened copperplate engraving in grain, coarse dots, lines, or strokes.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'patternType',
      label: 'Screen Texture',
      type: 'select',
      options: [
        { value: 'grain', label: 'Fine Grain' },
        { value: 'dots', label: 'Fine Dots (2x2)' },
        { value: 'coarse', label: 'Coarse Dots (4x4)' },
        { value: 'lines', label: 'Short Lines (6px)' },
        { value: 'strokes', label: 'Long Strokes (24px)' },
      ],
      defaultValue: 'grain',
    },
    { id: 'density', label: 'Burnish Density', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'contrast', label: 'Tone Contrast', type: 'range', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
    {
      id: 'colorMode',
      label: 'Color Mode',
      type: 'select',
      options: [
        { value: 'mono', label: 'Monochrome' },
        { value: 'source', label: 'Source Color' },
        { value: 'saturated', label: 'Saturated Ink' },
      ],
      defaultValue: 'mono',
    },
  ],
  defaultParams: { patternType: 'grain', density: 55, contrast: 75, colorMode: 'mono' },
  apply: applyMezzotint,
};

// ---------------------------------------------------------------------------
// 5. Graphite Sketch DoG (1w renderSketch)
// ---------------------------------------------------------------------------
export interface SketchParams {
  scale: number;     // 1..10
  tau: number;       // 50..100
  phi: number;       // 1..60
  threshold: number; // 0..100
  shading: number;   // 0..100
}

function applySketch(data: Uint8ClampedArray, w: number, h: number, p: SketchParams): void {
  const n = w * h;
  const f = Math.max(1, Math.min(10, Math.round(p.scale ?? 3)));
  const d = Math.max(f + 1, Math.round(1.6 * f));
  const tau = Math.max(0.5, Math.min(1, (p.tau ?? 97) / 100));
  const phi = Math.max(1, Math.min(60, p.phi ?? 15));
  const eps = ((p.threshold ?? 50) / 100 - 0.5) * 0.2;
  const shading = clamp01((p.shading ?? 55) / 100);

  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma01(data[idx], data[idx + 1], data[idx + 2]);
  }
  const b1 = new Float32Array(lum);
  const b2 = new Float32Array(lum);
  gfBoxBlurFloat(b1, w, h, f);
  gfBoxBlurFloat(b2, w, h, d);

  for (let i = 0; i < n; i++) {
    const dog = b1[i] - tau * b2[i];
    const edge = dog >= eps ? 1 : clamp01(1 + Math.tanh(phi * (dog - eps)));
    const shade = 1 - shading * (1 - (0.2 + 0.8 * lum[i]));
    const v = clampByte(edge * shade * 255);
    const idx = i << 2;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
  }
}

export const sketchEffect: EffectDescriptor<SketchParams> = {
  id: 'sketch',
  name: 'Pencil Sketch (DoG)',
  category: 'print',
  description: 'Difference-of-Gaussians tonal contour drawing with soft graphite value shading.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'scale', label: 'Stroke Scale', type: 'range', min: 1, max: 10, step: 1, defaultValue: 3, unit: 'px' },
    { id: 'tau', label: 'Center-Surround Tau', type: 'range', min: 50, max: 100, step: 1, defaultValue: 97, unit: '%' },
    { id: 'phi', label: 'Line Hardening Phi', type: 'range', min: 1, max: 60, step: 1, defaultValue: 15 },
    { id: 'threshold', label: 'Edge Bias', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'shading', label: 'Graphite Shading', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
  ],
  defaultParams: { scale: 3, tau: 97, phi: 15, threshold: 50, shading: 55 },
  apply: applySketch,
};

// ---------------------------------------------------------------------------
// 6. Ukiyo-e Woodblock Print (1w renderUkiyoe)
// ---------------------------------------------------------------------------
export interface UkiyoeParams {
  palette: 'ukiyoBlue' | 'sunsetMountain' | 'sakura' | 'nightPrint';
  colorSteps: number;    // 2..12
  inkStrength: number;   // 0..100
  edgeThickness: number; // 0..100
  gradient: number;      // 0..100 (bokashi)
  paperGrain: number;    // 0..100
  halftone: number;      // 0..100
  inkBleed: number;      // 0..100
  printOffset: number;   // 0..100
  texScale: number;      // 0..100
}

const UKIYOE_PALETTES_HEX: Record<UkiyoeParams['palette'], string[]> = {
  ukiyoBlue: ['#111111', '#16324F', '#3D6E8A', '#E85D45', '#F2C6A0', '#EFE4D0'],
  sunsetMountain: ['#2B1A2E', '#7A1F3D', '#C1443B', '#E87A3E', '#F2B25C', '#F6E7C8'],
  sakura: ['#3B2B3A', '#8C4A6B', '#C97A9A', '#E9A9C0', '#F6D0DE', '#FBEFF2'],
  nightPrint: ['#0A0E1A', '#141E3C', '#243B6B', '#3E6DA6', '#8FB2D9', '#D8E3F0'],
};

function applyUkiyoe(data: Uint8ClampedArray, w: number, h: number, p: UkiyoeParams): void {
  const src = new Uint8ClampedArray(data);
  const palHex = UKIYOE_PALETTES_HEX[p.palette ?? 'ukiyoBlue'] ?? UKIYOE_PALETTES_HEX.ukiyoBlue;
  const pal = palHex.map((hx) => {
    const [r, g, b] = parseHexRgb(hx, [17, 17, 17]);
    const r0 = r / 255;
    const g0 = g / 255;
    const b0 = b / 255;
    const l = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
    return { r: r0, g: g0, b: b0, l, cR: r0 - l, cB: b0 - l };
  });
  const palCount = pal.length;
  const inkCol = pal[0];

  const colorSteps = Math.max(2, Math.min(12, p.colorSteps ?? 6));
  const uInk = clamp01((p.inkStrength ?? 60) / 100);
  const uEdge = clamp01((p.edgeThickness ?? 45) / 100);
  const uGrad = clamp01((p.gradient ?? 55) / 100);
  const uPaper = clamp01((p.paperGrain ?? 50) / 100);
  const uHalftone = clamp01((p.halftone ?? 35) / 100);
  const uBleed = clamp01((p.inkBleed ?? 40) / 100);
  const uOffset = clamp01((p.printOffset ?? 30) / 100);
  const uTexScale = clamp01((p.texScale ?? 50) / 100);

  const ukHash = (px: number, py: number): number => {
    let qx = fract(px * 123.34);
    let qy = fract(py * 345.45);
    const d = qx * (qx + 34.345) + qy * (qy + 34.345);
    qx += d;
    qy += d;
    return fract(qx * qy);
  };
  const ukVnoise = (px: number, py: number): number => {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = ukHash(ix, iy);
    const b = ukHash(ix + 1, iy);
    const c = ukHash(ix, iy + 1);
    const d = ukHash(ix + 1, iy + 1);
    return mix(mix(a, b, ux), mix(c, d, ux), uy);
  };
  const ukFbm = (px: number, py: number): number => {
    let v = 0;
    let a = 0.5;
    let x = px;
    let y = py;
    for (let i = 0; i < 4; i++) {
      v += a * ukVnoise(x, y);
      x *= 2.03;
      y *= 2.03;
      a *= 0.5;
    }
    return v;
  };

  // Sample normalized top-down image using WebGL flipped-Y convention (uvy=1 at top y=0)
  const sampleSrc01 = (uvx: number, uvy: number): [number, number, number] => {
    const sx = clamp01(uvx) * (w - 1);
    const sy = clamp01(1 - uvy) * (h - 1);
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const fx = sx - x0;
    const fy = sy - y0;
    const i00 = (y0 * w + x0) << 2;
    const i10 = (y0 * w + x1) << 2;
    const i01 = (y1 * w + x0) << 2;
    const i11 = (y1 * w + x1) << 2;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    return [
      (src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11) / 255,
      (src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11) / 255,
      (src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11) / 255,
    ];
  };

  const sampleLuma = (uvx: number, uvy: number): number => {
    const [r, g, b] = sampleSrc01(uvx, uvy);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };

  const sobelMag = (uvx: number, uvy: number, ex: number, ey: number): number => {
    const tl = sampleLuma(uvx - ex, uvy + ey);
    const tc = sampleLuma(uvx, uvy + ey);
    const tr = sampleLuma(uvx + ex, uvy + ey);
    const ml = sampleLuma(uvx - ex, uvy);
    const mr = sampleLuma(uvx + ex, uvy);
    const bl = sampleLuma(uvx - ex, uvy - ey);
    const bc = sampleLuma(uvx, uvy - ey);
    const br = sampleLuma(uvx + ex, uvy - ey);
    const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
    const gy = tl + 2 * tc + tr - (bl + 2 * bc + br);
    return Math.hypot(gx, gy);
  };

  const mapPalette = (cr: number, cg: number, cb: number): { idx: number; p: typeof pal[0] } => {
    const l = 0.299 * cr + 0.587 * cg + 0.114 * cb;
    const cR = cr - l;
    const cB = cb - l;
    let best = 1e9;
    let bestIdx = 0;
    for (let i = 0; i < palCount; i++) {
      const q = pal[i];
      const dl = l - q.l;
      const dR = cR - q.cR;
      const dB = cB - q.cB;
      const d = 3 * dl * dl + dR * dR + dB * dB;
      if (d < best) {
        best = d;
        bestIdx = i;
      }
    }
    return { idx: bestIdx, p: pal[bestIdx] };
  };

  const evalPlate = (uvx: number, uvy: number): { r: number; g: number; b: number; lq: number } => {
    const [sr, sg, sb] = sampleSrc01(uvx, uvy);
    const l = 0.299 * sr + 0.587 * sg + 0.114 * sb;
    const grad = (uvy - 0.5) * uGrad;
    const lg = clamp01(l + grad);
    const lq = Math.floor(lg * colorSteps + 0.5) / colorSteps;
    const gain = lq / Math.max(l, 0.02);
    const { idx, p: pe } = mapPalette(sr * gain, sg * gain, sb * gain);
    const bandF = fract(lg * colorSteps);
    const nIdx = Math.max(0, Math.min(palCount - 1, grad + (l - lq) > 0 ? idx + 1 : idx - 1));
    const pn = pal[nIdx];
    const mAmt = smoothstep(0.35, 0.65, bandF) * uGrad * 0.85;
    return {
      r: mix(pe.r, pn.r, mAmt),
      g: mix(pe.g, pn.g, mAmt),
      b: mix(pe.b, pn.b, mAmt),
      lq,
    };
  };

  const pxX = 1 / w;
  const pxY = 1 / h;
  const off = uOffset * 7;
  const offRx = -off * pxX;
  const offRy = off * 0.3 * pxY;
  const offBx = off * pxX;
  const offBy = -off * 0.3 * pxY;

  const e0 = mix(0.34, 0.07, uInk);
  const e1 = mix(0.72, 0.3, uInk);
  const spread = 1 + uEdge * 5 + uBleed * 3;
  const he0 = e0 * (1 - 0.45 * uBleed);
  const he1 = e1 * (1 + 0.4 * uBleed);
  const haloMul = mix(0.5, 1, Math.max(uEdge, uBleed * 0.7));
  const inkMul = Math.min(1, uInk * 2.2);

  const dotScale = mix(340, 45, uTexScale);
  const ts = mix(7, 0.8, uTexScale);
  const aspect = w / h;

  for (let y = 0; y < h; y++) {
    const uvy = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const uvx = (x + 0.5) / w;
      const plR = evalPlate(uvx + offRx, uvy + offRy);
      const plG = evalPlate(uvx, uvy);
      const plB = evalPlate(uvx + offBx, uvy + offBy);

      const inkCore = smoothstep(e0, e1, sobelMag(uvx, uvy, pxX, pxY));
      const halo = smoothstep(he0, he1, sobelMag(uvx, uvy, pxX * spread, pxY * spread)) * haloMul;
      const ink = clamp01(Math.max(inkCore, halo) * inkMul);

      const qx = uvx * aspect;
      const qy = uvy;
      const rpx = (0.87 * qx - 0.5 * qy) * dotScale;
      const rpy = (0.5 * qx + 0.87 * qy) * dotScale;
      const cellDist = Math.hypot(fract(rpx) - 0.5, fract(rpy) - 0.5);
      const darkness = 1 - plG.lq;
      const dotR = mix(0.02, 0.62, clamp01(darkness * 1.15));
      const dotCov = smoothstep(dotR + 0.06, dotR - 0.02, cellDist);
      const dots = clamp01(dotCov * uHalftone * (0.35 + 0.65 * darkness));

      const pcx = ((uvx * w) / 320) * ts;
      const pcy = ((uvy * h) / 320) * ts;
      const grain = ukFbm(pcx * 6, pcy * 6);
      const fibre = ukFbm(pcx * 0.4, pcy * 9);
      const paperN = mix(1, (0.6 + 0.62 * grain) * (0.86 + 0.28 * fibre), uPaper);

      let cr = plR.r * paperN;
      let cg = plG.g * paperN;
      let cb = plB.b * paperN;
      cr = mix(cr, inkCol.r, dots);
      cg = mix(cg, inkCol.g, dots);
      cb = mix(cb, inkCol.b, dots);
      cr = mix(cr, inkCol.r, ink);
      cg = mix(cg, inkCol.g, ink);
      cb = mix(cb, inkCol.b, ink);

      const idx = (y * w + x) << 2;
      data[idx] = clampByte(cr * 255);
      data[idx + 1] = clampByte(cg * 255);
      data[idx + 2] = clampByte(cb * 255);
    }
  }
}

export const ukiyoeEffect: EffectDescriptor<UkiyoeParams> = {
  id: 'ukiyoe',
  name: 'Ukiyo-e Woodblock',
  category: 'print',
  description: 'Japanese multi-block woodcut with bokashi ink wipe, 3-plate misregistration, carved outlines, and kozo fibres.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'palette',
      label: 'Pigment Set',
      type: 'select',
      options: [
        { value: 'ukiyoBlue', label: 'Hokusai Indigo' },
        { value: 'sunsetMountain', label: 'Red Fuji Sunset' },
        { value: 'sakura', label: 'Sakura Blossom' },
        { value: 'nightPrint', label: 'Night Indigo' },
      ],
      defaultValue: 'ukiyoBlue',
    },
    { id: 'colorSteps', label: 'Tonal Steps', type: 'range', min: 2, max: 12, step: 1, defaultValue: 6 },
    { id: 'inkStrength', label: 'Carved Outline', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'edgeThickness', label: 'Edge Thickness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'gradient', label: 'Bokashi Fade', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'halftone', label: 'Shadow Dots', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'paperGrain', label: 'Washi Fibres', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'inkBleed', label: 'Ink Bleed', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'printOffset', label: 'Plate Offset', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'texScale', label: 'Grain Size', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
  ],
  defaultParams: {
    palette: 'ukiyoBlue',
    colorSteps: 6,
    inkStrength: 60,
    edgeThickness: 45,
    gradient: 55,
    paperGrain: 50,
    halftone: 35,
    inkBleed: 40,
    printOffset: 30,
    texScale: 50,
  },
  apply: applyUkiyoe,
};

// ---------------------------------------------------------------------------
// 7. Paper Shaders CMYK Halftone Dots (1citd renderPaperHalftone)
// ---------------------------------------------------------------------------
export interface HalftoneCmykDropsParams {
  screenType: 'dots' | 'ink' | 'sharp';
  size: number;         // 0..1
  contrast: number;     // 0.2..2.0
  softness: number;     // 0..1
  gridNoise: number;    // 0..1
  grainSize: number;    // 0..1
  grainMixer: number;   // 0..1
  grainOverlay: number; // 0..1
  floodC: number;       // 0..0.5
  gainC: number;        // 0..1
  colorBack: string;
  colorC: string;
  colorM: string;
  colorY: string;
  colorK: string;
}

function applyHalftoneCmykDrops(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  p: HalftoneCmykDropsParams
): void {
  const src = new Uint8ClampedArray(data);
  const typeId = p.screenType === 'dots' ? 0 : p.screenType === 'ink' ? 1 : 2;
  const isJoined = typeId > 0;
  const uSize = clamp01(p.size ?? 0.2);
  const uContrast = Math.max(0.2, Math.min(2.0, p.contrast ?? 1.25));
  const uSoft = clamp01(p.softness ?? 0.4);
  const uGridNoise = clamp01(p.gridNoise ?? 0.45);
  const uGrainSize = clamp01(p.grainSize ?? 0.5);
  const uGrainMixer = clamp01(p.grainMixer ?? 0.15);
  const uGrainOverlay = clamp01(p.grainOverlay ?? 0.1);
  const uFloodC = p.floodC ?? 0.15;
  const uGainC = p.gainC ?? 0.3;
  const uGainY = 0.2;

  const backRgb = parseHexRgb(p.colorBack ?? '#fffaf0', [255, 250, 240]).map((c) => c / 255);
  const cRgb = parseHexRgb(p.colorC ?? '#59afc5', [89, 175, 197]).map((c) => c / 255);
  const mRgb = parseHexRgb(p.colorM ?? '#d8697c', [216, 105, 124]).map((c) => c / 255);
  const yRgb = parseHexRgb(p.colorY ?? '#fad85c', [250, 216, 92]).map((c) => c / 255);
  const kRgb = parseHexRgb(p.colorK ?? '#2d2823', [45, 40, 35]).map((c) => c / 255);

  const hash23 = (px: number, py: number): [number, number, number] => {
    let x = fract(px * 0.3183099) + 0.1;
    let y = fract(py * 0.3678794) + 0.1;
    let z = fract(px * 0.3141592) + 0.1;
    const d = x * (y + 19.19) + y * (z + 19.19) + z * (x + 19.19);
    x += d;
    y += d;
    z += d;
    return [fract(x * y), fract(y * z), fract(z * x)];
  };

  const valueNoise3 = (sx: number, sy: number): [number, number, number] => {
    const ix = Math.floor(sx);
    const iy = Math.floor(sy);
    const fx = sx - ix;
    const fy = sy - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash23(ix, iy);
    const b = hash23(ix + 1, iy);
    const c = hash23(ix, iy + 1);
    const d = hash23(ix + 1, iy + 1);
    return [
      mix(mix(a[0], b[0], ux), mix(c[0], d[0], ux), uy),
      mix(mix(a[1], b[1], ux), mix(c[1], d[1], ux), uy),
      mix(mix(a[2], b[2], ux), mix(c[2], d[2], ux), uy),
    ];
  };

  const sampleUV = (uvx: number, uvy: number): [number, number, number, number] => {
    if (uvx < 0 || uvx > 1 || uvy < 0 || uvy > 1) {
      const cx = clamp01(uvx) * (w - 1);
      const cy = clamp01(uvy) * (h - 1);
      const i = ((cy | 0) * w + (cx | 0)) << 2;
      return [src[i] / 255, src[i + 1] / 255, src[i + 2] / 255, 0];
    }
    const px = uvx * (w - 1);
    const py = uvy * (h - 1);
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const fx = px - x0;
    const fy = py - y0;
    const i00 = (y0 * w + x0) << 2;
    const i10 = (y0 * w + x1) << 2;
    const i01 = (y1 * w + x0) << 2;
    const i11 = (y1 * w + x1) << 2;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    return [
      (src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11) / 255,
      (src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11) / 255,
      (src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11) / 255,
      1,
    ];
  };

  const getCmyk = (r: number, g: number, b: number, a: number): [number, number, number, number] => {
    const cr = clamp01((r - 0.5) * uContrast + 0.5);
    const cg = clamp01((g - 0.5) * uContrast + 0.5);
    const cb = clamp01((b - 0.5) * uContrast + 0.5);
    const maxR = Math.max(cr, cg, cb);
    if (maxR <= 1e-5) return [0, 0, 0, a];
    return [((maxR - cr) / maxR) * a, ((maxR - cg) / maxR) * a, ((maxR - cb) / maxR) * a, (1 - maxR) * a];
  };

  const aspect = w / h;
  const cellsPerSide = mix(400, 7, Math.pow(uSize, 0.7));
  const cellSizeY = 1 / cellsPerSide;
  const padX = cellSizeY / aspect;
  const padY = cellSizeY;
  const generalComp =
    0.1 * uSoft + 0.1 * uGridNoise + 0.1 * (typeId < 0.5 ? 1 : 0) * (1.5 - uSoft);
  const grainScaleX = mix(2000, 200, uGrainSize);
  const grainScaleY = grainScaleX / aspect;

  // Screen parameters for C(15°), M(75°), Y(0°), K(45°)
  const plates = [
    { cosA: 0.9659258, sinA: 0.258819, shift: -0.5, flood: uFloodC, gain: uGainC, chIdx: 0 },
    { cosA: 0.258819, sinA: 0.9659258, shift: -0.25, flood: 0, gain: 0, chIdx: 1 },
    { cosA: 1.0, sinA: 0.0, shift: 0.2, flood: 0, gain: uGainY, chIdx: 2 },
    { cosA: 0.7071068, sinA: 0.7071068, shift: 0.0, flood: 0, gain: 0, chIdx: 3 },
  ];

  const colorMask = (
    posX: number,
    posY: number,
    ccX: number,
    ccY: number,
    rad: number,
    trans: number,
    grain: number,
    addon: number,
    gain: number
  ): number => {
    const dist = Math.hypot(posX - ccX, posY - ccY);
    let radius = rad * (1 + generalComp);
    radius += 0.15 + gain * radius;
    radius = Math.max(0, radius);
    radius = mix(0, radius, trans);
    radius += addon;
    radius *= 1 - grain;
    if (radius <= 1e-6) return 0;
    let mask = 1 - smoothstep(0, radius, dist);
    if (isJoined) {
      mask = Math.pow(mask, 1.2);
    } else {
      mask = smoothstep(0.5 - 0.5 * uSoft, 0.51 + 0.49 * uSoft, mask);
    }
    mask *= mix(1, mix(0.5, 1, 1.5 * radius), uSoft);
    return mask;
  };

  const applyInk = (paper: [number, number, number], ink: number[], cov: number) => {
    const c = clamp01(cov);
    paper[0] *= mix(1, ink[0], c);
    paper[1] *= mix(1, ink[1], c);
    paper[2] *= mix(1, ink[2], c);
  };

  const rgTmp: [number, number] = [0, 0];

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const gX = (u - 0.5) / padX;
      const gY = (v - 0.5) / padY;

      const inside =
        smoothstep(-padX, 0, u) *
        smoothstep(1 + padX, 1, u) *
        smoothstep(-padY, 0, v) *
        smoothstep(1 + padY, 1, v);

      const nv = valueNoise3((u - 0.5) * grainScaleX + 0.5, (v - 0.5) * grainScaleY + 0.5);
      const grain = smoothstep(0.55, 1, nv[0]) * uGrainMixer;

      const outMask = [0, 0, 0, 0];

      if (typeId < 1.5) {
        for (let pIdx = 0; pIdx < 4; pIdx++) {
          const pl = plates[pIdx];
          const pxGrid = pl.cosA * gX - pl.sinA * gY + pl.shift;
          const pyGrid = pl.sinA * gX + pl.cosA * gY + pl.shift;
          const bx = Math.floor(pxGrid);
          const by = Math.floor(pyGrid);
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const baseCx = bx + 0.5 + dx;
              const baseCy = by + 0.5 + dy;
              gfHash22(baseCx + pIdx * 50, baseCy + pIdx * 50, rgTmp);
              const ccX = baseCx + (rgTmp[0] - 0.5) * uGridNoise;
              const ccY = baseCy + (rgTmp[1] - 0.5) * uGridNoise;
              const sxG = pl.cosA * (ccX - pl.shift) + pl.sinA * (ccY - pl.shift);
              const syG = -pl.sinA * (ccX - pl.shift) + pl.cosA * (ccY - pl.shift);
              const sU = sxG * padX + 0.5;
              const sV = syG * padY + 0.5;
              const [tr, tg, tb, ta] = sampleUV(sU, sV);
              const cmyk = getCmyk(tr, tg, tb, ta);
              outMask[pIdx] += colorMask(
                pxGrid,
                pyGrid,
                ccX,
                ccY,
                cmyk[pIdx],
                inside * ta,
                grain,
                pl.flood,
                pl.gain
              );
            }
          }
        }
      } else {
        const sIdx = (y * w + x) << 2;
        const cmyk = getCmyk(src[sIdx] / 255, src[sIdx + 1] / 255, src[sIdx + 2] / 255, 1);
        for (let pIdx = 0; pIdx < 4; pIdx++) {
          const pl = plates[pIdx];
          const pxGrid = pl.cosA * gX - pl.sinA * gY + pl.shift;
          const pyGrid = pl.sinA * gX + pl.cosA * gY + pl.shift;
          const bx = Math.floor(pxGrid);
          const by = Math.floor(pyGrid);
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const baseCx = bx + 0.5 + dx;
              const baseCy = by + 0.5 + dy;
              gfHash22(baseCx + pIdx * 50, baseCy + pIdx * 50, rgTmp);
              const ccX = baseCx + (rgTmp[0] - 0.5) * uGridNoise;
              const ccY = baseCy + (rgTmp[1] - 0.5) * uGridNoise;
              outMask[pIdx] += colorMask(
                pxGrid,
                pyGrid,
                ccX,
                ccY,
                cmyk[pIdx],
                inside,
                grain,
                pl.flood,
                pl.gain
              );
            }
          }
        }
      }

      if (isJoined) {
        const th = 0.5;
        const sLeft = th * uSoft;
        const sRight = (1 - th) * uSoft + 0.01;
        for (let k = 0; k < 4; k++) {
          outMask[k] = smoothstep(th - sLeft - 0.02, th + sRight, outMask[k]);
        }
      }

      const paper: [number, number, number] = [1, 1, 1];
      applyInk(paper, kRgb, outMask[3]);
      applyInk(paper, cRgb, outMask[0]);
      applyInk(paper, mRgb, outMask[1]);
      applyInk(paper, yRgb, outMask[2]);

      const shape = clamp01(Math.max(outMask[0], outMask[1], outMask[2], outMask[3]));
      let cr = mix(backRgb[0], paper[0], shape);
      let cg = mix(backRgb[1], paper[1], shape);
      let cb = mix(backRgb[2], paper[2], shape);

      const gOver = Math.pow(mix(nv[1], nv[2], 0.5), 1.3);
      const gV = gOver * 2 - 1;
      const gCol = gV >= 0 ? 1 : 0;
      const gStr = Math.pow(uGrainOverlay * Math.abs(gV), 0.8);
      cr = mix(cr, gCol, 0.5 * gStr);
      cg = mix(cg, gCol, 0.5 * gStr);
      cb = mix(cb, gCol, 0.5 * gStr);

      const idx = (y * w + x) << 2;
      data[idx] = clampByte(cr * 255);
      data[idx + 1] = clampByte(cg * 255);
      data[idx + 2] = clampByte(cb * 255);
    }
  }
}

export const halftoneCmykDropsEffect: EffectDescriptor<HalftoneCmykDropsParams> = {
  id: 'halftone_cmyk_drops',
  name: 'CMYK Halftone Dots',
  category: 'print',
  description: '4-angle stochastic Paper Shaders CMYK halftone rosette with flood/gain ink pooling and paper grain.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'screenType',
      label: 'Dot Behavior',
      type: 'select',
      options: [
        { value: 'dots', label: 'Separate Dots' },
        { value: 'ink', label: 'Joined Ink Pool' },
        { value: 'sharp', label: 'Sharp Source' },
      ],
      defaultValue: 'sharp',
    },
    { id: 'size', label: 'Dot Scale', type: 'range', min: 0.02, max: 1.0, step: 0.01, defaultValue: 0.2 },
    { id: 'contrast', label: 'Ink Contrast', type: 'range', min: 0.2, max: 2.0, step: 0.05, defaultValue: 1.25 },
    { id: 'softness', label: 'Edge Softness', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.4 },
    { id: 'gridNoise', label: 'Screen Jitter', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.45 },
    { id: 'grainSize', label: 'Grain Size', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.5 },
    { id: 'grainMixer', label: 'Dot Erosion', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.15 },
    { id: 'grainOverlay', label: 'Paper Grain', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.1 },
    { id: 'floodC', label: 'Cyan Flood', type: 'range', min: 0, max: 0.5, step: 0.01, defaultValue: 0.15 },
    { id: 'gainC', label: 'Cyan Gain', type: 'range', min: 0, max: 1, step: 0.02, defaultValue: 0.3 },
    { id: 'colorBack', label: 'Paper Stock', type: 'color', defaultValue: '#fffaf0' },
    { id: 'colorC', label: 'Cyan Ink', type: 'color', defaultValue: '#59afc5' },
    { id: 'colorM', label: 'Magenta Ink', type: 'color', defaultValue: '#d8697c' },
    { id: 'colorY', label: 'Yellow Ink', type: 'color', defaultValue: '#fad85c' },
    { id: 'colorK', label: 'Key Black Ink', type: 'color', defaultValue: '#2d2823' },
  ],
  defaultParams: {
    screenType: 'sharp',
    size: 0.2,
    contrast: 1.25,
    softness: 0.4,
    gridNoise: 0.45,
    grainSize: 0.5,
    grainMixer: 0.15,
    grainOverlay: 0.1,
    floodC: 0.15,
    gainC: 0.3,
    colorBack: '#fffaf0',
    colorC: '#59afc5',
    colorM: '#d8697c',
    colorY: '#fad85c',
    colorK: '#2d2823',
  },
  apply: applyHalftoneCmykDrops,
};

// ---------------------------------------------------------------------------
// 8. Shaped Halftone Screen (1citd renderHalftone #27 - 14 shapes + 11 screens)
// ---------------------------------------------------------------------------
export type HalftoneScreenShape =
  | 'circle' | 'ellipse' | 'square' | 'diamond' | 'triangle' | 'ring'
  | 'plus' | 'xmark' | 'hexagon' | 'star5' | 'sparkle4' | 'heart' | 'petal' | 'dash';

export type HalftoneScreenTexture =
  | 'dots' | 'checker' | 'stripesV' | 'stripesH' | 'diagonal' | 'crosshatch'
  | 'grid' | 'brick' | 'triangle' | 'dash' | 'rings' | 'plus';

export interface HalftoneScreenGfParams {
  cellSize: number;  // 4..48
  texture: HalftoneScreenTexture;
  shape: HalftoneScreenShape;
  angle: number;     // -90..90 deg
  contrast: number;  // 0..100
  spread: number;    // 0..100
  sharpness: number; // 0..100
  colorMode: 'mono' | 'source';
  inkColor: string;
  paperColor: string;
}

const HT_SHAPE_ID: Record<HalftoneScreenShape, number> = {
  circle: 0, ellipse: 1, square: 2, diamond: 3, triangle: 4, ring: 5,
  plus: 6, xmark: 7, hexagon: 8, star5: 9, sparkle4: 10, heart: 11, petal: 12, dash: 13,
};

const HT_SHAPE_COMP = [1.0, 1.12, 0.92, 1.14, 1.28, 1.35, 1.2, 1.2, 0.92, 1.34, 1.4, 1.1, 1.24, 1.1];

const HT_TEX_ID: Record<HalftoneScreenTexture, number> = {
  dots: 0, checker: 1, stripesV: 2, stripesH: 3, diagonal: 4, crosshatch: 5,
  grid: 6, brick: 7, triangle: 8, dash: 9, rings: 10, plus: 11,
};

function sdBox(px: number, py: number, bx: number, by: number): number {
  const dx = Math.abs(px) - bx;
  const dy = Math.abs(py) - by;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}

function sdTriangleGF(px0: number, py0: number): number {
  const k = 1.7320508;
  let px = Math.abs(px0) - 1.0;
  let py = py0 + 1.0 / k;
  if (px + k * py > 0) {
    const nx = (px - k * py) * 0.5;
    const ny = (-k * px - py) * 0.5;
    px = nx;
    py = ny;
  }
  px -= Math.min(0, Math.max(-2, px));
  const sgn = py >= 0 ? 1 : -1;
  return -Math.hypot(px, py) * sgn;
}

function sdNgon(px: number, py: number, n: number): number {
  const a = Math.atan2(px, py);
  const r = TAU / n;
  return Math.cos(Math.floor(0.5 + a / r) * r - a) * Math.hypot(px, py) - 1.0;
}

function sdStarGF(px0: number, py0: number, n: number, m: number): number {
  const an = PI / n;
  const en = PI / m;
  const acsX = Math.cos(an);
  const acsY = Math.sin(an);
  const ecsX = Math.cos(en);
  const ecsY = Math.sin(en);
  const modA = ((Math.atan2(px0, py0) % (2 * an)) + 2 * an) % (2 * an);
  const bn = modA - an;
  const len = Math.hypot(px0, py0);
  let px = len * Math.cos(bn) - acsX;
  let py = len * Math.abs(Math.sin(bn)) - acsY;
  const d = -(px * ecsX + py * ecsY);
  const lim = acsY / ecsY;
  const cl = d < 0 ? 0 : d > lim ? lim : d;
  px += ecsX * cl;
  py += ecsY * cl;
  const sgn = px >= 0 ? 1 : -1;
  return Math.hypot(px, py) * sgn;
}

function sdPlusGF(px: number, py: number, t: number): number {
  return Math.min(sdBox(px, py, 1.0, t), sdBox(px, py, t, 1.0));
}

function sdHeartGF(px: number, py: number): number {
  const S = 0.587;
  const qx = Math.abs(px) * S;
  const qy = -py * S + 0.5518;
  let d: number;
  if (qy + qx > 1.0) {
    d = Math.hypot(qx - 0.25, qy - 0.75) - 0.35355339;
  } else {
    const d1 = qx * qx + (qy - 1) * (qy - 1);
    const t = Math.max(qx + qy, 0) * 0.5;
    const d2 = (qx - t) * (qx - t) + (qy - t) * (qy - t);
    const sgn = qx - qy >= 0 ? 1 : -1;
    d = Math.sqrt(Math.min(d1, d2)) * sgn;
  }
  return d / S;
}

function dotAlphaGF(px: number, py: number, aa: number, shapeId: number): number {
  let sd: number;
  if (shapeId === 0) sd = Math.hypot(px, py) - 1.0;
  else if (shapeId === 1) sd = Math.hypot(px, py * 1.55) - 1.0;
  else if (shapeId === 2) sd = sdBox(px, py, 0.88, 0.88);
  else if (shapeId === 3) sd = (Math.abs(px) + Math.abs(py) - 1.0) * 0.70710678;
  else if (shapeId === 4) sd = sdTriangleGF(px * 0.9, -py * 0.9);
  else if (shapeId === 5) sd = Math.abs(Math.hypot(px, py) - 0.72) - 0.28;
  else if (shapeId === 6) sd = sdPlusGF(px, py, 0.34);
  else if (shapeId === 7) {
    const c = 0.70710678;
    sd = sdPlusGF(px * c - py * c, px * c + py * c, 0.3);
  } else if (shapeId === 8) sd = sdNgon(px, py, 6) * 0.86;
  else if (shapeId === 9) sd = sdStarGF(px, -py, 5, 2.4);
  else if (shapeId === 10) sd = sdStarGF(px, -py, 4, 2.0);
  else if (shapeId === 11) sd = sdHeartGF(px, py);
  else if (shapeId === 12) {
    const r = Math.hypot(px, py);
    const th = Math.atan2(py, px);
    const lobe = Math.pow(Math.abs(Math.cos(2 * th)), 0.9);
    sd = r - mix(0.18, 1.0, lobe);
  } else {
    sd = sdBox(px, py, 1.0, 0.34);
  }
  return 1 - smoothstep(-aa, aa, sd);
}

function patternThrGF(gx: number, gy: number, C: number, texId: number): number {
  const lfx = fract(gx / C) - 0.5;
  const lfy = fract(gy / C) - 0.5;
  const par = (((Math.floor(gx / C) + Math.floor(gy / C)) % 2) + 2) % 2;
  if (texId === 1) {
    const box = Math.max(Math.abs(lfx), Math.abs(lfy)) * 2;
    return par === 0 ? box : 1 - box;
  } else if (texId === 2) {
    return Math.abs(lfx) * 2;
  } else if (texId === 3) {
    return Math.abs(lfy) * 2;
  } else if (texId === 4) {
    return Math.abs(fract((gx + gy) / C) - 0.5) * 2;
  } else if (texId === 5) {
    const a = Math.abs(fract((gx + gy) / C) - 0.5) * 2;
    const b = Math.abs(fract((gx - gy) / C) - 0.5) * 2;
    return Math.min(a, b);
  } else if (texId === 6) {
    return 1 - Math.max(Math.abs(lfx), Math.abs(lfy)) * 2;
  } else if (texId === 7) {
    const ox = (((Math.floor(gy / C) % 2) + 2) % 2) * 0.5;
    const bx = fract(gx / C + ox) - 0.5;
    return 1 - Math.max(Math.abs(bx), Math.abs(lfy)) * 2;
  } else if (texId === 8) {
    return clamp01(sdTriangleGF(lfx * 1.7, -lfy * 1.7) * 0.7 + 0.5);
  } else if (texId === 9) {
    const bar = Math.abs(lfy) * 2.6;
    const gap = Math.abs(fract(gx / C) - 0.5) * 2 - 0.35;
    return Math.max(bar, gap);
  } else if (texId === 10) {
    return Math.abs(fract(Math.hypot(lfx, lfy) * 4) - 0.5) * 2;
  } else if (texId === 11) {
    return clamp01(sdPlusGF(lfx * 2, lfy * 2, 0.34) * 0.9 + 0.5);
  }
  return Math.hypot(lfx, lfy) * 2;
}

function applyHalftoneScreenGf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  p: HalftoneScreenGfParams
): void {
  const src = new Uint8ClampedArray(data);
  const cellPx = Math.max(4, Math.min(48, p.cellSize ?? 14));
  const texId = HT_TEX_ID[p.texture ?? 'dots'] ?? 0;
  const shapeId = HT_SHAPE_ID[p.shape ?? 'circle'] ?? 0;
  const comp = HT_SHAPE_COMP[shapeId] ?? 1.0;
  const ang = ((p.angle ?? 15) * PI) / 180;
  const ac = Math.cos(ang);
  const as = Math.sin(ang);
  const gamma = 0.55 + 1.65 * clamp01((p.contrast ?? 50) / 100);
  const density = 100 / 85;
  const spread = 0.6 * clamp01((p.spread ?? 0) / 100);
  const sharp = clamp01((p.sharpness ?? 70) / 100);
  const isColor = p.colorMode === 'source';

  const inkR = parseHexRgb(p.inkColor ?? '#141414', [20, 20, 20]);
  const paperR = parseHexRgb(p.paperColor ?? '#f4f1e8', [244, 241, 232]);
  const uInk: [number, number, number] = [inkR[0] / 255, inkR[1] / 255, inkR[2] / 255];
  const uPaper: [number, number, number] = [paperR[0] / 255, paperR[1] / 255, paperR[2] / 255];

  const sample01 = (sx: number, sy: number): [number, number, number] => {
    const x = Math.min(w - 1, Math.max(0, sx)) | 0;
    const y = Math.min(h - 1, Math.max(0, sy)) | 0;
    const i = (y * w + x) << 2;
    return [src[i] / 255, src[i + 1] / 255, src[i + 2] / 255];
  };

  const cellColor = (ccX: number, ccY: number): [number, number, number] => {
    const o = cellPx * 0.25;
    const c0 = sample01(ccX, ccY);
    const c1 = sample01(ccX + o, ccY + o);
    const c2 = sample01(ccX - o, ccY - o);
    const c3 = sample01(ccX + o, ccY - o);
    const c4 = sample01(ccX - o, ccY + o);
    return [
      c0[0] * 0.4 + (c1[0] + c2[0] + c3[0] + c4[0]) * 0.15,
      c0[1] * 0.4 + (c1[1] + c2[1] + c3[1] + c4[1]) * 0.15,
      c0[2] * 0.4 + (c1[2] + c2[2] + c3[2] + c4[2]) * 0.15,
    ];
  };

  const cxMid = w * 0.5;
  const cyMid = h * 0.5;
  const aaTex = mix(0.16, 0.02, sharp);
  const aaBase = mix(2.4, 0.7, sharp);

  const inkFromSample = (c: [number, number, number], lum: number): [number, number, number] => {
    if (!isColor) return uInk;
    const lift = 0.5 + 0.5 * smoothstep(0, 0.9, lum);
    return [
      clamp01(mix(lum, c[0], 1.25)) * lift,
      clamp01(mix(lum, c[1], 1.25)) * lift,
      clamp01(mix(lum, c[2], 1.25)) * lift,
    ];
  };

  for (let y = 0; y < h; y++) {
    const py = y + 0.5;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const idx = (y * w + x) << 2;
      const sr = src[idx] / 255;
      const sg = src[idx + 1] / 255;
      const sb = src[idx + 2] / 255;
      const sLum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
      const pr = uPaper[0] * (0.97 + 0.03 * (isColor ? sr : sLum));
      const pg = uPaper[1] * (0.97 + 0.03 * (isColor ? sg : sLum));
      const pb = uPaper[2] * (0.97 + 0.03 * (isColor ? sb : sLum));

      const gpxX = ac * (px - cxMid) - as * (py - cyMid) + cxMid;
      const gpxY = as * (px - cxMid) + ac * (py - cyMid) + cyMid;

      if (texId > 0) {
        const cellCX = (Math.floor(gpxX / cellPx) + 0.5) * cellPx;
        const cellCY = (Math.floor(gpxY / cellPx) + 0.5) * cellPx;
        const ccX = ac * (cellCX - cxMid) + as * (cellCY - cyMid) + cxMid;
        const ccY = -as * (cellCX - cxMid) + ac * (cellCY - cyMid) + cyMid;
        const c = cellColor(ccX, ccY);
        const lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
        const cov = clamp01(Math.pow(1 - lum, gamma) * density + spread);
        const thr = patternThrGF(gpxX, gpxY, cellPx, texId);
        const a = 1 - smoothstep(cov - aaTex, cov + aaTex, thr);
        const ink = inkFromSample(c, lum);
        data[idx] = clampByte(mix(pr, ink[0], a) * 255);
        data[idx + 1] = clampByte(mix(pg, ink[1], a) * 255);
        data[idx + 2] = clampByte(mix(pb, ink[2], a) * 255);
        continue;
      }

      let bestA = 0;
      let bestInk: [number, number, number] = uInk;
      const bx = Math.floor(gpxX / cellPx);
      const by = Math.floor(gpxY / cellPx);

      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const gccX = (bx + di + 0.5) * cellPx;
          const gccY = (by + dj + 0.5) * cellPx;
          const ccX = ac * (gccX - cxMid) + as * (gccY - cyMid) + cxMid;
          const ccY = -as * (gccX - cxMid) + ac * (gccY - cyMid) + cyMid;
          if (ccX < -cellPx || ccY < -cellPx || ccX > w + cellPx || ccY > h + cellPx) continue;
          const c = cellColor(ccX, ccY);
          const lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
          const cov = clamp01(Math.pow(1 - lum, gamma) * density + spread);
          if (cov < 0.004) continue;
          const r = Math.sqrt(cov) * 0.5 * cellPx * 1.32 * comp;
          if (r < 0.35) continue;
          const a = dotAlphaGF((gpxX - gccX) / r, (gpxY - gccY) / r, aaBase / r, shapeId);
          if (a <= bestA) continue;
          bestA = a;
          bestInk = inkFromSample(c, lum);
        }
      }

      data[idx] = clampByte(mix(pr, bestInk[0], bestA) * 255);
      data[idx + 1] = clampByte(mix(pg, bestInk[1], bestA) * 255);
      data[idx + 2] = clampByte(mix(pb, bestInk[2], bestA) * 255);
    }
  }
}

export const halftoneScreenGfEffect: EffectDescriptor<HalftoneScreenGfParams> = {
  id: 'halftone_screen_gf',
  name: 'Shaped Halftone Screen',
  category: 'print',
  description: 'GlyphForge SDF halftone with 14 custom dot geometries and 11 ordered screen textures.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Cell Size', type: 'range', min: 4, max: 48, step: 0.5, defaultValue: 14, unit: 'px' },
    {
      id: 'texture',
      label: 'Screen Pattern',
      type: 'select',
      options: [
        { value: 'dots', label: 'Sized Dots' },
        { value: 'checker', label: 'Checkerboard' },
        { value: 'stripesV', label: 'Vertical Stripes' },
        { value: 'stripesH', label: 'Horizontal Stripes' },
        { value: 'diagonal', label: 'Diagonal Stripes' },
        { value: 'crosshatch', label: 'Crosshatch Screen' },
        { value: 'grid', label: 'Grid Mesh' },
        { value: 'brick', label: 'Brick Offset' },
        { value: 'triangle', label: 'Triangle Tile' },
        { value: 'dash', label: 'Dashes' },
        { value: 'rings', label: 'Concentric Rings' },
        { value: 'plus', label: 'Plus Grid' },
      ],
      defaultValue: 'dots',
    },
    {
      id: 'shape',
      label: 'Dot Shape',
      type: 'select',
      options: [
        { value: 'circle', label: 'Circle' },
        { value: 'ellipse', label: 'Ellipse' },
        { value: 'square', label: 'Square' },
        { value: 'diamond', label: 'Diamond' },
        { value: 'triangle', label: 'Triangle' },
        { value: 'ring', label: 'Ring' },
        { value: 'plus', label: 'Plus (+)' },
        { value: 'xmark', label: 'Cross (X)' },
        { value: 'hexagon', label: 'Hexagon' },
        { value: 'star5', label: '5-Point Star' },
        { value: 'sparkle4', label: '4-Point Sparkle' },
        { value: 'heart', label: 'Heart' },
        { value: 'petal', label: '4-Lobe Petal' },
        { value: 'dash', label: 'Dash Pill' },
      ],
      defaultValue: 'circle',
    },
    { id: 'angle', label: 'Screen Angle', type: 'range', min: -90, max: 90, step: 1, defaultValue: 15, unit: '°' },
    { id: 'contrast', label: 'Gamma Contrast', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'spread', label: 'Dot Gain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'sharpness', label: 'Edge Sharpness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    {
      id: 'colorMode',
      label: 'Color Mode',
      type: 'select',
      options: [
        { value: 'mono', label: 'Mono Ink' },
        { value: 'source', label: 'Source Color' },
      ],
      defaultValue: 'mono',
    },
    { id: 'inkColor', label: 'Mono Ink', type: 'color', defaultValue: '#141414' },
    { id: 'paperColor', label: 'Paper Tone', type: 'color', defaultValue: '#f4f1e8' },
  ],
  defaultParams: {
    cellSize: 14,
    texture: 'dots',
    shape: 'circle',
    angle: 15,
    contrast: 50,
    spread: 0,
    sharpness: 70,
    colorMode: 'mono',
    inkColor: '#141414',
    paperColor: '#f4f1e8',
  },
  apply: applyHalftoneScreenGf,
};

// ---------------------------------------------------------------------------
// 9. Risograph 3-Gun Screen (1citd renderRisograph)
// ---------------------------------------------------------------------------
export interface RisographGfParams {
  cellSize: number;  // 3..32 px
  angle: number;     // -90..90 deg
  regOffset: number; // 0..100 %
  levels: number;    // 2..8
  chroma: number;    // 0..300 %
  gain: number;      // 0.5..3.0
  grain: number;     // 0..100 %
}

const RISO_GUNS = [
  [1.0, 0.05, 0.06],
  [0.04, 0.95, 0.3],
  [0.1, 0.13, 1.0],
];

const RISO_REG_DIR = [
  [-1.0, 0.5],
  [1.0, -0.6],
  [0.2, 1.0],
];

function applyRisographGf(data: Uint8ClampedArray, w: number, h: number, p: RisographGfParams): void {
  const src = new Uint8ClampedArray(data);
  const htPx = Math.max(3, p.cellSize ?? 9);
  const uMaxCell = Math.min(htPx, 14);
  const uReg = ((p.regOffset ?? 35) / 100) * uMaxCell * 0.6;
  const uLevels = Math.max(2, Math.min(8, Math.round(p.levels ?? 6)));
  const uChroma = (p.chroma ?? 200) / 100;
  const uGain = Math.max(0.5, Math.min(3, p.gain ?? 1.5));
  const uGrain = clamp01((p.grain ?? 20) / 100);
  const baseRad = ((p.angle ?? 0) * PI) / 180;
  const deg = PI / 180;
  const angs = [15 * deg + baseRad, 75 * deg + baseRad, baseRad];
  const aa = 1.2 / htPx;
  const maxR = 0.66;

  const sampleGun = (x: number, y: number, ch: number): number => {
    const sx = Math.min(w - 1, Math.max(0, x)) | 0;
    const sy = Math.min(h - 1, Math.max(0, y)) | 0;
    const i = (sy * w + sx) << 2;
    const r = src[i] / 255;
    const g = src[i + 1] / 255;
    const b = src[i + 2] / 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const s0 = Math.max(0, mix(l, r, uChroma));
    const s1 = Math.max(0, mix(l, g, uChroma));
    const s2 = Math.max(0, mix(l, b, uChroma));
    const m = Math.max(s0, s1, s2);
    const val = m > 1e-4 ? (ch === 0 ? s0 : ch === 1 ? s1 : s2) / m : 1;
    return clamp01(val * l * uGain);
  };

  for (let y = 0; y < h; y++) {
    const py = y + 0.5;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const blot = uGrain > 0 ? gfVNoise((px / htPx) * 0.22, (py / htPx) * 0.22) - 0.5 : 0;
      let colR = 0;
      let colG = 0;
      let colB = 0;

      for (let g = 0; g < 3; g++) {
        const spX = px + RISO_REG_DIR[g][0] * uReg;
        const spY = py + RISO_REG_DIR[g][1] * uReg;
        let v = sampleGun(spX, spY, g);
        v = Math.floor(v * uLevels + 0.5) / uLevels;
        const s = Math.sin(angs[g]);
        const c = Math.cos(angs[g]);
        const qx = (c * spX + s * spY) / htPx;
        const qy = (-s * spX + c * spY) / htPx;
        const gx = fract(qx) - 0.5;
        const gy = fract(qy) - 0.5;
        let rDot = Math.sqrt(clamp01(v)) * maxR;
        if (uGrain > 0) {
          const tooth = gfHash21(Math.floor(qx) * 1.7, Math.floor(qy) * 1.7) - 0.5;
          rDot *= 1 + (blot * 0.8 + tooth * 0.2) * uGrain;
          rDot = Math.min(rDot, maxR);
        }
        const ht = 1 - smoothstep(rDot - aa, rDot + aa, Math.hypot(gx, gy));
        colR += RISO_GUNS[g][0] * ht;
        colG += RISO_GUNS[g][1] * ht;
        colB += RISO_GUNS[g][2] * ht;
      }

      const over = Math.max(0, Math.max(colR, colG, colB) - 1);
      const idx = (y * w + x) << 2;
      data[idx] = clampByte(clamp01(colR + over) * 255);
      data[idx + 1] = clampByte(clamp01(colG + over) * 255);
      data[idx + 2] = clampByte(clamp01(colB + over) * 255);
    }
  }
}

export const risographGfEffect: EffectDescriptor<RisographGfParams> = {
  id: 'risograph_gf',
  name: 'Risograph 3-Gun Screen',
  category: 'print',
  description: 'Misregistered 3-plate phosphor/risograph halftone with luminance-preserving hue push and highlight spillover.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Screen Pitch', type: 'range', min: 3, max: 32, step: 0.5, defaultValue: 9, unit: 'px' },
    { id: 'angle', label: 'Screen Angle', type: 'range', min: -90, max: 90, step: 1, defaultValue: 0, unit: '°' },
    { id: 'regOffset', label: 'Misregistration', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'levels', label: 'Posterize Levels', type: 'range', min: 2, max: 8, step: 1, defaultValue: 6 },
    { id: 'chroma', label: 'Hue Push', type: 'range', min: 0, max: 300, step: 5, defaultValue: 200, unit: '%' },
    { id: 'gain', label: 'Gun Gain', type: 'range', min: 0.5, max: 3.0, step: 0.05, defaultValue: 1.5 },
    { id: 'grain', label: 'Drum Ink Boil', type: 'range', min: 0, max: 100, step: 1, defaultValue: 15, unit: '%' },
  ],
  defaultParams: { cellSize: 9, angle: 0, regOffset: 35, levels: 6, chroma: 200, gain: 1.5, grain: 15 },
  apply: applyRisographGf,
};

// ---------------------------------------------------------------------------
// 10. Sticker Cutout (01jp cutout)
// ---------------------------------------------------------------------------
export interface PaperCutoutParams {
  threshold: number;  // 0..100
  blur: number;       // 0..100
  insideStyle: 'smooth' | 'dither' | 'ascii';
  outline: number;    // 0..100
  feather: number;    // 0..100
  invertMask: boolean;
  outlineColor: string;
  bgColor: string;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const CUTOUT_RAMP = ' .:-=+*#%@';

function applyPaperCutout(data: Uint8ClampedArray, w: number, h: number, p: PaperCutoutParams): void {
  const src = new Uint8ClampedArray(data);
  const thrPct = clamp01((p.threshold ?? 45) / 100);
  const blurRadius = Math.round(((p.blur ?? 40) / 100) * 14);
  const style = p.insideStyle ?? 'smooth';
  const outlinePct = clamp01((p.outline ?? 30) / 100);
  const featherPct = clamp01((p.feather ?? 20) / 100);
  const invertMask = !!p.invertMask;
  const [or, og, ob] = parseHexRgb(p.outlineColor ?? '#ffffff', [255, 255, 255]);
  const [br, bg, bb] = parseHexRgb(p.bgColor ?? '#111318', [17, 19, 24]);

  // 1. Downsampled proxy (same M = clamp(w, 48, 340))
  const M = Math.max(48, Math.min(340, w));
  const R = Math.max(1, Math.round((M * h) / w));
  const k = new Uint8Array(M * R * 3);
  for (let y = 0; y < R; y++) {
    const sy = ((y * h) / R) | 0;
    for (let x = 0; x < M; x++) {
      const sx = ((x * w) / M) | 0;
      const si = (sy * w + sx) << 2;
      const di = (y * M + x) * 3;
      k[di] = src[si];
      k[di + 1] = src[si + 1];
      k[di + 2] = src[si + 2];
    }
  }

  // Border average background reference color
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let cnt = 0;
  const addPx = (idx: number) => {
    sumR += k[3 * idx];
    sumG += k[3 * idx + 1];
    sumB += k[3 * idx + 2];
    cnt++;
  };
  for (let x = 0; x < M; x++) {
    addPx(x);
    addPx((R - 1) * M + x);
  }
  for (let y = 0; y < R; y++) {
    addPx(y * M);
    addPx(y * M + M - 1);
  }
  const avgR = sumR / cnt;
  const avgG = sumG / cnt;
  const avgB = sumB / cnt;
  const distThr = 20 + thrPct * 230;

  // Border flood fill
  const mask = new Uint8Array(M * R);
  const stack = new Int32Array(M * R);
  let sp = 0;
  const push = (idx: number) => {
    if (mask[idx]) return;
    const d = Math.abs(k[3 * idx] - avgR) + Math.abs(k[3 * idx + 1] - avgG) + Math.abs(k[3 * idx + 2] - avgB);
    if (d < distThr) {
      mask[idx] = 1;
      stack[sp++] = idx;
    }
  };
  for (let x = 0; x < M; x++) {
    push(x);
    push((R - 1) * M + x);
  }
  for (let y = 0; y < R; y++) {
    push(y * M);
    push(y * M + M - 1);
  }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % M;
    const y = (idx / M) | 0;
    if (x > 0) push(idx - 1);
    if (x < M - 1) push(idx + 1);
    if (y > 0) push(idx - M);
    if (y < R - 1) push(idx + M);
  }

  if (invertMask) {
    for (let i = 0; i < M * R; i++) mask[i] = mask[i] ? 0 : 1;
  }

  // 3-4 Chamfer distance transform
  const q = new Float32Array(M * R);
  for (let i = 0; i < M * R; i++) q[i] = mask[i] ? 1e9 : 0;
  for (let y = 0; y < R; y++) {
    for (let x = 0; x < M; x++) {
      const i = y * M + x;
      let v = q[i];
      if (x > 0) v = Math.min(v, q[i - 1] + 3);
      if (y > 0) v = Math.min(v, q[i - M] + 3);
      if (x > 0 && y > 0) v = Math.min(v, q[i - M - 1] + 4);
      if (x < M - 1 && y > 0) v = Math.min(v, q[i - M + 1] + 4);
      q[i] = v;
    }
  }
  for (let y = R - 1; y >= 0; y--) {
    for (let x = M - 1; x >= 0; x--) {
      const i = y * M + x;
      let v = q[i];
      if (x < M - 1) v = Math.min(v, q[i + 1] + 3);
      if (y < R - 1) v = Math.min(v, q[i + M] + 3);
      if (x < M - 1 && y < R - 1) v = Math.min(v, q[i + M + 1] + 4);
      if (x > 0 && y < R - 1) v = Math.min(v, q[i + M - 1] + 4);
      q[i] = v;
    }
  }

  // Inside stylization buffer
  const inside = new Uint8ClampedArray(src);
  if (blurRadius > 0) gfBoxBlurRGBA(inside, w, h, blurRadius);
  if (style === 'dither') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) << 2;
        const bayer = (BAYER4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5;
        for (let c = 0; c < 3; c++) {
          const v = inside[i + c] / 255 + 0.5 * bayer;
          inside[i + c] = v <= 0.33 ? 0 : v <= 0.66 ? 128 : 255;
        }
      }
    }
  } else if (style === 'ascii') {
    const asciiSrc = new Uint8ClampedArray(inside);
    for (let i = 0; i < w * h * 4; i += 4) {
      inside[i] = Math.round(inside[i] * 0.5 + 10 * 0.5);
      inside[i + 1] = Math.round(inside[i + 1] * 0.5 + 12 * 0.5);
      inside[i + 2] = Math.round(inside[i + 2] * 0.5 + 16 * 0.5);
    }
    const cell = Math.max(6, Math.round(w / 120));
    for (let y = 0; y + cell <= h; y += cell) {
      for (let x = 0; x + cell <= w; x += cell) {
        const si = ((y + (cell >> 1)) * w + (x + (cell >> 1))) << 2;
        const lum = luma01(asciiSrc[si], asciiSrc[si + 1], asciiSrc[si + 2]);
        const ch = CUTOUT_RAMP[Math.min(CUTOUT_RAMP.length - 1, (lum * CUTOUT_RAMP.length) | 0)];
        if (ch !== ' ') {
          drawAsciiGlyph5x7(inside, w, h, ch, x, y, cell, asciiSrc[si], asciiSrc[si + 1], asciiSrc[si + 2]);
        }
      }
    }
  }

  const O = 3 + outlinePct * 0.11 * M * 3;
  const G = Math.max(1e-3, 3 + featherPct * 0.05 * M * 3);
  const sampleDist = (px: number, py: number): number => {
    const o = Math.max(0, Math.min(M - 2, (px * M) / w - 0.5));
    const u = Math.max(0, Math.min(R - 2, (py * R) / h - 0.5));
    const ix = o | 0;
    const iy = u | 0;
    const fx = clamp01(o - ix);
    const fy = clamp01(u - iy);
    const i = iy * M + ix;
    const top = q[i] + (q[i + 1] - q[i]) * fx;
    const bot = q[i + M] + (q[i + M + 1] - q[i + M]) * fx;
    return top + (bot - top) * fy;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) << 2;
      const d = sampleDist(x, y);
      let cr = br;
      let cg = bg;
      let cb = bb;
      if (d <= 1.5) {
        cr = inside[i];
        cg = inside[i + 1];
        cb = inside[i + 2];
      } else if (d <= O) {
        const t = clamp01((O - d) / G);
        cr = br + (or - br) * t;
        cg = bg + (og - bg) * t;
        cb = bb + (ob - bb) * t;
      }
      data[i] = clampByte(cr);
      data[i + 1] = clampByte(cg);
      data[i + 2] = clampByte(cb);
    }
  }
}

export const paperCutoutEffect: EffectDescriptor<PaperCutoutParams> = {
  id: 'paper_cutout',
  name: 'Sticker Cutout',
  category: 'print',
  description: 'Flood-fill subject extraction with chamfer die-cut sticker outline and stylized interior fill.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'threshold', label: 'Isolate Tolerance', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    {
      id: 'insideStyle',
      label: 'Interior Style',
      type: 'select',
      options: [
        { value: 'smooth', label: 'Smooth Blur' },
        { value: 'dither', label: 'Ordered Dither' },
        { value: 'ascii', label: 'ASCII Texture' },
      ],
      defaultValue: 'smooth',
    },
    { id: 'blur', label: 'Inside Blur', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'outline', label: 'Die-Cut Border', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'feather', label: 'Border Feather', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'invertMask', label: 'Invert Keep Mask', type: 'boolean', defaultValue: false },
    { id: 'outlineColor', label: 'Sticker Rim', type: 'color', defaultValue: '#ffffff' },
    { id: 'bgColor', label: 'Backdrop Color', type: 'color', defaultValue: '#111318' },
  ],
  defaultParams: {
    threshold: 45,
    blur: 40,
    insideStyle: 'smooth',
    outline: 30,
    feather: 20,
    invertMask: false,
    outlineColor: '#ffffff',
    bgColor: '#111318',
  },
  apply: applyPaperCutout,
};
