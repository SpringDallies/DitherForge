// DitherForge - Verbatim GlyphForge Paint, Flow, Stipple & Smudge Effects (Batch 5D-2)
// Deterministic pure-CPU implementations (1:1 parity with desktop Rust).

import type { EffectDescriptor } from '../types';
import {
  clamp01,
  clampByte,
  fract,
  gfBoxBlurFloat,
  gfSampleBilinearPx,
  luma01,
  luma255,
  parseHexRgb,
  PI,
  TAU,
} from '../glyphforgeMath';
import {
  drawCapsuleLine,
  fillCircleAA,
  fillPolygonEvenOdd,
  fillRectRGB,
  fillRingAA,
} from '../glyphforgeRaster';

// Mulberry32 deterministic PRNG matching 1w tz()
function mulberry32(seed: number): () => number {
  let t = seed | 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let e = Math.imul(t ^ (t >>> 15), 1 | t);
    e = (e + Math.imul(e ^ (e >>> 7), 61 | e)) ^ e;
    return ((e ^ (e >>> 14)) >>> 0) / 0x100000000;
  };
}

// ---------------------------------------------------------------------------
// 11. Flow Field (1w renderFlowField)
// ---------------------------------------------------------------------------
export interface FlowFieldParams {
  density: number;   // 200..6000
  length: number;    // 4..120
  weight: number;    // 10..120 (%)
  swirl: number;     // -100..100 (%)
  colorMode: 'source' | 'ink' | 'mono';
}

function applyFlowField(data: Uint8ClampedArray, w: number, h: number, p: FlowFieldParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const density = Math.max(200, Math.min(6000, Math.round(p.density ?? 1800)));
  const lenSteps = Math.max(4, Math.min(120, Math.round(p.length ?? 34)));
  const lineW = Math.max(0.4, ((p.weight ?? 30) / 100) * 3.5);
  const swirl = ((p.swirl ?? 0) / 100) * (PI / 2);
  const colorMode = p.colorMode ?? 'source';

  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma255(src[idx], src[idx + 1], src[idx + 2]);
  }

  const gxArr = new Float32Array(n);
  const gyArr = new Float32Array(n);
  const magArr = new Float32Array(n);
  let maxMag = 0.001;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1] +
        lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1];
      const gy =
        -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] +
        lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      gxArr[i] = gx;
      gyArr[i] = gy;
      const m = Math.hypot(gx, gy);
      magArr[i] = m;
      if (m > maxMag) maxMag = m;
    }
  }

  const hsh = (v: number) => fract(43758.5453 * Math.sin(127.1 * v));
  const vnoise = (px: number, py: number) => {
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const rx = px - ix;
    const ry = py - iy;
    const ux = rx * rx * (3 - 2 * rx);
    const uy = ry * ry * (3 - 2 * ry);
    const a = hsh(ix + 57.7 * iy);
    const b = hsh(ix + 1 + 57.7 * iy);
    const c = hsh(ix + 57.7 * (iy + 1));
    const d = hsh(ix + 1 + 57.7 * (iy + 1));
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  const dScale = 2.5 / Math.min(w, h);
  const gw = Math.ceil(w * dScale * 18) + 2;
  const gh = Math.ceil(h * dScale * 18) + 2;
  const nCos = new Float32Array(gw * gh);
  const nSin = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const a = vnoise(gx / 18, gy / 18) * TAU;
      nCos[gy * gw + gx] = Math.cos(a);
      nSin[gy * gw + gx] = Math.sin(a);
    }
  }

  const sampleGrid = (tbl: Float32Array, nx: number, ny: number): number => {
    let lx = Math.max(0, Math.min(gw - 1.001, 18 * nx));
    let ly = Math.max(0, Math.min(gh - 1.001, 18 * ny));
    const ix = lx | 0;
    const iy = ly | 0;
    const fx = lx - ix;
    const fy = ly - iy;
    const i = iy * gw + ix;
    const s = tbl[i];
    const u = tbl[i + 1];
    const m = tbl[i + gw];
    return s + (u - s) * fx + (m - s) * fy + (s - u - m + tbl[i + gw + 1]) * fx * fy;
  };

  const fxField = new Float32Array(n);
  const fyField = new Float32Array(n);
  const cs = Math.cos(swirl);
  const sn = Math.sin(swirl);

  for (let y = 0; y < h; y++) {
    const ny = y * dScale;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let tx = -gyArr[i];
      let ty = gxArr[i];
      const invLen = Math.hypot(tx, ty) || 1;
      tx /= invLen;
      ty /= invLen;
      const cx = sampleGrid(nCos, x * dScale, ny);
      const cy = sampleGrid(nSin, x * dScale, ny);
      const blend = Math.min(1, (magArr[i] / maxMag) * 6);
      let vx = (1 - blend) * cx + blend * tx;
      let vy = (1 - blend) * cy + blend * ty;
      const vLen = Math.hypot(vx, vy) || 1;
      vx /= vLen;
      vy /= vLen;
      fxField[i] = vx * cs - vy * sn;
      fyField[i] = vx * sn + vy * cs;
    }
  }

  // Background fill (ink: #efe9dc, mono: #0b0b0e, source: #0d0d12)
  const [br, bg, bb] =
    colorMode === 'ink' ? [239, 233, 220] : colorMode === 'mono' ? [11, 11, 14] : [13, 13, 18];
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    data[idx] = br;
    data[idx + 1] = bg;
    data[idx + 2] = bb;
  }

  const rand = mulberry32(Math.imul(0x9e3779b1, density) >>> 0 || 1);
  const stepC = Math.max(3, Math.sqrt((w * h) / density));

  for (let sy = stepC * 0.5; sy < h; sy += stepC) {
    for (let sx = stepC * 0.5; sx < w; sx += stepC) {
      let cx = sx + (rand() - 0.5) * stepC;
      let cy = sy + (rand() - 0.5) * stepC;
      if (cx < 0 || cx >= w || cy < 0 || cy >= h) continue;
      const sIdx = ((cy | 0) * w + (cx | 0)) << 2;
      const [sr, sg, sb] =
        colorMode === 'ink'
          ? [20, 17, 13]
          : colorMode === 'mono'
            ? [242, 242, 246]
            : [src[sIdx], src[sIdx + 1], src[sIdx + 2]];

      for (let k = 0; k < lenSteps; k++) {
        const fi = (cy | 0) * w + (cx | 0);
        const nx = cx + 1.4 * fxField[fi];
        const ny = cy + 1.4 * fyField[fi];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) break;
        drawCapsuleLine(data, w, h, cx, cy, nx, ny, lineW, sr, sg, sb, 0.82);
        cx = nx;
        cy = ny;
      }
    }
  }
}

