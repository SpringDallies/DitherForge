// DitherForge - Verbatim GlyphForge Texture, Voronoi, Delaunay, Tile & Denoise Effects (Batch 5E-1)
// Deterministic pure-CPU implementations (1:1 parity with desktop Rust).

import type { EffectDescriptor } from '../types';
import {
  clamp01,
  clampByte,
  fract,
  gfBoxBlurRGBA,
  luma01,
  luma255,
  mix,
  parseHexRgb,
  PI,
  TAU,
} from '../glyphforgeMath';
import {
  blendPixelRgb,
  drawCapsuleLine,
  fillCircleAA,
  fillPolygonEvenOdd,
  fillRectRGB,
  fillRingAA,
  strokePolygonLines,
} from '../glyphforgeRaster';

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
// 1. Crystallize Voronoi (1w renderCrystallize)
// ---------------------------------------------------------------------------
export interface CrystallizeParams {
  cells: number;   // 3..64 px
  jitter: number;  // 0..100 %
  outline: number; // 0..100 %
  seed: number;    // 0..100
}

function applyCrystallize(data: Uint8ClampedArray, w: number, h: number, p: CrystallizeParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const cell = Math.max(3, Math.round(p.cells ?? 24));
  const jitter = clamp01((p.jitter ?? 70) / 100);
  const outline = clamp01((p.outline ?? 0) / 100);
  const seed = (p.seed ?? 0) | 0;
  const hsh = (v: number) => fract(43758.5453 * Math.sin((v + 0.61803399 * seed) * 127.1));

  const cols = Math.ceil(w / cell) + 2;
  const rows = Math.ceil(h / cell) + 2;
  const totalCells = cols * rows;
  const sx = new Float32Array(totalCells);
  const sy = new Float32Array(totalCells);
  const sumR = new Float64Array(totalCells);
  const sumG = new Float64Array(totalCells);
  const sumB = new Float64Array(totalCells);
  const cnt = new Float64Array(totalCells);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * cols + c;
      sx[a] = (c - 1 + 0.5 + (hsh(2 * a) - 0.5) * jitter) * cell;
      sy[a] = (r - 1 + 0.5 + (hsh(2 * a + 1) - 0.5) * jitter) * cell;
    }
  }

  const idMap = new Int32Array(n);
  for (let y = 0; y < h; y++) {
    const gr = ((y / cell) | 0) + 1;
    for (let x = 0; x < w; x++) {
      const gc = ((x / cell) | 0) + 1;
      let bestD = 1e12;
      let bestId = gr * cols + gc;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = gr + dr;
        if (rr < 0 || rr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const cc = gc + dc;
          if (cc < 0 || cc >= cols) continue;
          const id = rr * cols + cc;
          const dx = x - sx[id];
          const dy = y - sy[id];
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            bestId = id;
          }
        }
      }
      const pIdx = (y * w + x) << 2;
      sumR[bestId] += src[pIdx];
      sumG[bestId] += src[pIdx + 1];
      sumB[bestId] += src[pIdx + 2];
      cnt[bestId]++;
      idMap[y * w + x] = bestId;
    }
  }

  for (let i = 0; i < totalCells; i++) {
    if (cnt[i] > 0) {
      sumR[i] /= cnt[i];
      sumG[i] /= cnt[i];
      sumB[i] /= cnt[i];
    }
  }

  const edgeMul = 1 - outline;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const id = idMap[i];
      let r = sumR[id];
      let g = sumG[id];
      let b = sumB[id];
      if (
        outline > 0 &&
        ((x > 0 && idMap[i - 1] !== id) ||
          (x < w - 1 && idMap[i + 1] !== id) ||
          (y > 0 && idMap[i - w] !== id) ||
          (y < h - 1 && idMap[i + w] !== id))
      ) {
        r *= edgeMul;
        g *= edgeMul;
        b *= edgeMul;
      }
      const pIdx = i << 2;
      data[pIdx] = clampByte(r);
      data[pIdx + 1] = clampByte(g);
      data[pIdx + 2] = clampByte(b);
    }
  }
}

