// Verbatim GlyphForge Pixel, Tile & Geometric Effects:
// - Mosaic Tiles: 0bh3r09q91j2s.js `if(ek)` (rounded-corner tiles with shape)
// - LEGO Bricks: 0bh3r09q91j2s.js `drawLegoBrick` (3D stud shadow, bevel AO, highlight glint)
// - 3D Isometric Cubes: 0bh3r09q91j2s.js `if(eD)` (top/left/right faces on staggered hex grid)
// - Hex Mosaic: 1w_w6bk2u9ijc.js `renderHexMosaic` (exact cube-coord rounding + grout)
// - Geometric Grid: cross, diamond, lines, diagonal with box-averaged cell sampling
import type { EffectDescriptor } from '../types';
import { clamp01, clampByte, luma255, mix, smoothstep } from '../glyphforgeMath';

function sampleCellAverage(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  cellW: number,
  cellH: number
): [number, number, number] {
  const xEnd = Math.min(width, Math.ceil(x0 + cellW));
  const yEnd = Math.min(height, Math.ceil(y0 + cellH));
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  let rSum = 0, gSum = 0, bSum = 0, count = 0;
  for (let y = yStart; y < yEnd; y++) {
    const row = y * width;
    for (let x = xStart; x < xEnd; x++) {
      const idx = (row + x) * 4;
      rSum += src[idx];
      gSum += src[idx + 1];
      bSum += src[idx + 2];
      count++;
    }
  }
  if (count === 0) return [0, 0, 0];
  return [rSum / count, gSum / count, bSum / count];
}

// ============================================================================
// 1. Mosaic Tiles (Verbatim 0bh3r09q91j2s.js `if(ek)`)
// ============================================================================
export type MosaicShape = 'square' | 'wide' | 'tall';

export interface MosaicTilesParams {
  cellSize: number;
  shape: MosaicShape;
  groutDarkness: number;
}

export function applyMosaicTiles(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  params: MosaicTilesParams
): void {
  const cell = Math.max(4, Math.min(64, Math.round(params.cellSize ?? 12)));
  const shape: MosaicShape = params.shape || 'square';
  const groutDarkness = clamp01(Number(params.groutDarkness ?? 0.85));
  const mulX = shape === 'wide' ? 2 : 1;
  const mulY = shape === 'tall' ? 2 : 1;
  const tileW = cell * mulX;
  const tileH = cell * mulY;
  const src = new Uint8ClampedArray(data);
  const halfW = (tileW - 2) * 0.5;
  const halfH = (tileH - 2) * 0.5;
  const cornerR = 0.2 * Math.min(tileW, tileH);
  const bgFactor = (1 - groutDarkness) * 0.35;

  for (let y = 0; y < height; y++) {
    const tileYIdx = Math.floor(y / tileH);
    const ty = tileYIdx * tileH;
    const localY = y + 0.5 - (ty + tileH * 0.5);
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const tileXIdx = Math.floor(x / tileW);
      const tx = tileXIdx * tileW;
      const localX = x + 0.5 - (tx + tileW * 0.5);
      const [r, g, b] = sampleCellAverage(src, width, height, tx, ty, tileW, tileH);

      // Rounded rect SDF
      const qx = Math.max(0, Math.abs(localX) - (halfW - cornerR));
      const qy = Math.max(0, Math.abs(localY) - (halfH - cornerR));
      const dist = Math.hypot(qx, qy) - cornerR;
      const mask = 1 - smoothstep(-0.75, 0.75, dist);

      const idx = (row + x) * 4;
      data[idx] = clampByte(r * bgFactor + (r - r * bgFactor) * mask);
      data[idx + 1] = clampByte(g * bgFactor + (g - g * bgFactor) * mask);
      data[idx + 2] = clampByte(b * bgFactor + (b - b * bgFactor) * mask);
    }
  }
}