export const flowFieldEffect: EffectDescriptor<FlowFieldParams> = {
  id: 'flow_field',
  name: 'Flow Field Streamlines',
  category: 'print',
  description: 'Curl-guided vector field brushstrokes aligned to Sobel contours and smooth Perlin swirl.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'density', label: 'Stroke Count', type: 'range', min: 200, max: 6000, step: 50, defaultValue: 1800 },
    { id: 'length', label: 'Stroke Length', type: 'range', min: 4, max: 120, step: 1, defaultValue: 34 },
    { id: 'weight', label: 'Brush Weight', type: 'range', min: 10, max: 120, step: 1, defaultValue: 30, unit: '%' },
    { id: 'swirl', label: 'Swirl Angle', type: 'range', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
    {
      id: 'colorMode',
      label: 'Stroke Palette',
      type: 'select',
      options: [
        { value: 'source', label: 'Source Color' },
        { value: 'ink', label: 'Warm Paper Ink' },
        { value: 'mono', label: 'Dark Chalk Mono' },
      ],
      defaultValue: 'source',
    },
  ],
  defaultParams: { density: 1800, length: 34, weight: 30, swirl: 0, colorMode: 'source' },
  apply: applyFlowField,
};

// ---------------------------------------------------------------------------
// 12. Oil Paint Kuwahara Filter (1w renderOilPaint)
// ---------------------------------------------------------------------------
export interface OilPaintParams {
  brush: number;   // 1..15 px
  detail: number;  // 0..100 %
  levels: number;  // 0..8 (0 = off, 2..8 = posterize)
}