export const crystallizeEffect: EffectDescriptor<CrystallizeParams> = {
  id: 'crystallize',
  name: 'Crystallize Facets',
  category: 'texture',
  description: 'Voronoi crystal polygon facets averaging enclosed pixels with optional seam darkening.',
  defaultParams: { cells: 24, jitter: 70, outline: 0, seed: 0 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cells', label: 'Facet Size', type: 'range', min: 3, max: 64, step: 1, defaultValue: 24, unit: 'px' },
    { id: 'jitter', label: 'Cell Jitter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'outline', label: 'Seam Ink', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'seed', label: 'Facet Seed', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0 },
  ],
  apply: applyCrystallize,
};

// ---------------------------------------------------------------------------
// 2. Isometric / Perspective 3D Column Extrusion (1w renderIsoExtrude)
// ---------------------------------------------------------------------------
export interface IsoExtrudeParams {
  cell: number;       // 0..100 (maps 88 -> 16 cols)
  height: number;     // 0..150 %
  gap: number;        // 0..100 %
  light: number;      // 0..100 %
  rotate: number;     // -180..180 deg
  pitch: number;      // 6..89 deg
  zoom: number;       // 35..300 %
  project: 'iso' | 'persp';
  colorMode: 'source' | 'mono' | 'heat';
}

function applyIsoExtrude(data: Uint8ClampedArray, w: number, h: number, p: IsoExtrudeParams): void {
  const src = new Uint8ClampedArray(data);
  const cols = Math.max(12, Math.min(110, Math.round(88 - ((p.cell ?? 55) / 100) * 72)));
  const rows = Math.max(6, Math.round((cols * h) / w));
  const extScale = (p.height ?? 55) / 100;
  const gap = Math.min(0.6, ((p.gap ?? 12) / 100) * 0.6);
  const lightAmt = clamp01((p.light ?? 55) / 100);
  const rotRad = ((p.rotate ?? 45) * PI) / 180;
  const pitchRad = (Math.max(6, Math.min(89, p.pitch ?? 32)) * PI) / 180;
  const zoom = Math.max(0.35, Math.min(3, (p.zoom ?? 100) / 100));
  const isPersp = (p.project ?? 'iso') === 'persp';
  const colorMode = p.colorMode ?? 'source';

  const cellW = w / cols;
  const cellH = h / rows;
  const grid: { r: number; g: number; b: number; v: number }[] = new Array(cols * rows);

  const acc = (fx: number, fy: number, out: [number, number, number]) => {
    const ix = Math.max(0, Math.min(w - 1, fx | 0));
    const iy = Math.max(0, Math.min(h - 1, fy | 0));
    const i = (iy * w + ix) << 2;
    out[0] += src[i];
    out[1] += src[i + 1];
    out[2] += src[i + 2];
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a: [number, number, number] = [0, 0, 0];
      acc((c + 0.5) * cellW, (r + 0.5) * cellH, a);
      acc((c + 0.25) * cellW, (r + 0.25) * cellH, a);
      acc((c + 0.75) * cellW, (r + 0.25) * cellH, a);
      acc((c + 0.25) * cellW, (r + 0.75) * cellH, a);
      acc((c + 0.75) * cellW, (r + 0.75) * cellH, a);
      const mr = a[0] / 5;
      const mg = a[1] / 5;
      const mb = a[2] / 5;
      grid[r * cols + c] = { r: mr, g: mg, b: mb, v: luma01(mr, mg, mb) };
    }
  }

  const heatColor = (t0: number): [number, number, number] => {
    const e = clamp01(t0);
    return [
      255 * clamp01(1.6 * e - 0.5),
      255 * clamp01(1 - 2.2 * Math.abs(e - 0.5)),
      255 * clamp01(1.4 - 2.4 * e),
    ];
  };

  const cg = Math.cos(rotRad);
  const sg = Math.sin(rotRad);
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const project3 = (vx: number, vy: number, vz: number): [number, number, number] => {
    const zRot = -vx * sg + vz * cg;
    return [vx * cg + vz * sg, vy * cp - zRot * sp, vy * sp + zRot * cp];
  };

  const halfS = 0.5 * (1 - gap);
  const D = 6 * extScale;
  const cxGrid = (cols - 1) / 2;
  const cyGrid = (rows - 1) / 2;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let b = 0; b < 8; b++) {
    const pt = project3(b & 1 ? cxGrid : -cxGrid, b & 4 ? D : 0, b & 2 ? cyGrid : -cyGrid);
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];
    if (pt[2] < minZ) minZ = pt[2];
    if (pt[2] > maxZ) maxZ = pt[2];
  }

  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;
  const fitScale = Math.min((0.92 * w) / Math.max(0.001, maxX - minX), (0.92 * h) / Math.max(0.001, maxY - minY)) * zoom;
  const focal = (maxZ - minZ) * 1.7 + 0.001;
  const camX = w * 0.5;
  const camY = h * 0.5;

  const toScreen = (pt: [number, number, number]): [number, number] => {
    let px = pt[0] - midX;
    let py = pt[1] - midY;
    if (isPersp) {
      const k = Math.max(0.4, Math.min(2.4, focal / (focal + (pt[2] - midZ))));
      px *= k;
      py *= k;
    }
    return [camX + px * fitScale, camY - py * fitScale];
  };

  const lAmb = 0.62 - 0.12 * lightAmt;
  const lDiff = 0.5 + 0.4 * lightAmt;
  const shadeNorm = (nx: number, ny: number, nz: number) =>
    Math.max(0.16, Math.min(1.08, lAmb + lDiff * (-0.427 * nx + 0.854 * ny - 0.299 * nz)));

  const dxCorner = [-1, 1, 1, -1];
  const dzCorner = [-1, -1, 1, 1];
  const faceNormals: [number, number, number][] = [
    [0, 0, -1],
    [1, 0, 0],
    [0, 0, 1],
    [-1, 0, 0],
  ];
  const topShade = shadeNorm(0, 1, 0);

  interface Face {
    pts: [number, number][];
    d: number;
    r: number;
    g: number;
    b: number;
  }
  const colsList: { baseD: number; faces: Face[] }[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cell = grid[row * cols + col];
      let cr = cell.r;
      let cgCol = cell.g;
      let cb = cell.b;
      if (colorMode === 'mono') {
        cr = cgCol = cb = 255 * cell.v;
      } else if (colorMode === 'heat') {
        const hc = heatColor(cell.v);
        cr = hc[0];
        cgCol = hc[1];
        cb = hc[2];
      }

      const colH = D * cell.v;
      const vx = col - cxGrid;
      const vz = row - cyGrid;
      const topPts: [number, number][] = [];
      const botPts: [number, number][] = [];
      for (let k = 0; k < 4; k++) {
        const cx = vx + dxCorner[k] * halfS;
        const cz = vz + dzCorner[k] * halfS;
        topPts.push(toScreen(project3(cx, colH, cz)));
        botPts.push(toScreen(project3(cx, 0, cz)));
      }

      const faces: Face[] = [];
      if (colH > 0.001) {
        for (let k = 0; k < 4; k++) {
          const k2 = (k + 1) % 4;
          const sh = shadeNorm(faceNormals[k][0], faceNormals[k][1], faceNormals[k][2]);
          const dAvg =
            (project3(vx + dxCorner[k] * halfS, colH * 0.5, vz + dzCorner[k] * halfS)[2] +
              project3(vx + dxCorner[k2] * halfS, colH * 0.5, vz + dzCorner[k2] * halfS)[2]) *
            0.5;
          faces.push({
            pts: [topPts[k], topPts[k2], botPts[k2], botPts[k]],
            d: dAvg,
            r: cr * sh,
            g: cgCol * sh,
            b: cb * sh,
          });
        }
        faces.sort((a, b2) => a.d - b2.d);
      }
      faces.push({
        pts: [topPts[0], topPts[1], topPts[2], topPts[3]],
        d: Infinity,
        r: cr * topShade,
        g: cgCol * topShade,
        b: cb * topShade,
      });
      colsList.push({ baseD: project3(vx, 0, vz)[2], faces });
    }
  }

  colsList.sort((a, b2) => a.baseD - b2.baseD);

  // Dark slate backdrop #0d0f14
  for (let i = 0; i < w * h; i++) {
    const idx = i << 2;
    data[idx] = 13;
    data[idx + 1] = 15;
    data[idx + 2] = 20;
  }

  for (const col of colsList) {
    for (const f of col.faces) {
      const poly = [
        f.pts[0][0], f.pts[0][1],
        f.pts[1][0], f.pts[1][1],
        f.pts[2][0], f.pts[2][1],
        f.pts[3][0], f.pts[3][1],
      ];
      fillPolygonEvenOdd(data, w, h, poly, f.r, f.g, f.b, 1);
    }
  }
}

export const isoExtrudeEffect: EffectDescriptor<IsoExtrudeParams> = {
  id: 'iso_extrude',
  name: 'Isometric 3D Bars',
  category: 'texture',
  description: '3D luminance-extruded voxel columns in orthographic or perspective projection with directional face shading.',
  defaultParams: {
    cell: 55,
    height: 55,
    gap: 12,
    light: 55,
    rotate: 45,
    pitch: 32,
    zoom: 100,
    project: 'iso',
    colorMode: 'source',
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cell', label: 'Column Density', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'height', label: 'Extrusion Height', type: 'range', min: 0, max: 150, step: 1, defaultValue: 55, unit: '%' },
    { id: 'gap', label: 'Column Gap', type: 'range', min: 0, max: 100, step: 1, defaultValue: 12, unit: '%' },
    { id: 'light', label: 'Directional Shade', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'rotate', label: 'Yaw Angle', type: 'range', min: -180, max: 180, step: 5, defaultValue: 45, unit: '°' },
    { id: 'pitch', label: 'Tilt Pitch', type: 'range', min: 6, max: 89, step: 1, defaultValue: 32, unit: '°' },
    { id: 'zoom', label: 'Camera Zoom', type: 'range', min: 35, max: 300, step: 5, defaultValue: 100, unit: '%' },
    {
      id: 'project',
      label: 'Projection',
      type: 'select',
      defaultValue: 'iso',
      options: [
        { value: 'iso', label: 'Isometric' },
        { value: 'persp', label: 'Perspective' },
      ],
    },
    {
      id: 'colorMode',
      label: 'Color Style',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Source Color' },
        { value: 'mono', label: 'Monochrome' },
        { value: 'heat', label: 'Thermal Relief' },
      ],
    },
  ],
  apply: applyIsoExtrude,
};

// ---------------------------------------------------------------------------
// 3. Low-Poly Delaunay Mesh (1w renderLowPoly)
// ---------------------------------------------------------------------------
export interface LowPolyParams {
  density: number;  // 120..3000 points
  edgeBias: number; // 0..100 %
  stroke: number;   // 0..100 %
  seed: number;     // 0..50
}