export const mosaicTilesEffect: EffectDescriptor<MosaicTilesParams> = {
  id: 'mosaic_tiles',
  name: 'Mosaic Tiles',
  category: 'texture',
  description: 'Rounded ceramic mosaic tiles (square, wide, or tall) with anti-aliased grout seams',
  defaultParams: { cellSize: 12, shape: 'square', groutDarkness: 0.85 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Tile Size', type: 'range', min: 4, max: 64, step: 1, defaultValue: 12, unit: 'px' },
    {
      id: 'shape',
      label: 'Tile Shape',
      type: 'select',
      defaultValue: 'square',
      options: [
        { value: 'square', label: 'Square' },
        { value: 'wide', label: 'Wide Brick' },
        { value: 'tall', label: 'Tall Brick' }
      ]
    },
    { id: 'groutDarkness', label: 'Grout Darkness', type: 'range', min: 0, max: 1, step: 0.05, defaultValue: 0.85 }
  ],
  apply: (data, width, height, params) => applyMosaicTiles(data, width, height, params)
};

// ============================================================================
// 2. LEGO Bricks (Verbatim 0bh3r09q91j2s.js `drawLegoBrick`)
// ============================================================================
export interface LegoBricksParams {
  brickSize: number;
  studHighlight: number;
  gapDarkness: number;
}

export function applyLegoBricks(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  params: LegoBricksParams
): void {
  const cell = Math.max(8, Math.min(64, Math.round(params.brickSize ?? 16)));
  const studHi = clamp01(Number(params.studHighlight ?? 0.5));
  const gapDark = clamp01(Number(params.gapDarkness ?? 0.35));
  const src = new Uint8ClampedArray(data);
  const cRad = 0.35 * cell;

  for (let y = 0; y < height; y++) {
    const ty = y % cell;
    const y0 = y - ty;
    const ny = ty + 0.5;
    const cy = cell * 0.5;
    const dy = ny - cy;
    const sdy = ny - (cy + 0.06 * cell);
    const row = y * width;

    for (let x = 0; x < width; x++) {
      const tx = x % cell;
      const x0 = x - tx;
      const nx = tx + 0.5;
      const cx = cell * 0.5;
      const dx = nx - cx;
      const sdx = nx - (cx + 0.04 * cell);

      const [r0, g0, b0] = sampleCellAverage(src, width, height, x0, y0, cell, cell);
      let r = r0, g = g0, b = b0;

      // Drop shadow under stud
      const dShadow = Math.hypot(sdx, sdy);
      if (dShadow <= cRad + 0.6) {
        const shCov = (1 - smoothstep(cRad - 0.6, cRad + 0.6, dShadow)) * 0.25;
        r *= 1 - shCov;
        g *= 1 - shCov;
        b *= 1 - shCov;
      }

      // Raised stud top (+20 base, AO rim gradient, upper-left specular glint)
      const dStud = Math.hypot(dx, dy);
      if (dStud <= cRad + 0.6) {
        const capCov = 1 - smoothstep(cRad - 0.6, cRad + 0.6, dStud);
        let sr = Math.min(255, r0 + 20);
        let sg = Math.min(255, g0 + 20);
        let sb = Math.min(255, b0 + 20);

        // Rim AO gradient (from 0.7c to 1.0c -> 0.3 black)
        const aoDist = Math.hypot(nx - (cx - 0.1 * cRad), ny - (cy - 0.1 * cRad));
        const aoT = clamp01((dStud - 0.7 * cRad) / (0.3 * cRad));
        const aoAlpha = aoT * 0.3;
        sr *= 1 - aoAlpha;
        sg *= 1 - aoAlpha;
        sb *= 1 - aoAlpha;

        // Upper-left specular highlight
        const specDist = Math.hypot(nx - (cx - 0.3 * cRad), ny - (cy - 0.35 * cRad));
        const specT = 1 - clamp01(specDist / (0.7 * cRad));
        const specAlpha = specT * 0.5 * studHi * 2;
        if (specAlpha > 0 && aoDist >= 0) {
          sr = sr + (255 - sr) * Math.min(0.65, specAlpha);
          sg = sg + (255 - sg) * Math.min(0.65, specAlpha);
          sb = sb + (255 - sb) * Math.min(0.65, specAlpha);
        }

        r = mix(r, sr, capCov);
        g = mix(g, sg, capCov);
        b = mix(b, sb, capCov);
      }

      // Subtle brick joint seam
      if (tx === 0 || ty === 0) {
        const f = 1 - gapDark;
        r *= f;
        g *= f;
        b *= f;
      }

      const idx = (row + x) * 4;
      data[idx] = clampByte(r);
      data[idx + 1] = clampByte(g);
      data[idx + 2] = clampByte(b);
    }
  }
}