function applyOilPaint(data: Uint8ClampedArray, w: number, h: number, p: OilPaintParams): void {
  const n = w * h;
  const r = Math.max(1, Math.min(15, Math.round(p.brush ?? 6)));
  const detail = clamp01((p.detail ?? 100) / 100);
  const levels = Math.max(0, Math.min(8, Math.round(p.levels ?? 0)));
  const src = new Uint8ClampedArray(data);

  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma255(src[idx], src[idx + 1], src[idx + 2]);
  }

  const w1 = w + 1;
  const h1 = h + 1;
  const satR = new Float64Array(w1 * h1);
  const satG = new Float64Array(w1 * h1);
  const satB = new Float64Array(w1 * h1);
  const satL = new Float64Array(w1 * h1);
  const satL2 = new Float64Array(w1 * h1);

  for (let y = 0; y < h; y++) {
    let rowR = 0;
    let rowG = 0;
    let rowB = 0;
    let rowL = 0;
    let rowL2 = 0;
    const prevOff = y * w1;
    const curOff = (y + 1) * w1;
    const srcRow = y * w;
    for (let x = 0; x < w; x++) {
      const si = (srcRow + x) << 2;
      rowR += src[si];
      rowG += src[si + 1];
      rowB += src[si + 2];
      const lv = lum[srcRow + x];
      rowL += lv;
      rowL2 += lv * lv;
      const x1 = x + 1;
      satR[curOff + x1] = satR[prevOff + x1] + rowR;
      satG[curOff + x1] = satG[prevOff + x1] + rowG;
      satB[curOff + x1] = satB[prevOff + x1] + rowB;
      satL[curOff + x1] = satL[prevOff + x1] + rowL;
      satL2[curOff + x1] = satL2[prevOff + x1] + rowL2;
    }
  }

  const boxSum = (tbl: Float64Array, x0: number, y0: number, x1: number, y1: number) =>
    tbl[(y1 + 1) * w1 + (x1 + 1)] - tbl[y0 * w1 + (x1 + 1)] - tbl[(y1 + 1) * w1 + x0] + tbl[y0 * w1 + x0];

  const qStep = levels >= 2 ? 255 / (levels - 1) : 0;
  const wMax = w - 1;
  const hMax = h - 1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let bestVar = 1e18;
      let bx0 = x;
      let by0 = y;
      let bx1 = x;
      let by1 = y;
      let bestCnt = 1;

      for (let q = 0; q < 4; q++) {
        const x0 = q & 1 ? x : Math.max(0, x - r);
        const x1 = q & 1 ? Math.min(wMax, x + r) : x;
        const y0 = q & 2 ? y : Math.max(0, y - r);
        const y1 = q & 2 ? Math.min(hMax, y + r) : y;
        const m = (x1 - x0 + 1) * (y1 - y0 + 1);
        if (m <= 0) continue;
        const meanL = boxSum(satL, x0, y0, x1, y1) / m;
        const v = boxSum(satL2, x0, y0, x1, y1) / m - meanL * meanL;
        if (v < bestVar) {
          bestVar = v;
          bx0 = x0;
          by0 = y0;
          bx1 = x1;
          by1 = y1;
          bestCnt = m;
        }
      }

      let oR = boxSum(satR, bx0, by0, bx1, by1) / bestCnt;
      let oG = boxSum(satG, bx0, by0, bx1, by1) / bestCnt;
      let oB = boxSum(satB, bx0, by0, bx1, by1) / bestCnt;
      if (qStep > 0) {
        oR = Math.round(oR / qStep) * qStep;
        oG = Math.round(oG / qStep) * qStep;
        oB = Math.round(oB / qStep) * qStep;
      }

      const idx = (y * w + x) << 2;
      if (detail < 1) {
        data[idx] = clampByte(src[idx] + (oR - src[idx]) * detail);
        data[idx + 1] = clampByte(src[idx + 1] + (oG - src[idx + 1]) * detail);
        data[idx + 2] = clampByte(src[idx + 2] + (oB - src[idx + 2]) * detail);
      } else {
        data[idx] = clampByte(oR);
        data[idx + 1] = clampByte(oG);
        data[idx + 2] = clampByte(oB);
      }
    }
  }
}

export const oilPaintEffect: EffectDescriptor<OilPaintParams> = {
  id: 'oil_paint',
  name: 'Oil Paint (Kuwahara)',
  category: 'print',
  description: 'Summed-area 4-quadrant Kuwahara painterly smoothing with optional impasto quantization.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'brush', label: 'Brush Radius', type: 'range', min: 1, max: 15, step: 1, defaultValue: 6, unit: 'px' },
    { id: 'detail', label: 'Paint Mix', type: 'range', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    { id: 'levels', label: 'Pigment Bands', type: 'range', min: 0, max: 8, step: 1, defaultValue: 0 },
  ],
  defaultParams: { brush: 6, detail: 100, levels: 0 },
  apply: applyOilPaint,
};