function bowyerWatson(pts: [number, number][]): [number, number, number][] {
  const n = pts.length;
  if (n < 3) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  const mx = (minX + maxX) * 0.5;
  const my = (minY + maxY) * 0.5;
  const verts = pts.slice();
  verts.push([mx - 20 * span, my - span]);
  verts.push([mx, my + 20 * span]);
  verts.push([mx + 20 * span, my - span]);

  const orient = (a: number, b: number, c: number): [number, number, number] => {
    const cross =
      (verts[b][0] - verts[a][0]) * (verts[c][1] - verts[a][1]) -
      (verts[b][1] - verts[a][1]) * (verts[c][0] - verts[a][0]);
    return cross < 0 ? [a, c, b] : [a, b, c];
  };

  const inCircle = (t: [number, number, number], px: number, py: number): boolean => {
    const ax = verts[t[0]][0] - px;
    const ay = verts[t[0]][1] - py;
    const bx = verts[t[1]][0] - px;
    const by = verts[t[1]][1] - py;
    const cx = verts[t[2]][0] - px;
    const cy = verts[t[2]][1] - py;
    return (
      (ax * ax + ay * ay) * (bx * cy - by * cx) -
        (bx * bx + by * by) * (ax * cy - ay * cx) +
        (cx * cx + cy * cy) * (ax * by - ay * bx) >
      0
    );
  };

  const hasEdge = (t: [number, number, number], u: number, v: number) =>
    (t[0] === u && t[1] === v) ||
    (t[1] === u && t[2] === v) ||
    (t[2] === u && t[0] === v) ||
    (t[0] === v && t[1] === u) ||
    (t[1] === v && t[2] === u) ||
    (t[2] === v && t[0] === u);

  let tris: [number, number, number][] = [orient(n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const px = verts[i][0];
    const py = verts[i][1];
    const bad: [number, number, number][] = [];
    for (const t of tris) {
      if (inCircle(t, px, py)) bad.push(t);
    }
    const badSet = new Set(bad);
    const poly: [number, number][] = [];
    for (const t of bad) {
      const edges: [number, number][] = [
        [t[0], t[1]],
        [t[1], t[2]],
        [t[2], t[0]],
      ];
      for (const [u, v] of edges) {
        let shared = false;
        for (const other of bad) {
          if (other !== t && hasEdge(other, u, v)) {
            shared = true;
            break;
          }
        }
        if (!shared) poly.push([u, v]);
      }
    }
    tris = tris.filter((t) => !badSet.has(t));
    for (const [u, v] of poly) tris.push(orient(u, v, i));
  }
  return tris.filter((t) => t[0] < n && t[1] < n && t[2] < n);
}

function applyLowPoly(data: Uint8ClampedArray, w: number, h: number, p: LowPolyParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const density = Math.max(120, Math.min(3000, Math.round(p.density ?? 900)));
  const edgeBias = clamp01((p.edgeBias ?? 60) / 100);
  const strokeAmt = clamp01((p.stroke ?? 0) / 100);
  const seedVal = (Math.imul((p.seed ?? 0) | 0, 0x9e3779b1) + 1) >>> 0 || 1;

  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    lum[i] = luma255(src[idx], src[idx + 1], src[idx + 2]);
  }
  const edge = new Float32Array(n);
  let maxE = 0.001;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1] +
        lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1];
      const gy =
        -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] +
        lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      const m = Math.hypot(gx, gy);
      edge[i] = m;
      if (m > maxE) maxE = m;
    }
  }

  const rand = mulberry32(seedVal);
  const pts: [number, number][] = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
    [(w / 2) | 0, 0],
    [(w / 2) | 0, h - 1],
    [0, (h / 2) | 0],
    [w - 1, (h / 2) | 0],
  ];

  const stepG = Math.max(6, Math.sqrt((w * h) / Math.max(1, Math.floor(0.4 * density))));
  for (let y = stepG * 0.5; y < h; y += stepG) {
    for (let x = stepG * 0.5; x < w; x += stepG) {
      const px = Math.min(w - 1, Math.max(0, (x + (rand() - 0.5) * stepG * 0.8) | 0));
      const py = Math.min(h - 1, Math.max(0, (y + (rand() - 0.5) * stepG * 0.8) | 0));
      pts.push([px, py]);
    }
  }

  const pPow = 0.4 + 4 * edgeBias;
  let attempts = 0;
  const maxAttempts = 60 * density;
  while (pts.length < density && attempts < maxAttempts) {
    attempts++;
    const px = (rand() * w) | 0;
    const py = (rand() * h) | 0;
    const eNorm = edge[py * w + px] / maxE;
    if (rand() < 0.03 + 0.97 * Math.pow(eNorm, pPow)) {
      pts.push([px, py]);
    }
  }

  const tris = bowyerWatson(pts);

  for (let i = 0; i < n; i++) {
    const idx = i << 2;
    data[idx] = 0;
    data[idx + 1] = 0;
    data[idx + 2] = 0;
  }

  for (const t of tris) {
    const [x0, y0] = pts[t[0]];
    const [x1, y1] = pts[t[1]];
    const [x2, y2] = pts[t[2]];
    const cx = Math.min(w - 1, Math.max(0, ((x0 + x1 + x2) / 3) | 0));
    const cy = Math.min(h - 1, Math.max(0, ((y0 + y1 + y2) / 3) | 0));
    const sIdx = (cy * w + cx) << 2;
    const tr = src[sIdx];
    const tg = src[sIdx + 1];
    const tb = src[sIdx + 2];
    const poly = [x0, y0, x1, y1, x2, y2];
    fillPolygonEvenOdd(data, w, h, poly, tr, tg, tb, 1);
    strokePolygonLines(data, w, h, poly, 1, tr, tg, tb, 1);
    if (strokeAmt > 0) {
      strokePolygonLines(data, w, h, poly, 1, 0, 0, 0, strokeAmt);
    }
  }
}

export const lowPolyEffect: EffectDescriptor<LowPolyParams> = {
  id: 'low_poly',
  name: 'Low-Poly Delaunay',
  category: 'texture',
  description: 'Edge-weighted Bowyer-Watson Delaunay triangle mesh with optional wireframe overlay.',
  defaultParams: { density: 900, edgeBias: 60, stroke: 0, seed: 0 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'density', label: 'Vertex Budget', type: 'range', min: 120, max: 3000, step: 20, defaultValue: 900 },
    { id: 'edgeBias', label: 'Edge Attraction', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'stroke', label: 'Wireframe Ink', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'seed', label: 'Mesh Seed', type: 'range', min: 0, max: 50, step: 1, defaultValue: 0 },
  ],
  apply: applyLowPoly,
};

// ---------------------------------------------------------------------------
// 4. Stained Glass (1w renderStainedGlass - all 8 patterns)
// ---------------------------------------------------------------------------
export type StainedGlassPattern =
  | 'shards' | 'rose' | 'lattice' | 'diamond' | 'hexagon' | 'triangle' | 'fan' | 'chevron';

export interface StainedGlassParams {
  cells: number;      // 8..80
  lead: number;       // 1..6 px
  saturation: number; // 0..100 %
  glow: number;       // 0..100 %
  jitter: number;     // 0..100 %
  pattern: StainedGlassPattern;
}

