// Shape Shifter Custom Vector-Shape Dithering Engine
// Deterministic, zero DOM dependency, alpha-preserving, matched 1:1 in src-tauri/src/algorithms/custom.rs

import { FastPaletteLUT } from '../../dither-engine/engine/palette.js';

export type ShapePrimitiveId =
  | 'empty'
  | 'corner_sq_xs'
  | 'corner_sq_sm'
  | 'corner_sq_md'
  | 'corner_sq_lg'
  | 'square'
  | 'circle'
  | 'diamond'
  | 'cross'
  | 'plus'
  | 'triangle'
  | 'star'
  | 'heart'
  | 'skull'
  | 'ghost'
  | 'slash'
  | 'backslash'
  | 'hline'
  | 'vline'
  | 'ring'
  | 'custom';

export interface ShapePrimitiveMeta {
  id: ShapePrimitiveId;
  label: string;
}

export const SHAPE_PRIMITIVES: ShapePrimitiveMeta[] = [
  { id: 'empty', label: 'Empty' },
  { id: 'corner_sq_xs', label: 'Corner Square Small' },
  { id: 'corner_sq_sm', label: 'Corner Square Medium' },
  { id: 'corner_sq_md', label: 'Corner Square Large' },
  { id: 'corner_sq_lg', label: 'Corner Square Extra Large' },
  { id: 'square', label: 'Square' },
  { id: 'circle', label: 'Circle' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'cross', label: 'Cross (X)' },
  { id: 'plus', label: 'Plus (+)' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'star', label: 'Star' },
  { id: 'heart', label: 'Heart' },
  { id: 'skull', label: 'Skull' },
  { id: 'ghost', label: 'Ghost' },
  { id: 'slash', label: 'Forward Slash' },
  { id: 'backslash', label: 'Backslash' },
  { id: 'hline', label: 'Horizontal Bar' },
  { id: 'vline', label: 'Vertical Bar' },
  { id: 'ring', label: 'Hollow Ring' },
  { id: 'custom', label: 'Custom Shape' },
];

export interface ShapeShifterBand {
  shape: ShapePrimitiveId;
  size: number;        // 0..200 (%)
  width: number;       // 1..128 (relative weight / span width)
  color?: string;      // '' | 'auto' | '#rrggbb'
  customGrid?: number[]; // 16x16 mask when shape === 'custom'
}

export interface ShapeShifterConfig {
  shapeSetId: string;
  bands: ShapeShifterBand[];
  feather: number;          // 0..100
  featherPattern: 'ordered' | 'scatter';
  invertTones: boolean;
  cellSize: number;         // 2..128 px
  shapeSize: number;        // 10..200 %
  toneScaling: number;      // 0..100 %
  layout: 'square' | 'offset';
  rotation: number;         // -180..180 deg
}

export interface ShapeSetPreset {
  id: string;
  name: string;
  bands: ShapeShifterBand[];
  defaults?: Partial<Omit<ShapeShifterConfig, 'bands' | 'shapeSetId'>>;
}