// ---------------------------------------------------------------------------
// 13. Pointillize (1w renderPointillize)
// ---------------------------------------------------------------------------
export interface PointillizeParams {
  cellSize: number; // 3..40
  fill: number;     // 5..100
  jitter: number;   // 0..100
  shape: 'circle' | 'square';
  bg: 'white' | 'black' | 'cream' | 'charcoal';
}

function applyPointillize(data: Uint8ClampedArray, w: number, h: number, p: PointillizeParams): void {
  const src = new Uint8ClampedArray(data);
  const cell = Math.max(3, Math.round(p.cellSize ?? 10));
  const fill = Math.max(0.05, Math.min(1, (p.fill ?? 60) / 100));
  const jitter = clamp01((p.jitter ?? 60) / 100);
  const shape = p.shape ?? 'circle';
  const bgChoice = p.bg ?? 'white';

  const [br, bg, bb] =
    bgChoice === 'black'
      ? [0, 0, 0]
      : bgChoice === 'cream'
        ? [239, 233, 217]
        : bgChoice === 'charcoal'
          ? [26, 26, 26]
          : [255, 255, 255];

  for (let i = 0; i < w * h; i++) {
    const idx = i << 2;
    data[idx] = br;
    data[idx + 1] = bg;
    data[idx + 2] = bb;
  }

  const hsh = (v: number) => fract(43758.5453 * Math.sin(127.1 * v));
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const rad = 0.5 * cell * fill;

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const seed = gy * (cols + 1) + gx;
      const cx = (gx + 0.5 + (hsh(seed) - 0.5) * jitter) * cell;
      const cy = (gy + 0.5 + (hsh(seed + 7) - 0.5) * jitter) * cell;
      const sx = Math.min(w - 1, Math.max(0, cx | 0));
      const sy = Math.min(h - 1, Math.max(0, cy | 0));
      const sIdx = (sy * w + sx) << 2;
      const r = src[sIdx];
      const g = src[sIdx + 1];
      const b = src[sIdx + 2];

      if (shape === 'square') {
        fillRectRGB(data, w, h, cx - rad, cy - rad, cx + rad, cy + rad, r, g, b, 1);
      } else {
        fillCircleAA(data, w, h, cx, cy, rad, r, g, b, 1);
      }
    }
  }
}

export const pointillizeEffect: EffectDescriptor<PointillizeParams> = {
  id: 'pointillize',
  name: 'Pointillize',
  category: 'print',
  description: 'Neo-impressionist jittered color dab field on studio paper.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Dab Spacing', type: 'range', min: 3, max: 40, step: 1, defaultValue: 10, unit: 'px' },
    { id: 'fill', label: 'Dab Size', type: 'range', min: 5, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'jitter', label: 'Position Jitter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    {
      id: 'shape',
      label: 'Dab Shape',
      type: 'select',
      options: [
        { value: 'circle', label: 'Round Dot' },
        { value: 'square', label: 'Square Tile' },
      ],
      defaultValue: 'circle',
    },
    {
      id: 'bg',
      label: 'Canvas Ground',
      type: 'select',
      options: [
        { value: 'white', label: 'Pure White' },
        { value: 'cream', label: 'Warm Cream' },
        { value: 'charcoal', label: 'Charcoal' },
        { value: 'black', label: 'Pure Black' },
      ],
      defaultValue: 'white',
    },
  ],
  defaultParams: { cellSize: 10, fill: 60, jitter: 60, shape: 'circle', bg: 'white' },
  apply: applyPointillize,
};

// ---------------------------------------------------------------------------
// 14. Watercolor Wash (1w renderWatercolor)
// ---------------------------------------------------------------------------
export interface WatercolorParams {
  wash: number;    // 0..100
  wobble: number;  // 0..100
  edge: number;    // 0..100
  grain: number;   // 0..100
  pigment: number; // 0..150
}