function applyStainedGlass(data: Uint8ClampedArray, w: number, h: number, p: StainedGlassParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const cell = Math.max(8, Math.min(80, Math.round(p.cells ?? 26)));
  const lead = Math.max(1, Math.min(6, Math.round(p.lead ?? 2)));
  const sat = 1 + ((p.saturation ?? 60) / 100) * 1.2;
  const glow = clamp01((p.glow ?? 40) / 100);
  const jitter = clamp01((p.jitter ?? 70) / 100);
  const pat = p.pattern ?? 'shards';
  const hsh = (v: number) => fract(43758.5453 * Math.sin(127.1 * v));

  const idMap = new Int32Array(n);
  let maxId = 0;

  if (pat === 'rose') {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(w, h) * 0.5;
    const rings = Math.max(3, Math.round(maxR / cell));
    const rStep = maxR / rings;
    const sectors = Math.max(8, Math.min(64, Math.round((PI * maxR) / cell)));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy);
        let ang = Math.atan2(dy, dx);
        if (ang < 0) ang += TAU;
        const ri = Math.min(rings - 1, (dist / rStep) | 0);
        const si = (((ang / TAU) * sectors + (ri & 1 ? 0.5 : 0)) | 0) % sectors;
        const id = ri * sectors + si;
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else if (pat === 'lattice') {
    const cols = Math.ceil(w / cell);
    for (let y = 0; y < h; y++) {
      const ry = (y / cell) | 0;
      for (let x = 0; x < w; x++) {
        const id = ry * cols + ((x / cell) | 0);
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else if (pat === 'diamond') {
    const t = 0.86 * cell;
    const cols = Math.ceil((w + h) / t) + 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = ((x + y) / t) | 0;
        const v = ((x - y + h) / t) | 0;
        const id = v * cols + u;
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else if (pat === 'hexagon') {
    const t = 0.62 * cell;
    const rows = Math.ceil(h / t) + 6;
    const cols = Math.ceil(w / t) + rows + 8;
    const off = rows + 4;
    const sq3 = Math.sqrt(3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const q = ((sq3 / 3) * x - y / 3) / t;
        const r = ((2 / 3) * y) / t;
        const s = -q - r;
        let rq = Math.round(q);
        const rs = Math.round(s);
        let rr = Math.round(r);
        const dq = Math.abs(rq - q);
        const ds = Math.abs(rs - s);
        const dr = Math.abs(rr - r);
        if (dq > ds && dq > dr) rq = -rs - rr;
        else if (dr > dq && dr > ds) rr = -rq - rs;
        const id = (rr + off) * cols + (rq + off);
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else if (pat === 'triangle') {
    const cols = Math.ceil(w / cell);
    for (let y = 0; y < h; y++) {
      const ry = (y / cell) | 0;
      const fy = (y - ry * cell) / cell;
      for (let x = 0; x < w; x++) {
        const rx = (x / cell) | 0;
        const fx = (x - rx * cell) / cell;
        const sub = (rx + ry) & 1 ? (fx + fy < 1 ? 0 : 1) : fx < fy ? 0 : 1;
        const id = (ry * cols + rx) * 2 + sub;
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else if (pat === 'fan') {
    const ryStep = 0.5 * cell;
    const rad = 0.86 * cell;
    const rad2 = rad * rad;
    const stride = Math.ceil(w / cell) + 6;
    for (let y = 0; y < h; y++) {
      const gr = (y / ryStep) | 0;
      for (let x = 0; x < w; x++) {
        let bestId = -1;
        let maxY = -1e9;
        let minD2 = 1e12;
        let fallbackId = 0;
        for (let r = gr - 1; r <= gr + 1; r++) {
          const xOff = r & 1 ? 0.5 * cell : 0;
          const cy = r * ryStep;
          const gc = Math.round((x - xOff) / cell);
          for (let c = gc - 1; c <= gc + 1; c++) {
            const dx = x - (c * cell + xOff);
            const dy = y - cy;
            const d2 = dx * dx + dy * dy;
            const pid = (r + 2) * stride + (c + 2);
            if (d2 <= rad2 && cy > maxY) {
              maxY = cy;
              bestId = pid;
            }
            if (d2 < minD2) {
              minD2 = d2;
              fallbackId = pid;
            }
          }
        }
        const id = bestId >= 0 ? bestId : fallbackId;
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else if (pat === 'chevron') {
    const stride = Math.ceil((w + cell) / cell) + 4;
    for (let y = 0; y < h; y++) {
      const ry = (y / cell) | 0;
      const shift = (ry & 1 ? -1 : 1) * (y - ry * cell) + cell;
      for (let x = 0; x < w; x++) {
        const id = ry * stride + (((x + shift) / cell) | 0);
        idMap[y * w + x] = id;
        if (id > maxId) maxId = id;
      }
    }
  } else {
    // shards Voronoi
    const cols = Math.ceil(w / cell) + 2;
    const rows = Math.ceil(h / cell) + 2;
    const sx = new Float32Array(cols * rows);
    const sy = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * cols + c;
        sx[a] = (c - 1 + 0.5 + (hsh(2 * a) - 0.5) * jitter) * cell;
        sy[a] = (r - 1 + 0.5 + (hsh(2 * a + 1) - 0.5) * jitter) * cell;
      }
    }
    for (let y = 0; y < h; y++) {
      const gr = ((y / cell) | 0) + 1;
      for (let x = 0; x < w; x++) {
        const gc = ((x / cell) | 0) + 1;
        let bestD = 1e12;
        let bestId = gr * cols + gc;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = gr + dr;
          if (rr < 0 || rr >= rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            const cc = gc + dc;
            if (cc < 0 || cc >= cols) continue;
            const id = rr * cols + cc;
            const dx = x - sx[id];
            const dy = y - sy[id];
            const d = dx * dx + dy * dy;
            if (d < bestD) {
              bestD = d;
              bestId = id;
            }
          }
        }
        idMap[y * w + x] = bestId;
        if (bestId > maxId) maxId = bestId;
      }
    }
  }

  const numIds = maxId + 1;
  const sumR = new Float64Array(numIds);
  const sumG = new Float64Array(numIds);
  const sumB = new Float64Array(numIds);
  const cnt = new Float64Array(numIds);
  for (let i = 0; i < n; i++) {
    const id = idMap[i];
    const pIdx = i << 2;
    sumR[id] += src[pIdx];
    sumG[id] += src[pIdx + 1];
    sumB[id] += src[pIdx + 2];
    cnt[id]++;
  }
  for (let i = 0; i < numIds; i++) {
    if (cnt[i] > 0) {
      sumR[i] /= cnt[i];
      sumG[i] /= cnt[i];
      sumB[i] /= cnt[i];
    }
  }

  const leadMask = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const id = idMap[i];
      if (
        (x > 0 && idMap[i - 1] !== id) ||
        (x < w - 1 && idMap[i + 1] !== id) ||
        (y > 0 && idMap[i - w] !== id) ||
        (y < h - 1 && idMap[i + w] !== id)
      ) {
        leadMask[i] = 1;
      }
    }
  }
  if (lead > 1) {
    const dilated = new Uint8Array(leadMask);
    const pad = lead - 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!leadMask[y * w + x]) continue;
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
    leadMask.set(dilated);
  }

  const glowMul = 1 + 0.35 * glow;
  for (let i = 0; i < n; i++) {
    const pIdx = i << 2;
    if (leadMask[i]) {
      data[pIdx] = 18;
      data[pIdx + 1] = 18;
      data[pIdx + 2] = 22;
      continue;
    }
    const id = idMap[i];
    let r = sumR[id];
    let g = sumG[id];
    let b = sumB[id];
    const lum = luma255(r, g, b);
    r = (lum + (r - lum) * sat) * glowMul;
    g = (lum + (g - lum) * sat) * glowMul;
    b = (lum + (b - lum) * sat) * glowMul;
    data[pIdx] = clampByte(r);
    data[pIdx + 1] = clampByte(g);
    data[pIdx + 2] = clampByte(b);
  }
}

export const stainedGlassEffect: EffectDescriptor<StainedGlassParams> = {
  id: 'stained_glass',
  name: 'Stained Glass Leadwork',
  category: 'texture',
  description: 'Cathedral glass panes across 8 architectural lead patterns with backlit saturation and camed borders.',
  defaultParams: { cells: 26, lead: 2, saturation: 60, glow: 40, jitter: 70, pattern: 'shards' },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'pattern',
      label: 'Lead Pattern',
      type: 'select',
      defaultValue: 'shards',
      options: [
        { value: 'shards', label: 'Voronoi Shards' },
        { value: 'rose', label: 'Cathedral Rose' },
        { value: 'lattice', label: 'Square Lattice' },
        { value: 'diamond', label: 'Diamond Quarries' },
        { value: 'hexagon', label: 'Honeycomb Hex' },
        { value: 'triangle', label: 'Triangle Quilt' },
        { value: 'fan', label: 'Scallop Fan' },
        { value: 'chevron', label: 'Herringbone Chevron' },
      ],
    },
    { id: 'cells', label: 'Pane Scale', type: 'range', min: 8, max: 80, step: 1, defaultValue: 26, unit: 'px' },
    { id: 'lead', label: 'Lead Width', type: 'range', min: 1, max: 6, step: 1, defaultValue: 2, unit: 'px' },
    { id: 'saturation', label: 'Glass Saturation', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'glow', label: 'Transmitted Glow', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'jitter', label: 'Shard Jitter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
  ],
  apply: applyStainedGlass,
};

// ---------------------------------------------------------------------------
// 5. Truchet Tiles (1w renderTruchet)
// ---------------------------------------------------------------------------
export interface TruchetParams {
  tileSize: number; // 1..100
  style: 'arcs' | 'diagonal' | 'triangle';
  weight: number;   // 1..100
  tone: number;     // 0..100
  colorMode: 'mono' | 'ink' | 'source';
}

function drawArcQuadrant(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rad: number,
  lw: number,
  a0: number,
  a1: number,
  r: number,
  g: number,
  b: number
): void {
  const halfW = lw * 0.5;
  const outer = rad + halfW;
  const inner = Math.max(0, rad - halfW);
  const steps = Math.max(8, Math.ceil((rad * (a1 - a0)) / 1.5));
  for (let i = 0; i < steps; i++) {
    const t0 = a0 + ((a1 - a0) * i) / steps;
    const t1 = a0 + ((a1 - a0) * (i + 1)) / steps;
    drawCapsuleLine(
      data,
      w,
      h,
      cx + Math.cos(t0) * rad,
      cy + Math.sin(t0) * rad,
      cx + Math.cos(t1) * rad,
      cy + Math.sin(t1) * rad,
      outer - inner,
      r,
      g,
      b,
      1
    );
  }
}

function applyTruchet(data: Uint8ClampedArray, w: number, h: number, p: TruchetParams): void {
  const src = new Uint8ClampedArray(data);
  const tile = Math.max(8, Math.round((Math.min(w, h) / 40) * (1 + ((p.tileSize ?? 45) / 100) * 6)));
  const style = p.style ?? 'arcs';
  const baseW = 0.5 + ((p.weight ?? 30) / 100) * (0.45 * tile);
  const toneAmt = clamp01((p.tone ?? 70) / 100);
  const colorMode = p.colorMode ?? 'mono';

  const isInk = colorMode === 'ink';
  const bg = isInk ? [244, 240, 230] : [11, 11, 11];
  const fg = isInk ? [22, 19, 15] : [244, 244, 244];

  for (let i = 0; i < w * h; i++) {
    const idx = i << 2;
    data[idx] = bg[0];
    data[idx + 1] = bg[1];
    data[idx + 2] = bg[2];
  }

  const hsh = (v: number) => fract(43758.5453 * Math.sin(127.1 * v));
  const samplePx = (px: number, py: number): [number, number, number] => {
    const ix = Math.max(0, Math.min(w - 1, px | 0));
    const iy = Math.max(0, Math.min(h - 1, py | 0));
    const idx = (iy * w + ix) << 2;
    return [src[idx], src[idx + 1], src[idx + 2]];
  };

  for (let ty = 0; ty < h; ty += tile) {
    for (let tx = 0; tx < w; tx += tile) {
      const c0 = samplePx(tx + tile * 0.5, ty + tile * 0.5);
      const c1 = samplePx(tx + tile * 0.25, ty + tile * 0.25);
      const c2 = samplePx(tx + tile * 0.75, ty + tile * 0.25);
      const c3 = samplePx(tx + tile * 0.25, ty + tile * 0.75);
      const c4 = samplePx(tx + tile * 0.75, ty + tile * 0.75);
      const mr = (c0[0] + c1[0] + c2[0] + c3[0] + c4[0]) / 5;
      const mg = (c0[1] + c1[1] + c2[1] + c3[1] + c4[1]) / 5;
      const mb = (c0[2] + c1[2] + c2[2] + c3[2] + c4[2]) / 5;
      const darkness = 1 - luma01(mr, mg, mb);
      const flip = hsh(((tx / tile) | 0) + 57.7 * ((ty / tile) | 0)) < 0.5;

      let cr: number;
      let cg: number;
      let cb: number;
      if (colorMode === 'source') {
        cr = mr;
        cg = mg;
        cb = mb;
      } else {
        const tm = toneAmt * (1 - darkness);
        cr = fg[0] + (bg[0] - fg[0]) * tm;
        cg = fg[1] + (bg[1] - fg[1]) * tm;
        cb = fg[2] + (bg[2] - fg[2]) * tm;
      }

      const lw = Math.max(0.4, baseW * (1 + toneAmt * (2 * darkness - 1)));
      if (style === 'triangle') {
        const pts = flip
          ? [tx, ty, tx + tile, ty, tx, ty + tile]
          : [tx + tile, ty, tx + tile, ty + tile, tx, ty + tile];
        fillPolygonEvenOdd(data, w, h, pts, cr, cg, cb, 1);
      } else if (style === 'diagonal') {
        if (flip) {
          drawCapsuleLine(data, w, h, tx, ty, tx + tile, ty + tile, lw, cr, cg, cb, 1);
        } else {
          drawCapsuleLine(data, w, h, tx + tile, ty, tx, ty + tile, lw, cr, cg, cb, 1);
        }
      } else {
        const r = tile * 0.5;
        if (flip) {
          drawArcQuadrant(data, w, h, tx, ty, r, lw, 0, PI * 0.5, cr, cg, cb);
          drawArcQuadrant(data, w, h, tx + tile, ty + tile, r, lw, PI, 1.5 * PI, cr, cg, cb);
        } else {
          drawArcQuadrant(data, w, h, tx + tile, ty, r, lw, PI * 0.5, PI, cr, cg, cb);
          drawArcQuadrant(data, w, h, tx, ty + tile, r, lw, 1.5 * PI, TAU, cr, cg, cb);
        }
      }
    }
  }
}

export const truchetEffect: EffectDescriptor<TruchetParams> = {
  id: 'truchet',
  name: 'Truchet Labyrinth',
  category: 'texture',
  description: 'Randomly rotated Smith arcs, diagonal mazes, or halftone triangles driven by local image luminance.',
  defaultParams: { tileSize: 45, style: 'arcs', weight: 30, tone: 70, colorMode: 'mono' },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'tileSize', label: 'Tile Scale', type: 'range', min: 5, max: 100, step: 1, defaultValue: 45 },
    {
      id: 'style',
      label: 'Tile Motif',
      type: 'select',
      defaultValue: 'arcs',
      options: [
        { value: 'arcs', label: 'Smith Quarter-Arcs' },
        { value: 'diagonal', label: 'Diagonal Maze' },
        { value: 'triangle', label: 'Split Triangles' },
      ],
    },
    { id: 'weight', label: 'Stroke Weight', type: 'range', min: 1, max: 100, step: 1, defaultValue: 30 },
    { id: 'tone', label: 'Tone Modulation', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    {
      id: 'colorMode',
      label: 'Palette',
      type: 'select',
      defaultValue: 'mono',
      options: [
        { value: 'mono', label: 'Dark Chalk' },
        { value: 'ink', label: 'Warm Paper Ink' },
        { value: 'source', label: 'Source Color' },
      ],
    },
  ],
  apply: applyTruchet,
};

// ---------------------------------------------------------------------------
// 6. Disco Mirrorball Tiles (0bh3r disco pass)
// ---------------------------------------------------------------------------
export interface DiscoTilesParams {
  cellSize: number;   // 6..48 px
  uniformity: number; // 0..100 %
  glare: number;      // 0..100 %
  dotGrid: number;    // 0..100 %
  seed: number;       // 1..50
}

function applyDiscoTiles(data: Uint8ClampedArray, w: number, h: number, p: DiscoTilesParams): void {
  const src = new Uint8ClampedArray(data);
  const cell = Math.max(4, Math.round(p.cellSize ?? 14));
  const uniformity = clamp01((p.uniformity ?? 80) / 100);
  const glareAmt = clamp01((p.glare ?? 75) / 100);
  const dotGrid = clamp01((p.dotGrid ?? 50) / 100);
  const seed = Math.max(1, Math.round(p.seed ?? 1)) >>> 0;

  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const pad = 1;
  const tileW = Math.max(2, cell - 2 * pad);
  const tileH = Math.max(2, cell - 2 * pad);

  // Near-black grouted disco sphere cavity
  for (let i = 0; i < w * h; i++) {
    const idx = i << 2;
    data[idx] = 6;
    data[idx + 1] = 6;
    data[idx + 2] = 9;
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let cnt = 0;
      const yEnd = Math.min(h, (r + 1) * cell);
      const xEnd = Math.min(w, (c + 1) * cell);
      for (let yy = r * cell; yy < yEnd; yy++) {
        for (let xx = c * cell; xx < xEnd; xx++) {
          const si = (yy * w + xx) << 2;
          sumR += src[si];
          sumG += src[si + 1];
          sumB += src[si + 2];
          cnt++;
        }
      }
      if (!cnt) continue;
      sumR /= cnt;
      sumG /= cnt;
      sumB /= cnt;
      const lum = luma01(sumR, sumG, sumB);
      const gain = 1 + 0.45 * lum;

      const hRaw =
        ((Math.imul(0x165667b1, c) ^ Math.imul(0x27d4eb2f, r) ^ Math.imul(0x85ebca77, seed)) >>> 0) % 10000;
      const mul = 1 + (hRaw / 10000 - 0.5) * 2 * (0.5 * (1 - uniformity));

      const mr = clampByte(sumR * gain * mul);
      const mg = clampByte(sumG * gain * mul);
      const mb = clampByte(sumB * gain * mul);

      const hiMix = 0.3 + 0.45 * lum;
      const hr = Math.min(255, mr + (255 - mr) * hiMix);
      const hg = Math.min(255, mg + (255 - mg) * hiMix);
      const hb = Math.min(255, mb + (255 - mb) * hiMix);
      const dr = 0.6 * mr;
      const dg = 0.6 * mg;
      const db = 0.6 * mb;

      const x0 = c * cell + pad;
      const y0 = r * cell + pad;
      const x1 = Math.min(w, x0 + tileW);
      const y1 = Math.min(h, y0 + tileH);

      for (let py = y0; py < y1; py++) {
        const ty = tileH > 1 ? (py - y0) / (tileH - 1) : 0;
        let fr: number;
        let fg: number;
        let fb: number;
        if (ty < 0.18) {
          const t = ty / 0.18;
          fr = hr + (mr - hr) * t;
          fg = hg + (mg - hg) * t;
          fb = hb + (mb - hb) * t;
        } else {
          const t = (ty - 0.18) / 0.82;
          fr = mr + (dr - mr) * t;
          fg = mg + (dg - mg) * t;
          fb = mb + (db - mb) * t;
        }
        for (let px = x0; px < x1; px++) {
          const idx = (py * w + px) << 2;
          data[idx] = clampByte(fr);
          data[idx + 1] = clampByte(fg);
          data[idx + 2] = clampByte(fb);
        }
      }

      if (lum > 0.45) {
        const lipA = clamp01((lum - 0.45) * 1.4);
        fillRectRGB(data, w, h, x0, y0, x1, y0 + 1, 255, 255, 255, lipA);
      }

      if (glareAmt > 0 && lum > 0.55) {
        const gRad = 1.6 * tileW;
        const gx = x0 + tileW * 0.5;
        const gy = y0 + tileH * 0.5;
        const peak = 0.55 * glareAmt * Math.min(1, (lum - 0.55) / 0.45);
        const padG = Math.ceil(gRad);
        for (let py = Math.max(0, (gy - padG) | 0); py < Math.min(h, Math.ceil(gy + padG)); py++) {
          for (let px = Math.max(0, (gx - padG) | 0); px < Math.min(w, Math.ceil(gx + padG)); px++) {
            const d = Math.hypot(px + 0.5 - gx, py + 0.5 - gy) / gRad;
            if (d >= 1) continue;
            const add = (d < 0.5 ? mix(peak, peak * 0.35, d / 0.5) : mix(peak * 0.35, 0, (d - 0.5) / 0.5)) * 255;
            const idx = (py * w + px) << 2;
            data[idx] = clampByte(data[idx] + add);
            data[idx + 1] = clampByte(data[idx + 1] + add);
            data[idx + 2] = clampByte(data[idx + 2] + add);
          }
        }
      }
    }
  }

  if (dotGrid > 0) {
    const rDot = Math.max(0.75, 0.11 * cell) * 2.6;
    const radCeil = Math.ceil(rDot);
    for (let r = 0; r < rows; r++) {
      const cy = r * cell + cell * 0.5;
      for (let c = 0; c < cols; c++) {
        const cx = c * cell + cell * 0.5;
        for (let py = Math.max(0, (cy - radCeil) | 0); py < Math.min(h, Math.ceil(cy + radCeil)); py++) {
          for (let px = Math.max(0, (cx - radCeil) | 0); px < Math.min(w, Math.ceil(cx + radCeil)); px++) {
            const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / rDot;
            if (d >= 1) continue;
            const k = (d < 0.34 ? 1 : d < 0.46 ? 0.3 : 0.3 * (1 - (d - 0.46) / 0.54)) * 0.6 * dotGrid;
            const idx = (py * w + px) << 2;
            data[idx] = clampByte(data[idx] + (255 - data[idx]) * k);
            data[idx + 1] = clampByte(data[idx + 1] + (255 - data[idx + 1]) * k);
            data[idx + 2] = clampByte(data[idx + 2] + (255 - data[idx + 2]) * k);
          }
        }
      }
    }
  }
}

export const discoTilesEffect: EffectDescriptor<DiscoTilesParams> = {
  id: 'disco_tiles',
  name: 'Disco Mirrorball Tiles',
  category: 'texture',
  description: 'Beveled mirrorball mosaic facets with random tilt reflectance, top lip specular, and star glints.',
  defaultParams: { cellSize: 14, uniformity: 80, glare: 75, dotGrid: 50, seed: 1 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Facet Pitch', type: 'range', min: 6, max: 48, step: 1, defaultValue: 14, unit: 'px' },
    { id: 'uniformity', label: 'Mirror Uniformity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' },
    { id: 'glare', label: 'Highlight Glints', type: 'range', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
    { id: 'dotGrid', label: 'Specular Dots', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'seed', label: 'Mirror Seed', type: 'range', min: 1, max: 50, step: 1, defaultValue: 1 },
  ],
  apply: applyDiscoTiles,
};

// ---------------------------------------------------------------------------
// 7. Shapes Vector Grid (0bh3r drawShapesPass)
// ---------------------------------------------------------------------------
export type ShapeGridKind =
  | 'everything' | 'square' | 'rect' | 'rectV' | 'rectH' | 'circle'
  | 'triangle' | 'diamond' | 'hexagon' | 'octagon' | 'star' | 'cross'
  | 'chevron' | 'trapezoid' | 'concentric' | 'gear' | 'flower'
  | 'shuriken' | 'lightning' | 'diagonal' | 'spiral' | 'leaf' | 'pacman';

export interface ShapesGridParams {
  cellSize: number; // 6..48 px
  kind: ShapeGridKind;
  modifier: 'none' | 'halftone' | 'posterize' | 'edgeDetect' | 'checkerboard' | 'stretchV' | 'stretchH';
  colorMode: 'source' | 'white' | 'palette';
  coverage: number; // 10..100 %
}

const SHAPE_PALETTE: [number, number, number][] = [
  [255, 215, 0],
  [255, 122, 89],
  [255, 59, 105],
  [168, 85, 247],
  [59, 130, 246],
  [34, 197, 94],
  [6, 182, 212],
  [255, 255, 255],
];

const ALL_SHAPE_KINDS: ShapeGridKind[] = [
  'square', 'rect', 'rectV', 'rectH', 'circle', 'triangle', 'diamond', 'hexagon',
  'octagon', 'star', 'cross', 'chevron', 'trapezoid', 'concentric', 'gear',
  'flower', 'shuriken', 'lightning', 'diagonal', 'spiral', 'leaf', 'pacman',
];

function drawGridShape(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  size: number,
  sx: number,
  sy: number,
  kind: ShapeGridKind,
  r: number,
  g: number,
  b: number
): void {
  const half = size * 0.5;
  const rx = half * sx;
  const ry = half * sy;
  const ngon = (n: number, radO: number, radI: number, offA: number) => {
    const pts: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = offA + (i / n) * TAU;
      const rad = radI > 0 && i % 2 === 1 ? radI : radO;
      pts.push(cx + Math.cos(a) * rad * sx, cy + Math.sin(a) * rad * sy);
    }
    fillPolygonEvenOdd(data, w, h, pts, r, g, b, 1);
  };

  switch (kind) {
    case 'rect':
      fillRectRGB(data, w, h, cx - rx, cy - size * 0.33 * sy, cx + rx, cy + size * 0.33 * sy, r, g, b, 1);
      break;
    case 'rectV':
      fillRectRGB(data, w, h, cx - size * 0.33 * sx, cy - ry, cx + size * 0.33 * sx, cy + ry, r, g, b, 1);
      break;
    case 'rectH':
      fillRectRGB(data, w, h, cx - rx, cy - half * 0.5 * sy, cx + rx, cy + half * 0.5 * sy, r, g, b, 1);
      break;
    case 'circle':
      fillCircleAA(data, w, h, cx, cy, Math.min(rx, ry), r, g, b, 1);
      break;
    case 'concentric': {
      const rr = Math.min(rx, ry);
      fillRingAA(data, w, h, cx, cy, rr, 0.7 * rr, r, g, b, 1);
      fillCircleAA(data, w, h, cx, cy, 0.36 * rr, r, g, b, 1);
      break;
    }
    case 'triangle': {
      const th = (size * Math.sqrt(3)) / 2;
      fillPolygonEvenOdd(
        data,
        w,
        h,
        [cx, cy - ((2 * th) / 3) * sy, cx + rx, cy + (th / 3) * sy, cx - rx, cy + (th / 3) * sy],
        r,
        g,
        b,
        1
      );
      break;
    }
    case 'diamond':
      fillPolygonEvenOdd(data, w, h, [cx, cy - ry, cx + rx, cy, cx, cy + ry, cx - rx, cy], r, g, b, 1);
      break;
    case 'hexagon':
      ngon(6, half, -1, -PI * 0.5);
      break;
    case 'octagon':
      ngon(8, half, -1, -PI / 8);
      break;
    case 'star':
      ngon(10, half, size / 4.5, -PI * 0.5);
      break;
    case 'gear': {
      ngon(16, half, 0.36 * size, 0);
      fillCircleAA(data, w, h, cx, cy, 0.13 * Math.min(rx, ry) * 2, 0, 0, 0, 1);
      break;
    }
    case 'shuriken':
      ngon(8, half, 0.18 * size, -PI * 0.5);
      break;
    case 'cross': {
      const t = size / 6;
      const hx = t * sx;
      const hy = t * sy;
      fillPolygonEvenOdd(
        data,
        w,
        h,
        [
          cx - hx, cy - ry, cx + hx, cy - ry, cx + hx, cy - hy, cx + rx, cy - hy,
          cx + rx, cy + hy, cx + hx, cy + hy, cx + hx, cy + ry, cx - hx, cy + ry,
          cx - hx, cy + hy, cx - rx, cy + hy, cx - rx, cy - hy, cx - hx, cy - hy,
        ],
        r,
        g,
        b,
        1
      );
      break;
    }
    case 'chevron': {
      const m = 0.3 * size;
      fillPolygonEvenOdd(
        data,
        w,
        h,
        [
          cx - rx, cy - ry, cx + (-half + m) * sx, cy - ry, cx, cy,
          cx + (-half + m) * sx, cy + ry, cx - rx, cy + ry, cx + (-half + 0.7 * m) * sx, cy,
        ],
        r,
        g,
        b,
        1
      );
      fillPolygonEvenOdd(
        data,
        w,
        h,
        [
          cx + (half - m) * sx, cy - ry, cx + rx, cy - ry, cx + (half - 0.3 * m) * sx, cy,
          cx + rx, cy + ry, cx + (half - m) * sx, cy + ry, cx + 0.3 * m * sx, cy,
        ],
        r,
        g,
        b,
        1
      );
      break;
    }
    case 'trapezoid': {
      const tw = 0.25 * size * sx;
      const bw = 0.425 * size * sx;
      const hh = 0.25 * size * sy;
      fillPolygonEvenOdd(data, w, h, [cx - tw, cy - hh, cx + tw, cy - hh, cx + bw, cy + hh, cx - bw, cy + hh], r, g, b, 1);
      break;
    }
    case 'lightning': {
      const rw = 0.35 * size * sx;
      fillPolygonEvenOdd(
        data,
        w,
        h,
        [
          cx + 0.2 * rw, cy - ry, cx - rw, cy - 0.05 * ry, cx - 0.1 * rw, cy - 0.05 * ry,
          cx - 0.4 * rw, cy + ry, cx + rw, cy + 0.05 * ry, cx + 0.1 * rw, cy + 0.05 * ry,
        ],
        r,
        g,
        b,
        1
      );
      break;
    }
    case 'diagonal': {
      const d = 0.22 * size;
      fillPolygonEvenOdd(
        data,
        w,
        h,
        [
          cx - rx, cy + (half - d) * sy, cx + (half - d) * sx, cy - ry,
          cx + rx, cy + (-half + d) * sy, cx + (-half + d) * sx, cy + ry,
        ],
        r,
        g,
        b,
        1
      );
      break;
    }
    case 'spiral': {
      const mr = Math.min(rx, ry) - 1;
      for (let i = 0; i < 24; i++) {
        const f = i / 24;
        const a = f * PI * 4.8;
        fillCircleAA(data, w, h, cx + Math.cos(a) * f * mr, cy + Math.sin(a) * f * mr, 0.8 + (1 - f) * 1.4, r, g, b, 1);
      }
      break;
    }
    case 'flower':
      ngon(12, half * 0.96, half * 0.36, 0);
      break;
    case 'leaf': {
      const pts: number[] = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const lx = Math.sin(a) * Math.pow(Math.abs(Math.sin(a * 0.5)), 0.35) * 0.55 * rx;
        const ly = -Math.cos(a) * ry;
        pts.push(cx + lx, cy + ly);
      }
      fillPolygonEvenOdd(data, w, h, pts, r, g, b, 1);
      break;
    }
    case 'pacman': {
      const rr = Math.min(rx, ry);
      const pts: number[] = [cx, cy];
      const gapA = PI / 3.4;
      for (let i = 0; i <= 14; i++) {
        const a = gapA + ((TAU - 2 * gapA) * i) / 14;
        pts.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      }
      fillPolygonEvenOdd(data, w, h, pts, r, g, b, 1);
      break;
    }
    default:
      fillRectRGB(data, w, h, cx - rx, cy - ry, cx + rx, cy + ry, r, g, b, 1);
      break;
  }
}

function applyShapesGrid(data: Uint8ClampedArray, w: number, h: number, p: ShapesGridParams): void {
  const src = new Uint8ClampedArray(data);
  const cell = Math.max(4, Math.round(p.cellSize ?? 12));
  const cols = Math.max(1, Math.floor(w / cell));
  const rows = Math.max(1, Math.floor(h / cell));
  const mod = p.modifier ?? 'halftone';
  const colorMode = p.colorMode ?? 'source';
  const cov = clamp01((p.coverage ?? 85) / 100);
  const kind = p.kind ?? 'square';

  const lum = new Float32Array(cols * rows);
  const colRgb = new Uint8ClampedArray(cols * rows * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      const xEnd = Math.min(w, (c + 1) * cell);
      const yEnd = Math.min(h, (r + 1) * cell);
      for (let py = r * cell; py < yEnd; py += 2) {
        for (let px = c * cell; px < xEnd; px += 2) {
          const i = (py * w + px) << 2;
          sr += src[i];
          sg += src[i + 1];
          sb += src[i + 2];
          cnt++;
        }
      }
      if (!cnt) continue;
      sr /= cnt;
      sg /= cnt;
      sb /= cnt;
      const ci = r * cols + c;
      lum[ci] = luma01(sr, sg, sb);
      colRgb[ci * 3] = sr;
      colRgb[ci * 3 + 1] = sg;
      colRgb[ci * 3 + 2] = sb;
    }
  }

  if (mod === 'posterize') {
    for (let i = 0; i < lum.length; i++) lum[i] = Math.round(lum[i] * 3) / 3;
  } else if (mod === 'edgeDetect') {
    const outL = new Float32Array(lum.length);
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c;
        const gx =
          -lum[i - cols - 1] - 2 * lum[i - 1] - lum[i + cols - 1] +
          lum[i - cols + 1] + 2 * lum[i + 1] + lum[i + cols + 1];
        const gy =
          -lum[i - cols - 1] - 2 * lum[i - cols] - lum[i - cols + 1] +
          lum[i + cols - 1] + 2 * lum[i + cols] + lum[i + cols + 1];
        outL[i] = Math.min(1, Math.hypot(gx, gy));
      }
    }
    lum.set(outL);
  }

  for (let i = 0; i < w * h; i++) {
    const idx = i << 2;
    data[idx] = 0;
    data[idx + 1] = 0;
    data[idx + 2] = 0;
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (mod === 'checkerboard' && ((c + r) & 1) === 0) continue;
      const ci = r * cols + c;
      const bVal = lum[ci];
      if (bVal < 1 - cov) continue;

      const k = kind === 'everything' ? ALL_SHAPE_KINDS[(17 * c + 31 * r) % ALL_SHAPE_KINDS.length] : kind;
      let sz = cell;
      let sx = 1;
      let sy = 1;
      if (mod === 'halftone') sz = cell * (0.15 + 1.05 * bVal);
      else if (mod === 'stretchV') sy = 0.5 + 1.6 * bVal;
      else if (mod === 'stretchH') sx = 0.5 + 1.6 * bVal;
      if (sz < 0.5) continue;

      let rr = 255;
      let gg = 255;
      let bb = 255;
      if (colorMode === 'source') {
        rr = colRgb[ci * 3];
        gg = colRgb[ci * 3 + 1];
        bb = colRgb[ci * 3 + 2];
      } else if (colorMode === 'palette') {
        const pal = SHAPE_PALETTE[Math.min(SHAPE_PALETTE.length - 1, (bVal * SHAPE_PALETTE.length) | 0)];
        rr = pal[0];
        gg = pal[1];
        bb = pal[2];
      }

      drawGridShape(data, w, h, c * cell + cell * 0.5, r * cell + cell * 0.5, sz, sx, sy, k, rr, gg, bb);
    }
  }
}