export const legoBricksEffect: EffectDescriptor<LegoBricksParams> = {
  id: 'lego_bricks',
  name: 'LEGO Bricks',
  category: 'texture',
  description: 'Verbatim LEGO tile studs with offset drop shadow, radial rim bevel AO, and glossy specular glint',
  defaultParams: { brickSize: 16, studHighlight: 0.5, gapDarkness: 0.35 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'brickSize', label: 'Brick Size', type: 'range', min: 8, max: 64, step: 1, defaultValue: 16, unit: 'px' },
    { id: 'studHighlight', label: 'Stud Gloss', type: 'range', min: 0, max: 1, step: 0.05, defaultValue: 0.5 },
    { id: 'gapDarkness', label: 'Seam Darkness', type: 'range', min: 0, max: 1, step: 0.05, defaultValue: 0.35 }
  ],
  apply: (data, width, height, params) => applyLegoBricks(data, width, height, params)
};

// ============================================================================
// 3. 3D Isometric Cubes (Verbatim 0bh3r09q91j2s.js `if(eD)`)
// ============================================================================
export interface Voxel3dParams {
  cellSize: number;
  hSpacing: number;
  vSpacing: number;
  topShade: number;
  lightShade: number;
  darkShade: number;
  flip: boolean;
  outline: number;
}

export function applyVoxel3d(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: Voxel3dParams
): void {
  const src = new Uint8ClampedArray(data);
  const t = Math.max(2, Number(params.cellSize ?? 12)) * 0.5;
  const sqrt3 = Math.sqrt(3);
  const n = sqrt3 * t;
  const hSp = Math.max(0.5, Number(params.hSpacing ?? 100) / 100);
  const vSp = Math.max(0.5, Number(params.vSpacing ?? 100) / 100);
  const oStep = n * hSp;
  const lStep = 1.5 * t * vSp;
  const topShade = Number(params.topShade ?? 135) / 100;
  const lightShade = Number(params.lightShade ?? 100) / 100;
  const darkShade = Number(params.darkShade ?? 55) / 100;
  const flip = !!params.flip;
  const outline = clamp01(Number(params.outline ?? 0) / 100);

  // Darken background slightly so spaced cubes stand out cleanly
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 10;
    data[i + 1] = 10;
    data[i + 2] = 12;
  }

  const cols = Math.ceil(w / oStep) + 2;
  const rows = Math.ceil(h / lStep) + 2;
  const k = 0.8660254 * t;
  const bHalf = 0.5 * t;
  const rightMult = flip ? darkShade : lightShade;
  const leftMult = flip ? lightShade : darkShade;

  for (let row = 0; row < rows; row++) {
    const offX = (row & 1) === 0 ? 0 : 0.5 * oStep;
    for (let col = 0; col < cols; col++) {
      const px = col * oStep + offX;
      const py = row * lStep + t;
      if (px < -n || px > w + n || py < -t || py > h + t) continue;

      const sx = Math.min(w - 1, Math.max(0, Math.floor(px)));
      const sy = Math.min(h - 1, Math.max(0, Math.floor(py)));
      const sIdx = (sy * w + sx) * 4;
      const r0 = src[sIdx];
      const g0 = src[sIdx + 1];
      const b0 = src[sIdx + 2];

      const x0 = Math.max(0, Math.floor(px - k - 1));
      const x1 = Math.min(w - 1, Math.ceil(px + k + 1));
      const y0 = Math.max(0, Math.floor(py - t - 1));
      const y1 = Math.min(h - 1, Math.ceil(py + t + 1));

      for (let yy = y0; yy <= y1; yy++) {
        const dy = yy + 0.5 - py;
        const dRow = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const dx = xx + 0.5 - px;
          // Hexagon containment in pointy-top coords (radius = k along x, t along vertical peak)
          const adx = Math.abs(dx);
          const hex = Math.max(adx, adx * 0.5 + Math.abs(dy) * 0.8660254);
          if (hex > k) continue;

          // Determine which isometric cube face (dx, dy) lies in:
          // Center (0, 0). Upper-left boundary y = -0.5 * |x| / 0.8660254 = -dy/dx? Wait:
          // Vertex L = (k, -bHalf) => slope = -bHalf/k = -1/sqrt(3). Vertex W = (-k, -bHalf).
          const seamY = -adx * 0.57735027;
          let mult: number;
          if (dy <= seamY) {
            mult = topShade;
          } else if (dx >= 0) {
            mult = rightMult;
          } else {
            mult = leftMult;
          }

          let fr = r0 * mult;
          let fg = g0 * mult;
          let fb = b0 * mult;

          if (outline > 0) {
            const edgeDist = Math.min(k - hex, dy <= seamY ? seamY - dy : Math.min(adx, dy - seamY));
            if (edgeDist < Math.max(0.6, 0.05 * t)) {
              fr *= 1 - outline;
              fg *= 1 - outline;
              fb *= 1 - outline;
            }
          }

          const outIdx = (dRow + xx) * 4;
          data[outIdx] = clampByte(fr);
          data[outIdx + 1] = clampByte(fg);
          data[outIdx + 2] = clampByte(fb);
        }
      }
    }
  }
}