function applyWatercolor(data: Uint8ClampedArray, w: number, h: number, p: WatercolorParams): void {
  const n = w * h;
  const wash = clamp01((p.wash ?? 45) / 100);
  const wobble = ((p.wobble ?? 40) / 100) * 9;
  const edgeAmt = clamp01((p.edge ?? 55) / 100);
  const grainAmt = ((p.grain ?? 30) / 100) * 0.4;
  const satGain = 0.5 + (p.pigment ?? 60) / 100;
  const M = Math.max(1, 2 + Math.round(6 * wash));

  const chR = new Float32Array(n);
  const chG = new Float32Array(n);
  const chB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    chR[i] = data[idx];
    chG[i] = data[idx + 1];
    chB[i] = data[idx + 2];
  }
  gfBoxBlurFloat(chR, w, h, M);
  gfBoxBlurFloat(chG, w, h, M);
  gfBoxBlurFloat(chB, w, h, M);

  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lum[i] = luma255(chR[i], chG[i], chB[i]);
  }
  const edge = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const dx = lum[i + 1] - lum[i - 1];
      const dy = lum[i + w] - lum[i - w];
      edge[i] = Math.min(1, Math.hypot(dx, dy) / 90);
    }
  }

  for (let y = 0; y < h; y++) {
    const sY = Math.sin(0.031 * y);
    const cY = Math.cos(0.031 * y);
    const wY = 0.5 * Math.sin(0.07 * y + 1.3);
    const cY2 = Math.cos(0.013 * y);
    const sY2 = Math.sin(0.013 * y);

    for (let x = 0; x < w; x++) {
      const ox = wobble * (sY * Math.cos(0.011 * x) + cY * Math.sin(0.011 * x) + wY);
      const oy =
        wobble *
        (Math.cos(0.029 * x) * cY2 - Math.sin(0.029 * x) * sY2 + 0.5 * Math.sin(0.05 * x + 2.1));

      const sx = Math.min(w - 1, Math.max(0, (x + ox) | 0));
      const sy = Math.min(h - 1, Math.max(0, (y + oy) | 0));
      const si = sy * w + sx;
      const dark = 1 - edge[si] * edgeAmt;
      let r = chR[si] * dark;
      let g = chG[si] * dark;
      let b = chB[si] * dark;

      let hVal = (Math.imul(0x165667b1, x) + Math.imul(0x27d4eb2f, y)) >>> 0;
      hVal = Math.imul(hVal ^ (hVal >>> 13), 0x4bf19f61) >>> 0;
      const gFactor = 1 - (hVal / 0x100000000) * grainAmt;
      r *= gFactor;
      g *= gFactor;
      b *= gFactor;

      const l = luma255(r, g, b);
      const idx = (y * w + x) << 2;
      data[idx] = clampByte(l + (r - l) * satGain);
      data[idx + 1] = clampByte(l + (g - l) * satGain);
      data[idx + 2] = clampByte(l + (b - l) * satGain);
    }
  }
}

export const watercolorEffect: EffectDescriptor<WatercolorParams> = {
  id: 'watercolor',
  name: 'Watercolor Wash',
  category: 'print',
  description: 'Wet-on-wet pigment bleed with organic contour pooling and cold-press paper granulation.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'wash', label: 'Wet Wash Radius', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'wobble', label: 'Paper Bleed Wobble', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'edge', label: 'Pigment Settling', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'grain', label: 'Paper Tooth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'pigment', label: 'Pigment Chroma', type: 'range', min: 0, max: 150, step: 1, defaultValue: 60, unit: '%' },
  ],
  defaultParams: { wash: 45, wobble: 40, edge: 55, grain: 30, pigment: 60 },
  apply: applyWatercolor,
};

// ---------------------------------------------------------------------------
// 15. Stippling (1citd renderStippling)
// ---------------------------------------------------------------------------
export type StippleShape = 'circle' | 'ring' | 'triangle' | 'square' | 'diamond' | 'hexagon' | 'star' | 'cross';

export interface StipplingParams {
  dotSpacing: number;   // 3..28 px
  dotSize: number;      // 20..250 %
  sizeJitter: number;   // 0..100 %
  edgeEmphasis: number; // 0..100 %
  shape: StippleShape;
  colorMode: 'paper' | 'invertedPaper' | 'source';
}

function makeNGonUnit(sides: number, scale: number, startAng = -PI / 2): number[] {
  const out = new Array<number>(sides * 2);
  for (let i = 0; i < sides; i++) {
    const a = startAng + (i / sides) * TAU;
    out[2 * i] = Math.cos(a) * scale;
    out[2 * i + 1] = Math.sin(a) * scale;
  }
  return out;
}