export const BUILTIN_SHAPE_SETS: ShapeSetPreset[] = [
  {
    id: 'corner_grow',
    name: 'Corner Grow',
    bands: [
      { shape: 'empty', size: 100, width: 42 },
      { shape: 'corner_sq_xs', size: 100, width: 42 },
      { shape: 'corner_sq_sm', size: 100, width: 42 },
      { shape: 'corner_sq_md', size: 100, width: 42 },
      { shape: 'corner_sq_lg', size: 100, width: 42 },
      { shape: 'square', size: 100, width: 45 },
    ],
    defaults: { feather: 48, featherPattern: 'ordered', layout: 'square', rotation: 0 },
  },
  {
    id: 'cross_stitch',
    name: 'Cross Stitch',
    bands: [
      { shape: 'empty', size: 100, width: 51 },
      { shape: 'cross', size: 45, width: 51 },
      { shape: 'cross', size: 85, width: 51 },
      { shape: 'plus', size: 105, width: 51 },
      { shape: 'square', size: 120, width: 51 },
    ],
    defaults: { feather: 40, featherPattern: 'ordered', layout: 'square', rotation: 0 },
  },
  {
    id: 'gothic_crypt',
    name: 'Gothic Crypt',
    bands: [
      { shape: 'empty', size: 100, width: 42 },
      { shape: 'circle', size: 30, width: 42 },
      { shape: 'diamond', size: 65, width: 42 },
      { shape: 'ghost', size: 95, width: 42 },
      { shape: 'skull', size: 110, width: 42 },
      { shape: 'circle', size: 135, width: 45 },
    ],
    defaults: { feather: 48, featherPattern: 'scatter', layout: 'offset', rotation: 0 },
  },
  {
    id: 'halftone_circles',
    name: 'Halftone Circles',
    bands: [
      { shape: 'empty', size: 100, width: 42 },
      { shape: 'circle', size: 30, width: 42 },
      { shape: 'circle', size: 60, width: 42 },
      { shape: 'circle', size: 90, width: 42 },
      { shape: 'circle', size: 120, width: 42 },
      { shape: 'circle', size: 150, width: 45 },
    ],
    defaults: { feather: 48, featherPattern: 'ordered', layout: 'offset', rotation: 0 },
  },
  {
    id: 'geometric_tiles',
    name: 'Geometric Tiles',
    bands: [
      { shape: 'empty', size: 100, width: 42 },
      { shape: 'slash', size: 80, width: 42 },
      { shape: 'triangle', size: 95, width: 42 },
      { shape: 'diamond', size: 110, width: 42 },
      { shape: 'ring', size: 125, width: 42 },
      { shape: 'star', size: 140, width: 45 },
    ],
    defaults: { feather: 35, featherPattern: 'ordered', layout: 'square', rotation: 15 },
  },
  {
    id: 'medieval_runes',
    name: 'Medieval Runes',
    bands: [
      { shape: 'empty', size: 100, width: 51 },
      { shape: 'vline', size: 70, width: 51 },
      { shape: 'plus', size: 95, width: 51 },
      { shape: 'cross', size: 110, width: 51 },
      { shape: 'diamond', size: 125, width: 51 },
    ],
    defaults: { feather: 30, featherPattern: 'scatter', layout: 'square', rotation: 0 },
  },
];

export const DEFAULT_SHAPE_SHIFTER_CONFIG: ShapeShifterConfig = {
  shapeSetId: 'corner_grow',
  bands: BUILTIN_SHAPE_SETS[0].bands.map((b) => ({ ...b })),
  feather: 48,
  featherPattern: 'ordered',
  invertTones: false,
  cellSize: 16,
  shapeSize: 120,
  toneScaling: 0,
  layout: 'square',
  rotation: 0,
};

// 4x4 ordered Bayer threshold matrix normalized to [0..1)
const BAYER_4X4: number[][] = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16],
];

// Deterministic 16x16 bitmap sprites (16 bits per row, MSB = x=0) for icon shapes (shared verbatim with Rust)
const SKULL_16: number[] = [
  0x07e0, 0x1ff8, 0x3ffc, 0x7ffe, 0x7ffe, 0x718e, 0x6006, 0x6006,
  0x718e, 0x3e7c, 0x1ff8, 0x0ff0, 0x0aa0, 0x0aa0, 0x0ff0, 0x0000,
];

const GHOST_16: number[] = [
  0x07e0, 0x1ff8, 0x3ffc, 0x3ffc, 0x718e, 0x718e, 0x7ffe, 0x7ffe,
  0x7ffe, 0x7ffe, 0x7ffe, 0x7ffe, 0x777e, 0x6366, 0x4142, 0x0000,
];

const CUSTOM_SETS_STORAGE_KEY = 'ditherforge_shape_shifter_sets_v1';

export function loadCustomShapeSets(): ShapeSetPreset[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_SETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => s && Array.isArray(s.bands)) : [];
  } catch {
    return [];
  }
}