export const voxel3dEffect: EffectDescriptor<Voxel3dParams> = {
  id: 'voxel_3d',
  name: '3D Isometric Cubes',
  category: 'texture',
  description: 'Staggered isometric 3D cube lattice with independently shaded top, left, and right faces plus optional wireframe outlines',
  defaultParams: {
    cellSize: 12,
    hSpacing: 100,
    vSpacing: 100,
    topShade: 135,
    lightShade: 100,
    darkShade: 55,
    flip: false,
    outline: 0
  },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Cube Size', type: 'range', min: 4, max: 48, step: 1, defaultValue: 12, unit: 'px' },
    { id: 'hSpacing', label: 'H Spacing', type: 'range', min: 50, max: 150, step: 5, defaultValue: 100, unit: '%' },
    { id: 'vSpacing', label: 'V Spacing', type: 'range', min: 50, max: 150, step: 5, defaultValue: 100, unit: '%' },
    { id: 'topShade', label: 'Top Face Shade', type: 'range', min: 50, max: 200, step: 5, defaultValue: 135, unit: '%' },
    { id: 'lightShade', label: 'Lit Face Shade', type: 'range', min: 30, max: 150, step: 5, defaultValue: 100, unit: '%' },
    { id: 'darkShade', label: 'Dark Face Shade', type: 'range', min: 10, max: 120, step: 5, defaultValue: 55, unit: '%' },
    { id: 'flip', label: 'Flip Light Side', type: 'boolean', defaultValue: false },
    { id: 'outline', label: 'Edge Outline', type: 'range', min: 0, max: 100, step: 5, defaultValue: 0, unit: '%' }
  ],
  apply: (data, width, height, params) => applyVoxel3d(data, width, height, params)
};

// ============================================================================
// 4. Hex Mosaic (Verbatim 1w_w6bk2u9ijc.js `renderHexMosaic`)
// ============================================================================
export type HexOrient = 'pointy' | 'flat';

export interface HexMosaicParams {
  hexSize: number;
  orient: HexOrient;
  grout: number;
  groutColor: 'black' | 'white';
}