const STIPPLE_SHAPES: Record<string, number[]> = {
  triangle: makeNGonUnit(3, 1.55),
  square: makeNGonUnit(4, 1.25, -PI / 4),
  diamond: makeNGonUnit(4, 1.25),
  hexagon: makeNGonUnit(6, 1.1),
  star: (() => {
    const out = new Array<number>(20);
    for (let i = 0; i < 10; i++) {
      const a = -PI / 2 + (i / 10) * TAU;
      const rad = i % 2 === 0 ? 1.45 : 0.62;
      out[2 * i] = Math.cos(a) * rad;
      out[2 * i + 1] = Math.sin(a) * rad;
    }
    return out;
  })(),
  cross: [
    0.36, 0.36, 0.36, 1, -0.36, 1, -0.36, 0.36, -1, 0.36, -1, -0.36,
    -0.36, -0.36, -0.36, -1, 0.36, -1, 0.36, -0.36, 1, -0.36, 1, 0.36,
  ].map((v) => v * 1.25),
};

function applyStippling(data: Uint8ClampedArray, w: number, h: number, p: StipplingParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const hashInt = (seed: number): number => {
    let x = Math.imul(0x9e3779b1, seed) >>> 0;
    x ^= x >>> 13;
    x = Math.imul(0x4bf19f61, x) >>> 0;
    return ((x ^ (x >>> 16)) >>> 0) / 0x100000000;
  };

  const U = Math.max(3, 0.85 * (p.dotSpacing ?? 11));
  const I = Math.min(140000, Math.ceil((w * h) / (U * U)));
  const L = Math.max(1, Math.round(U / 4));
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma01(src[idx], src[idx + 1], src[idx + 2]);
  }
  gfBoxBlurFloat(lum, w, h, L);

  const edgeEmph = ((p.edgeEmphasis ?? 0) / 100) * 2.2;
  const eStep = Math.max(1, Math.round(U / 3));
  const baseRad = 0.36 * U * ((p.dotSize ?? 100) / 100);
  const jitter = (p.sizeJitter ?? 30) / 100;
  const shapeName = p.shape ?? 'circle';
  const mode = p.colorMode ?? 'paper';

  const isSource = mode === 'source';
  const isInvertPaper = mode === 'invertedPaper';
  const [bgR, bgG, bgB] = isInvertPaper ? [20, 17, 13] : [245, 240, 230];
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    data[idx] = bgR;
    data[idx + 1] = bgG;
    data[idx + 2] = bgB;
  }

  const [inkR, inkG, inkB] = isInvertPaper ? [236, 229, 214] : [33, 28, 21];
  const polyTemplate = STIPPLE_SHAPES[shapeName] ?? null;
  const polyScaled = polyTemplate ? new Float64Array(polyTemplate.length) : null;
  const jPos = 0.55 * U;

  for (let o = 0; o < I; o++) {
    const a = (0.5 + (o + 1) * 0.7548776662466927) % 1;
    const b = (0.5 + (o + 1) * 0.5698402909980532) % 1;
    let px = a * w + (hashInt(2 * o + 11) - 0.5) * jPos;
    let py = b * h + (hashInt(2 * o + 12) - 0.5) * jPos;
    if (px < 0) px += w;
    else if (px >= w) px -= w;
    if (py < 0) py += h;
    else if (py >= h) py -= h;

    const ix = Math.min(w - 1, Math.max(0, px | 0));
    const iy = Math.min(h - 1, Math.max(0, py | 0));
    let f = 1 - lum[iy * w + ix];
    if (edgeEmph > 0) {
      const x0 = Math.max(0, ix - eStep);
      const x1 = Math.min(w - 1, ix + eStep);
      const y0 = Math.max(0, iy - eStep);
      const y1 = Math.min(h - 1, iy + eStep);
      const gx = lum[iy * w + x1] - lum[iy * w + x0];
      const gy = lum[y1 * w + ix] - lum[y0 * w + ix];
      f += edgeEmph * Math.hypot(gx, gy);
    }
    if (f <= 0) continue;
    if (f > 1) f = 1;
    if ((o + 0.5) / I >= Math.pow(f, 1.5)) continue;

    const rad = baseRad * (0.55 + 0.55 * f) * (1 + (hashInt(5 * o + 3) - 0.5) * 0.9 * jitter);
    if (rad <= 0.1) continue;

    let dr = inkR;
    let dg = inkG;
    let db = inkB;
    if (isSource) {
      const si = (iy * w + ix) << 2;
      const sr = src[si];
      const sg = src[si + 1];
      const sb = src[si + 2];
      const sl = luma255(sr, sg, sb);
      dr = clampByte((sl + (sr - sl) * 1.4) * 0.92);
      dg = clampByte((sl + (sg - sl) * 1.4) * 0.92);
      db = clampByte((sl + (sb - sl) * 1.4) * 0.92);
    }

    if (polyScaled && polyTemplate) {
      const ang = hashInt(3 * o + 7) * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      for (let k = 0; k < polyTemplate.length; k += 2) {
        const vx = polyTemplate[k] * rad;
        const vy = polyTemplate[k + 1] * rad;
        polyScaled[k] = px + vx * ca - vy * sa;
        polyScaled[k + 1] = py + vx * sa + vy * ca;
      }
      fillPolygonEvenOdd(data, w, h, polyScaled, dr, dg, db, 1);
    } else if (shapeName === 'ring') {
      fillRingAA(data, w, h, px, py, 1.25 * rad, 0.75 * rad, dr, dg, db, 1);
    } else {
      fillCircleAA(data, w, h, px, py, rad, dr, dg, db, 1);
    }
  }
}