export const shapesGridEffect: EffectDescriptor<ShapesGridParams> = {
  id: 'shapes_grid',
  name: 'Geometric Shapes Grid',
  category: 'texture',
  description: 'Vector icon & symbol halftone mosaic across 22 procedural geometric shapes.',
  defaultParams: { cellSize: 12, kind: 'circle', modifier: 'halftone', colorMode: 'source', coverage: 85 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Cell Size', type: 'range', min: 6, max: 48, step: 1, defaultValue: 12, unit: 'px' },
    {
      id: 'kind',
      label: 'Shape',
      type: 'select',
      defaultValue: 'circle',
      options: [
        { value: 'everything', label: 'Every Shape' },
        { value: 'circle', label: 'Circle' },
        { value: 'square', label: 'Square' },
        { value: 'rect', label: 'Rectangle' },
        { value: 'rectV', label: 'Tall Rect' },
        { value: 'rectH', label: 'Wide Rect' },
        { value: 'triangle', label: 'Triangle' },
        { value: 'diamond', label: 'Diamond' },
        { value: 'hexagon', label: 'Hexagon' },
        { value: 'octagon', label: 'Octagon' },
        { value: 'star', label: 'Star' },
        { value: 'cross', label: 'Plus Cross' },
        { value: 'chevron', label: 'Double Chevron' },
        { value: 'trapezoid', label: 'Trapezoid' },
        { value: 'concentric', label: 'Bullseye' },
        { value: 'gear', label: 'Gear' },
        { value: 'flower', label: 'Flower' },
        { value: 'shuriken', label: 'Shuriken' },
        { value: 'lightning', label: 'Bolt' },
        { value: 'diagonal', label: 'Slash' },
        { value: 'spiral', label: 'Dot Spiral' },
        { value: 'leaf', label: 'Leaf' },
        { value: 'pacman', label: 'Pacman' },
      ],
    },
    {
      id: 'modifier',
      label: 'Response Mode',
      type: 'select',
      defaultValue: 'halftone',
      options: [
        { value: 'halftone', label: 'Size by Luma' },
        { value: 'stretchV', label: 'Vertical Stretch' },
        { value: 'stretchH', label: 'Horizontal Stretch' },
        { value: 'edgeDetect', label: 'Sobel Contours' },
        { value: 'posterize', label: 'Posterize' },
        { value: 'checkerboard', label: 'Checkerboard Skip' },
        { value: 'none', label: 'Uniform Grid' },
      ],
    },
    {
      id: 'colorMode',
      label: 'Color Mode',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Source Color' },
        { value: 'palette', label: 'Pop Palette' },
        { value: 'white', label: 'White Ink' },
      ],
    },
    { id: 'coverage', label: 'Threshold Cutoff', type: 'range', min: 10, max: 100, step: 1, defaultValue: 85, unit: '%' },
  ],
  apply: applyShapesGrid,
};