export function applyHexMosaic(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: HexMosaicParams
): void {
  const src = new Uint8ClampedArray(data);
  const sz = Math.max(4, Math.min(60, Math.round(params.hexSize ?? 16)));
  const isFlat = params.orient === 'flat';
  const groutAmt = clamp01(Number(params.grout ?? 0) / 100);
  const groutRGB = params.groutColor === 'white' ? 255 : 0;
  const total = w * h;
  const sqrt3 = Math.sqrt(3);
  const cellIds = new Int32Array(total);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let qf: number, rf: number;
      if (isFlat) {
        qf = ((2 / 3) * x) / sz;
        rf = ((-1 / 3) * x + (sqrt3 / 3) * y) / sz;
      } else {
        qf = ((sqrt3 / 3) * x - (1 / 3) * y) / sz;
        rf = ((2 / 3) * y) / sz;
      }
      const sf = -qf - rf;
      let qi = Math.round(qf);
      let si = Math.round(sf);
      let ri = Math.round(rf);
      const qd = Math.abs(qi - qf);
      const sd = Math.abs(si - sf);
      const rd = Math.abs(ri - rf);
      if (qd > sd && qd > rd) qi = -si - ri;
      else if (sd > rd) si = -qi - ri;
      else ri = -qi - si;

      const pIdx = row + x;
      cellIds[pIdx] = (qi + 2048) * 65536 + (ri + 2048);

      let cx: number, cy: number;
      if (isFlat) {
        cx = 1.5 * qi * sz;
        cy = sz * ((sqrt3 / 2) * qi + sqrt3 * ri);
      } else {
        cx = sz * (sqrt3 * qi + (sqrt3 / 2) * ri);
        cy = 1.5 * ri * sz;
      }

      const sampleX = Math.min(w - 1, Math.max(0, cx | 0));
      const sampleY = Math.min(h - 1, Math.max(0, cy | 0));
      const sIdx = (sampleY * w + sampleX) * 4;
      const dIdx = pIdx * 4;
      data[dIdx] = src[sIdx];
      data[dIdx + 1] = src[sIdx + 1];
      data[dIdx + 2] = src[sIdx + 2];
    }
  }

  if (groutAmt > 0.02) {
    const thick = Math.max(1, Math.round(3 * groutAmt));
    const edgeMask = new Uint8Array(total);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const o = row + x;
        const c = cellIds[o];
        if (
          (x > 0 && cellIds[o - 1] !== c) ||
          (x < w - 1 && cellIds[o + 1] !== c) ||
          (y > 0 && cellIds[o - w] !== c) ||
          (y < h - 1 && cellIds[o + w] !== c)
        ) {
          edgeMask[o] = 1;
        }
      }
    }
    if (thick > 1) {
      const dilated = new Uint8Array(edgeMask);
      const r = thick - 1;
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          if (!edgeMask[row + x]) continue;
          for (let dy = -r; dy <= r; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -r; dx <= r; dx++) {
              const xx = x + dx;
              if (xx >= 0 && xx < w) dilated[yy * w + xx] = 1;
            }
          }
        }
      }
      edgeMask.set(dilated);
    }
    for (let i = 0; i < total; i++) {
      if (edgeMask[i]) {
        const idx = i * 4;
        data[idx] = groutRGB;
        data[idx + 1] = groutRGB;
        data[idx + 2] = groutRGB;
      }
    }
  }
}

export const hexMosaicEffect: EffectDescriptor<HexMosaicParams> = {
  id: 'hex_mosaic',
  name: 'Hex Mosaic',
  category: 'texture',
  description: 'Exact axial-cube hexagonal tile tessellation with pointy/flat orientation and adjustable grout seams',
  defaultParams: { hexSize: 16, orient: 'pointy', grout: 0, groutColor: 'black' },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'hexSize', label: 'Hex Size', type: 'range', min: 4, max: 60, step: 1, defaultValue: 16, unit: 'px' },
    {
      id: 'orient',
      label: 'Orientation',
      type: 'select',
      defaultValue: 'pointy',
      options: [
        { value: 'pointy', label: 'Pointy Top' },
        { value: 'flat', label: 'Flat Top' }
      ]
    },
    { id: 'grout', label: 'Grout Width', type: 'range', min: 0, max: 100, step: 2, defaultValue: 0, unit: '%' },
    {
      id: 'groutColor',
      label: 'Grout Color',
      type: 'select',
      defaultValue: 'black',
      options: [
        { value: 'black', label: 'Black' },
        { value: 'white', label: 'White' }
      ]
    }
  ],
  apply: (data, width, height, params) => applyHexMosaic(data, width, height, params)
};