export const stipplingEffect: EffectDescriptor<StipplingParams> = {
  id: 'stippling',
  name: 'Kronecker Stippling',
  category: 'print',
  description: 'Low-discrepancy R2 blue-noise stipple engraving across 8 custom dot geometries.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'dotSpacing', label: 'Dot Pitch', type: 'range', min: 3, max: 28, step: 0.5, defaultValue: 11, unit: 'px' },
    { id: 'dotSize', label: 'Dot Scale', type: 'range', min: 20, max: 250, step: 5, defaultValue: 100, unit: '%' },
    { id: 'sizeJitter', label: 'Size Jitter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'edgeEmphasis', label: 'Contour Density', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    {
      id: 'shape',
      label: 'Stipple Shape',
      type: 'select',
      options: [
        { value: 'circle', label: 'Circle' },
        { value: 'ring', label: 'Ring' },
        { value: 'triangle', label: 'Triangle' },
        { value: 'square', label: 'Square' },
        { value: 'diamond', label: 'Diamond' },
        { value: 'hexagon', label: 'Hexagon' },
        { value: 'star', label: 'Star' },
        { value: 'cross', label: 'Cross' },
      ],
      defaultValue: 'circle',
    },
    {
      id: 'colorMode',
      label: 'Stock & Ink',
      type: 'select',
      options: [
        { value: 'paper', label: 'Warm Rag Paper' },
        { value: 'invertedPaper', label: 'Dark Washi Chalk' },
        { value: 'source', label: 'Source Pigment' },
      ],
      defaultValue: 'paper',
    },
  ],
  defaultParams: {
    dotSpacing: 11,
    dotSize: 100,
    sizeJitter: 30,
    edgeEmphasis: 0,
    shape: 'circle',
    colorMode: 'paper',
  },
  apply: applyStippling,
};

// ---------------------------------------------------------------------------
// 16. Smudge Velocity Flow & Ember Gradient (1e9a renderSmudge)
// ---------------------------------------------------------------------------
export interface SmudgeFlowParams {
  radius: number;      // 1..60 %
  strength: number;    // 0..200 %
  colorAmount: number; // 0..100 %
  reveal: number;      // 1..100 %
  colorA: string;
  colorB: string;
}