export function saveCustomShapeSet(preset: ShapeSetPreset): ShapeSetPreset[] {
  const existing = loadCustomShapeSets().filter((s) => s.id !== preset.id);
  const next = [...existing, preset];
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_SETS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {}
  return next;
}

export function computeBandRanges(bands: ShapeShifterBand[]): Array<{ start: number; end: number }> {
  if (!bands || bands.length === 0) return [];
  const totalW = bands.reduce((acc, b) => acc + Math.max(1, Number(b.width) || 1), 0);
  const ranges: Array<{ start: number; end: number }> = [];
  let accum = 0;
  for (let i = 0; i < bands.length; i++) {
    const start = i === 0 ? 0 : Math.min(255, Math.round((accum / totalW) * 255));
    accum += Math.max(1, Number(bands[i].width) || 1);
    const end = i === bands.length - 1 ? 255 : Math.max(start, Math.round((accum / totalW) * 255) - 1);
    ranges.push({ start, end });
  }
  return ranges;
}

export function parseHexColor(hex?: string): [number, number, number] | null {
  if (!hex || hex === 'auto') return null;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
  }
  return null;
}

function scatterHash(x: number, y: number): number {
  let h = (Math.imul(x, 0x466f45d) ^ Math.imul(y, 0x127409f) ^ 0x517cc1b7) | 0;
  h = Math.imul(h ^ (h >>> 13), 0x4bf19f61);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Evaluates whether local normalized coordinate (qx, qy) in [-0.5, 0.5] falls inside shape primitive.
 * Matches Rust `eval_shape_primitive` identically.
 */
export function evalShapePrimitive(
  shape: ShapePrimitiveId | string,
  qx: number,
  qy: number,
  customGrid?: number[]
): boolean {
  if (shape === 'empty') return false;
  if (qx < -0.5 || qx > 0.5 || qy < -0.5 || qy > 0.5) return false;

  switch (shape) {
    case 'square':
      return true;
    case 'corner_sq_xs':
      return qx <= -0.16 && qy <= -0.16;
    case 'corner_sq_sm':
      return qx <= 0.0 && qy <= 0.0;
    case 'corner_sq_md':
      return qx <= 0.16 && qy <= 0.16;
    case 'corner_sq_lg':
      return qx <= 0.34 && qy <= 0.34;
    case 'circle':
      return qx * qx + qy * qy <= 0.235;
    case 'ring': {
      const d = Math.hypot(qx, qy);
      return d <= 0.48 && d >= 0.24;
    }
    case 'diamond':
      return Math.abs(qx) + Math.abs(qy) <= 0.5;
    case 'cross': {
      const d1 = Math.abs(qx - qy);
      const d2 = Math.abs(qx + qy);
      return (d1 <= 0.14 || d2 <= 0.14) && Math.abs(qx) <= 0.44 && Math.abs(qy) <= 0.44;
    }
    case 'plus':
      return (Math.abs(qx) <= 0.13 && Math.abs(qy) <= 0.45) || (Math.abs(qy) <= 0.13 && Math.abs(qx) <= 0.45);
    case 'slash':
      return Math.abs(qx + qy) <= 0.15;
    case 'backslash':
      return Math.abs(qx - qy) <= 0.15;
    case 'hline':
      return Math.abs(qy) <= 0.16;
    case 'vline':
      return Math.abs(qx) <= 0.16;
    case 'triangle': {
      const py = qy + 0.45; // 0..0.95 top to bottom
      if (py < 0.05 || py > 0.92) return false;
      const halfW = (py - 0.05) * 0.56;
      return Math.abs(qx) <= halfW;
    }
    case 'star': {
      const r = Math.hypot(qx, qy);
      if (r > 0.48) return false;
      const a = Math.atan2(qy, qx) + Math.PI / 2;
      const sect = (2 * Math.PI) / 5;
      const local = Math.abs((((a + sect * 0.5) % sect + sect) % sect) - sect * 0.5);
      const px = r * Math.cos(local);
      const py = r * Math.sin(local);
      return px * 0.1176 + py * 0.3182 <= 0.056448;
    }
    case 'heart': {
      const hx = qx * 2.55;
      const hy = -qy * 2.55 + 0.22;
      const v = hx * hx + hy * hy - 1;
      return v * v * v - hx * hx * hy * hy * hy <= 0;
    }
    case 'skull': {
      const gx = Math.max(0, Math.min(15, Math.floor((qx + 0.5) * 16)));
      const gy = Math.max(0, Math.min(15, Math.floor((qy + 0.5) * 16)));
      return ((SKULL_16[gy] >> (15 - gx)) & 1) === 1;
    }
    case 'ghost': {
      const gx = Math.max(0, Math.min(15, Math.floor((qx + 0.5) * 16)));
      const gy = Math.max(0, Math.min(15, Math.floor((qy + 0.5) * 16)));
      return ((GHOST_16[gy] >> (15 - gx)) & 1) === 1;
    }
    case 'custom': {
      if (!customGrid || customGrid.length < 256) return Math.abs(qx) + Math.abs(qy) <= 0.42;
      const gx = Math.max(0, Math.min(15, Math.floor((qx + 0.5) * 16)));
      const gy = Math.max(0, Math.min(15, Math.floor((qy + 0.5) * 16)));
      return Number(customGrid[gy * 16 + gx]) > 0.5;
    }
    default:
      return false;
  }
}

export function normalizeShapeShifterConfig(raw?: Partial<ShapeShifterConfig> | Record<string, any>): ShapeShifterConfig {
  const src = raw || {};
  const setId = typeof src.shapeSetId === 'string' && src.shapeSetId ? src.shapeSetId : 'corner_grow';
  const preset = BUILTIN_SHAPE_SETS.find((s) => s.id === setId) || BUILTIN_SHAPE_SETS[0];
  const bands: ShapeShifterBand[] =
    Array.isArray(src.bands) && src.bands.length >= 2
      ? src.bands.map((b: any) => ({
          shape: (b?.shape || 'square') as ShapePrimitiveId,
          size: Math.max(0, Math.min(200, Number(b?.size ?? 100))),
          width: Math.max(1, Math.min(128, Number(b?.width ?? 42))),
          color: typeof b?.color === 'string' ? b.color : undefined,
          customGrid: Array.isArray(b?.customGrid) ? b.customGrid : undefined,
        }))
      : preset.bands.map((b) => ({ ...b }));

  return {
    shapeSetId: setId,
    bands,
    feather: Math.max(0, Math.min(100, Number(src.feather ?? preset.defaults?.feather ?? 48))),
    featherPattern: src.featherPattern === 'scatter' ? 'scatter' : 'ordered',
    invertTones: Boolean(src.invertTones),
    cellSize: Math.max(2, Math.min(128, Number(src.cellSize ?? 16))),
    shapeSize: Math.max(10, Math.min(200, Number(src.shapeSize ?? 120))),
    toneScaling: Math.max(0, Math.min(100, Number(src.toneScaling ?? 0))),
    layout: src.layout === 'offset' ? 'offset' : 'square',
    rotation: Math.max(-180, Math.min(180, Number(src.rotation ?? preset.defaults?.rotation ?? 0))),
  };
}

export function applyShapeShifterDither(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const cfg = normalizeShapeShifterConfig(params.shapeShifterConfig || params);
  const lut = new FastPaletteLUT(palette, params);
  const out = new Uint8ClampedArray(data.length);

  const cellPx = Math.max(2, Math.round(cfg.cellSize));
  const rawThresh = Number(params.threshold ?? 0.5);
  const thresh = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const bias = (thresh - 0.5) * 0.6;
  const featherFrac = (cfg.feather / 100) * 0.45;
  const ang = (cfg.rotation * Math.PI) / 180;
  const cosR = Math.cos(ang);
  const sinR = Math.sin(ang);

  const bands = cfg.bands;
  const numBands = bands.length;
  const totalW = bands.reduce((acc, b) => acc + Math.max(1, b.width), 0);
  const cumBounds = new Float64Array(numBands + 1);
  let runW = 0;
  cumBounds[0] = 0;
  for (let i = 0; i < numBands; i++) {
    runW += Math.max(1, bands[i].width);
    cumBounds[i + 1] = runW / totalW;
  }

  // Darkest background fallback color from active palette
  let bgR = palette[0]?.[0] ?? 0;
  let bgG = palette[0]?.[1] ?? 0;
  let bgB = palette[0]?.[2] ?? 0;
  let minPalLuma = 1e9;
  for (const c of palette) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    if (l < minPalLuma) {
      minPalLuma = l;
      bgR = c[0];
      bgG = c[1];
      bgB = c[2];
    }
  }

  for (let y = 0; y < height; y++) {
    const cellY = Math.floor(y / cellPx);
    const staggerX = cfg.layout === 'offset' && (cellY & 1) === 1 ? cellPx * 0.5 : 0;

    for (let x = 0; x < width; x++) {
      const sx = x + staggerX;
      const cellX = Math.floor(sx / cellPx);

      // Cell center pixel for source sampling
      const cxPx = Math.max(0, Math.min(width - 1, Math.floor(cellX * cellPx + cellPx * 0.5 - staggerX)));
      const cyPx = Math.max(0, Math.min(height - 1, Math.floor(cellY * cellPx + cellPx * 0.5)));
      const ci = (cyPx * width + cxPx) * 4;
      const cr = data[ci];
      const cg = data[ci + 1];
      const cb = data[ci + 2];

      let lum = (0.299 * cr + 0.587 * cg + 0.114 * cb) / 255;
      if (cfg.invertTones) lum = 1 - lum;
      lum = Math.max(0, Math.min(1, lum + bias));

      const ditherNoise =
        cfg.featherPattern === 'scatter'
          ? scatterHash(cellX * 7 + (x % cellPx), cellY * 13 + (y % cellPx)) - 0.5
          : BAYER_4X4[cellY & 3][cellX & 3] - 0.46875;

      const toned = Math.max(0, Math.min(0.99999, lum + ditherNoise * featherFrac));

      let bandIdx = numBands - 1;
      for (let b = 0; b < numBands; b++) {
        if (toned < cumBounds[b + 1]) {
          bandIdx = b;
          break;
        }
      }
      const band = bands[bandIdx];

      // Local coordinate in [-0.5, 0.5] relative to staggered cell center
      const lx = (sx - (cellX * cellPx + cellPx * 0.5)) / cellPx;
      const ly = (y - (cellY * cellPx + cellPx * 0.5)) / cellPx;

      // Apply rotation
      const rx = lx * cosR - ly * sinR;
      const ry = lx * sinR + ly * cosR;

      // Dynamic size: shapeSize * band.size * toneScaling
      const toneGain = 1 - (cfg.toneScaling / 100) + (cfg.toneScaling / 100) * (0.25 + 1.15 * lum);
      const scaleFactor = Math.max(0.05, (cfg.shapeSize / 100) * (band.size / 100) * toneGain);
      const qx = rx / scaleFactor;
      const qy = ry / scaleFactor;

      const inside = evalShapePrimitive(band.shape, qx, qy, band.customGrid);
      const idx = (y * width + x) * 4;

      if (inside) {
        const customCol = parseHexColor(band.color);
        if (customCol) {
          out[idx] = customCol[0];
          out[idx + 1] = customCol[1];
          out[idx + 2] = customCol[2];
        } else {
          const origI = idx;
          lut.inlineMatch(data[origI], data[origI + 1], data[origI + 2], out, idx);
        }
      } else {
        out[idx] = bgR;
        out[idx + 1] = bgG;
        out[idx + 2] = bgB;
      }
      out[idx + 3] = data[idx + 3];
    }
  }

  return out;
}