// ============================================================================
// 5. Geometric Pattern (Cross, Diamond, Horizontal Lines, Diagonal Lines)
// ============================================================================
export type GeometricShape = 'cross' | 'diamond' | 'lines' | 'diagonal';

export interface GeometricPatternParams {
  shape: GeometricShape;
  cellSize: number;
  thickness: number;
}

export function applyGeometricPattern(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  params: GeometricPatternParams
): void {
  const shape: GeometricShape = params.shape || 'cross';
  const cell = Math.max(4, Math.min(48, Math.round(params.cellSize ?? 12)));
  const thickness = Math.max(0.2, Math.min(1.5, Number(params.thickness ?? 0.85)));
  const src = new Uint8ClampedArray(data);
  const half = cell * 0.5;

  for (let y = 0; y < height; y++) {
    const ty = y % cell;
    const y0 = y - ty;
    const cy = ty + 0.5 - half;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const tx = x % cell;
      const x0 = x - tx;
      const cx = tx + 0.5 - half;
      const [r, g, b] = sampleCellAverage(src, width, height, x0, y0, cell, cell);
      const lum = luma255(r, g, b) / 255;

      let hit = false;
      if (shape === 'cross') {
        const arm = cell * 0.42 * Math.max(0.15, lum);
        const lw = Math.max(0.75, cell * 0.12 * thickness);
        hit = (Math.abs(cy) <= lw && Math.abs(cx) <= arm) || (Math.abs(cx) <= lw && Math.abs(cy) <= arm);
      } else if (shape === 'diamond') {
        const rad = cell * 0.46 * Math.max(0.15, lum) * thickness;
        hit = Math.abs(cx) + Math.abs(cy) <= rad;
      } else if (shape === 'lines') {
        const lw = Math.max(0.75, cell * 0.42 * lum * thickness);
        hit = Math.abs(cy) <= lw;
      } else {
        const lw = Math.max(0.75, cell * 0.35 * lum * thickness);
        hit = Math.abs(cx + cy) <= lw * 1.414;
      }

      const idx = (row + x) * 4;
      if (hit) {
        data[idx] = clampByte(r);
        data[idx + 1] = clampByte(g);
        data[idx + 2] = clampByte(b);
      } else {
        data[idx] = 8;
        data[idx + 1] = 8;
        data[idx + 2] = 10;
      }
    }
  }
}

export const geometricPatternEffect: EffectDescriptor<GeometricPatternParams> = {
  id: 'geometric_pattern',
  name: 'Geometric Grid',
  category: 'texture',
  description: 'Luminance-scaled cross, diamond, horizontal, or diagonal line grid',
  defaultParams: { shape: 'cross', cellSize: 12, thickness: 0.85 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'shape',
      label: 'Shape',
      type: 'select',
      defaultValue: 'cross',
      options: [
        { value: 'cross', label: 'Crosses' },
        { value: 'diamond', label: 'Diamonds' },
        { value: 'lines', label: 'Horizontal Lines' },
        { value: 'diagonal', label: 'Diagonal Lines' }
      ]
    },
    { id: 'cellSize', label: 'Cell Size', type: 'range', min: 4, max: 48, step: 1, defaultValue: 12, unit: 'px' },
    { id: 'thickness', label: 'Stroke Weight', type: 'range', min: 0.2, max: 1.5, step: 0.05, defaultValue: 0.85 }
  ],
  apply: (data, width, height, params) => applyGeometricPattern(data, width, height, params)
};