// ---------------------------------------------------------------------------
// 8. Median Reduce Noise (14oy7 reduceNoise)
// ---------------------------------------------------------------------------
export interface ReduceNoiseParams {
  amount: number; // 0..100 %
  radius: number; // 1..2 px
}

function applyReduceNoise(data: Uint8ClampedArray, w: number, h: number, p: ReduceNoiseParams): void {
  const amt = clamp01((p.amount ?? 60) / 100);
  if (amt <= 0 || w < 3 || h < 3) return;
  const rad = Math.max(1, Math.min(2, Math.round(p.radius ?? 1)));
  const src = new Uint8ClampedArray(data);

  if (rad === 1) {
    // Fast separable 3x3 exact median filter
    const stride = w * 4;
    const colMin = new Int32Array(stride);
    const colMid = new Int32Array(stride);
    const colMax = new Int32Array(stride);

    for (let y = 0; y < h; y++) {
      const yPrev = (y > 0 ? y - 1 : 0) * stride;
      const yCurr = y * stride;
      const yNext = (y < h - 1 ? y + 1 : h - 1) * stride;

      for (let i = 0; i < stride; i++) {
        if ((i & 3) === 3) continue;
        const a = src[yPrev + i];
        const b = src[yCurr + i];
        const c = src[yNext + i];
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        colMid[i] = c < lo ? lo : c > hi ? hi : c;
        colMin[i] = c < lo ? c : lo;
        colMax[i] = c > hi ? c : hi;
      }

      for (let ch = 0; ch < 3; ch++) {
        let lo0 = colMin[ch];
        let lo1 = lo0;
        let mid0 = colMid[ch];
        let mid1 = mid0;
        let hi0 = colMax[ch];
        let hi1 = hi0;

        for (let x = 0; x < w; x++) {
          const nxt = (x < w - 1 ? x + 1 : w - 1) * 4 + ch;
          const nLo = colMin[nxt];
          const nMid = colMid[nxt];
          const nHi = colMax[nxt];

          const maxOfMin = Math.max(lo0, lo1, nLo);
          const minOfMax = Math.min(hi0, hi1, nHi);
          let mLo = mid0;
          let mHi = mid1;
          if (mLo > mHi) {
            const tmp = mLo;
            mLo = mHi;
            mHi = tmp;
          }
          const midOfMid = nMid < mLo ? mLo : nMid > mHi ? mHi : nMid;
          let a = maxOfMin;
          let b = midOfMid;
          if (a > b) {
            const tmp = a;
            a = b;
            b = tmp;
          }
          const median = minOfMax < a ? a : minOfMax > b ? b : minOfMax;

          const outI = yCurr + x * 4 + ch;
          const orig = src[outI];
          data[outI] = clampByte(orig + (median - orig) * amt);

          lo0 = lo1;
          lo1 = nLo;
          mid0 = mid1;
          mid1 = nMid;
          hi0 = hi1;
          hi1 = nHi;
        }
      }
    }
    return;
  }

  // Sliding histogram 5x5 exact median
  const need = ((2 * rad + 1) * (2 * rad + 1) >> 1) + 1;
  const hist = new Uint32Array(256);
  for (let ch = 0; ch < 3; ch++) {
    for (let y = 0; y < h; y++) {
      hist.fill(0);
      for (let dy = -rad; dy <= rad; dy++) {
        const yy = Math.max(0, Math.min(h - 1, y + dy));
        for (let dx = -rad; dx <= rad; dx++) {
          const xx = dx < 0 ? 0 : dx;
          hist[src[(yy * w + xx) * 4 + ch]]++;
        }
      }
      let med = 0;
      let less = 0;
      let cum = 0;
      for (let b = 0; b < 256; b++) {
        cum += hist[b];
        if (cum >= need) {
          med = b;
          less = cum - hist[b];
          break;
        }
      }
      let f = (y * w) * 4 + ch;
      data[f] = clampByte(src[f] + (med - src[f]) * amt);

      for (let x = 1; x < w; x++) {
        const xRem = x - rad - 1 < 0 ? 0 : x - rad - 1;
        const xAdd = x + rad >= w ? w - 1 : x + rad;
        for (let dy = -rad; dy <= rad; dy++) {
          const yy = Math.max(0, Math.min(h - 1, y + dy));
          const rVal = src[(yy * w + xRem) * 4 + ch];
          hist[rVal]--;
          if (rVal < med) less--;
          const aVal = src[(yy * w + xAdd) * 4 + ch];
          hist[aVal]++;
          if (aVal < med) less++;
        }
        while (less + hist[med] < need) {
          less += hist[med];
          med++;
        }
        while (less >= need) {
          med--;
          less -= hist[med];
        }
        f = (y * w + x) * 4 + ch;
        data[f] = clampByte(src[f] + (med - src[f]) * amt);
      }
    }
  }
}

export const reduceNoiseEffect: EffectDescriptor<ReduceNoiseParams> = {
  id: 'reduce_noise',
  name: 'Reduce Noise (Median)',
  category: 'texture',
  description: 'Edge-preserving 3x3 / 5x5 exact median impulse & chroma noise suppression.',
  defaultParams: { amount: 60, radius: 1 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'amount', label: 'Denoise Blend', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'radius', label: 'Window Radius', type: 'range', min: 1, max: 2, step: 1, defaultValue: 1, unit: 'px' },
  ],
  apply: applyReduceNoise,
};