function applySmudgeFlow(data: Uint8ClampedArray, w: number, h: number, p: SmudgeFlowParams): void {
  const src = new Uint8ClampedArray(data);
  const rad = Math.max(0.01, (p.radius ?? 18) / 100);
  const initAmp = ((p.strength ?? 100) / 100) * 0.35;
  const dispScale = ((p.strength ?? 100) / 100) * 1.15;
  const colorAmt = clamp01((p.colorAmount ?? 70) / 100);
  const reveal = Math.max(0.004, ((p.reveal ?? 40) / 100) * 0.5);
  const [ar, ag, ab] = parseHexRgb(p.colorA ?? '#1a0602', [26, 6, 2]);
  const [br, bg, bb] = parseHexRgb(p.colorB ?? '#ff9a1e', [255, 154, 30]);

  const fx = new Float32Array(65536);
  const fy = new Float32Array(65536);
  const aspect = 0.625;
  const u = Math.max(0.004, rad);
  const mY = u / aspect;
  const invU2 = 1 / (u * u);

  // Dual signature brush strokes from GlyphForge smudgeDemo
  const strokes = [
    [0.1, 0.3, 0.62, 0.56],
    [0.9, 0.58, 0.46, 0.82],
  ];
  for (const [x0, y0, x1, y1] of strokes) {
    const dx = (x1 - x0) / 64;
    const dy = ((y1 - y0) * aspect) / 64;
    const bx = dx * initAmp;
    const by = dy * initAmp;
    for (let step = 1; step <= 64; step++) {
      const t = step / 64;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      const cMin = Math.max(0, Math.floor((cx - u) * 256));
      const cMax = Math.min(255, Math.ceil((cx + u) * 256));
      const rMin = Math.max(0, Math.floor((cy - mY) * 256));
      const rMax = Math.min(255, Math.ceil((cy + mY) * 256));
      for (let row = rMin; row <= rMax; row++) {
        const oy = ((row + 0.5) / 256 - cy) * aspect;
        for (let col = cMin; col <= cMax; col++) {
          const ox = (col + 0.5) / 256 - cx;
          const d2 = (ox * ox + oy * oy) * invU2;
          if (d2 > 1) continue;
          const fall = 0.5 + 0.5 * Math.cos(Math.sqrt(d2) * PI);
          const idx = (row << 8) + col;
          fx[idx] += bx * fall;
          fy[idx] += by * fall;
        }
      }
    }
  }

  const invW = 1 / w;
  const invH = 1 / h;
  const invReveal = 1 / reveal;
  const rgbTmp: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const ny = y * invH;
    for (let x = 0; x < w; x++) {
      const gx = Math.max(0, Math.min(254.999, 256 * (x * invW) - 0.5));
      const gy = Math.max(0, Math.min(254.999, 256 * ny - 0.5));
      const ix = gx | 0;
      const iy = gy | 0;
      const rx = gx - ix;
      const ry = gy - iy;
      const c = (iy << 8) + ix;
      const w00 = (1 - rx) * (1 - ry);
      const w10 = rx * (1 - ry);
      const w01 = (1 - rx) * ry;
      const w11 = rx * ry;
      const vx = fx[c] * w00 + fx[c + 1] * w10 + fx[c + 256] * w01 + fx[c + 257] * w11;
      const vy = fy[c] * w00 + fy[c + 1] * w10 + fy[c + 256] * w01 + fy[c + 257] * w11;

      const sx = x - vx * w * dispScale;
      const sy = y - vy * w * dispScale;
      gfSampleBilinearPx(src, w, h, sx, sy, rgbTmp);
      const [sr, sg, sb] = rgbTmp;

      let gAmt = Math.hypot(vx, vy) * invReveal;
      if (gAmt > 1) gAmt = 1;
      gAmt = Math.min(0.72, gAmt * gAmt * (3 - 2 * gAmt) * colorAmt);

      const idx = (y * w + x) << 2;
      if (gAmt > 0.001) {
        const lum = luma01(src[idx], src[idx + 1], src[idx + 2]);
        const tr = ar + (br - ar) * lum;
        const tg = ag + (bg - ag) * lum;
        const tb = ab + (bb - ab) * lum;
        data[idx] = clampByte(sr + (tr - sr) * gAmt);
        data[idx + 1] = clampByte(sg + (tg - sg) * gAmt);
        data[idx + 2] = clampByte(sb + (tb - sb) * gAmt);
      } else {
        data[idx] = clampByte(sr);
        data[idx + 1] = clampByte(sg);
        data[idx + 2] = clampByte(sb);
      }
    }
  }
}

export const smudgeFlowEffect: EffectDescriptor<SmudgeFlowParams> = {
  id: 'smudge_flow',
  name: 'Smudge Flow',
  category: 'print',
  description: 'Cosine-kernel fluid finger-smudge displacement with heat/ember tone gradient.',
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'radius', label: 'Smudge Radius', type: 'range', min: 1, max: 60, step: 1, defaultValue: 18, unit: '%' },
    { id: 'strength', label: 'Smudge Push', type: 'range', min: 0, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'colorAmount', label: 'Heat Tint Mix', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'reveal', label: 'Heat Reveal', type: 'range', min: 1, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'colorA', label: 'Shadow Heat', type: 'color', defaultValue: '#1a0602' },
    { id: 'colorB', label: 'Highlight Ember', type: 'color', defaultValue: '#ff9a1e' },
  ],
  defaultParams: { radius: 18, strength: 100, colorAmount: 70, reveal: 40, colorA: '#1a0602', colorB: '#ff9a1e' },
  apply: applySmudgeFlow,
};
