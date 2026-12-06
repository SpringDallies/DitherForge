// DitherForge - Verbatim GlyphForge Surface, Shader Material & Analytical Effects (Batch 5E-2)
// Deterministic pure-CPU implementations (1:1 parity with desktop Rust).

import type { EffectDescriptor } from '../types';
import {
  clamp01,
  clampByte,
  fract,
  gfBoxBlurRGBA,
  gfHash21XY,
  gfHash22,
  gfMix3,
  gfSampleGLUV,
  gfSampleMirrorGLUV,
  luma01,
  luma255,
  mix,
  parseHexRgb,
  PI,
  smoothstep,
  TAU,
} from '../glyphforgeMath';
import {
  blendPixelRgb,
  drawCapsuleLine,
  fillCircleAA,
} from '../glyphforgeRaster';

// Verbatim Ashima 3D Simplex noise from 1citd renderMarble / renderTopography
function mod289(x: number): number {
  return x - Math.floor(x * (1.0 / 289.0)) * 289.0;
}
function permute(x: number): number {
  return mod289((x * 34.0 + 1.0) * x);
}
function taylorInvSqrt(r: number): number {
  return 1.79284291400159 - 0.85373472095314 * r;
}

function snoise3(vx: number, vy: number, vz: number): number {
  const C1 = 1.0 / 6.0;
  const C2 = 1.0 / 3.0;
  const s = (vx + vy + vz) * C2;
  const ix = Math.floor(vx + s);
  const iy = Math.floor(vy + s);
  const iz = Math.floor(vz + s);
  const t = (ix + iy + iz) * C1;
  const x0x = vx - ix + t;
  const x0y = vy - iy + t;
  const x0z = vz - iz + t;

  const gx = x0y <= x0x ? 1 : 0;
  const gy = x0z <= x0y ? 1 : 0;
  const gz = x0x <= x0z ? 1 : 0;
  const lx = 1 - gx;
  const ly = 1 - gy;
  const lz = 1 - gz;

  const i1x = Math.min(gx, lz);
  const i1y = Math.min(gy, lx);
  const i1z = Math.min(gz, ly);
  const i2x = Math.max(gx, lz);
  const i2y = Math.max(gy, lx);
  const i2z = Math.max(gz, ly);

  const x1x = x0x - i1x + C1;
  const x1y = x0y - i1y + C1;
  const x1z = x0z - i1z + C1;
  const x2x = x0x - i2x + C2;
  const x2y = x0y - i2y + C2;
  const x2z = x0z - i2z + C2;
  const x3x = x0x - 1.0 + 3.0 * C1;
  const x3y = x0y - 1.0 + 3.0 * C1;
  const x3z = x0z - 1.0 + 3.0 * C1;

  const mix0 = mod289(ix);
  const miy0 = mod289(iy);
  const miz0 = mod289(iz);

  const p0z = permute(miz0);
  const p1z = permute(miz0 + i1z);
  const p2z = permute(miz0 + i2z);
  const p3z = permute(miz0 + 1);

  const p0y = permute(p0z + miy0);
  const p1y = permute(p1z + miy0 + i1y);
  const p2y = permute(p2z + miy0 + i2y);
  const p3y = permute(p3z + miy0 + 1);

  const j0 = permute(p0y + mix0);
  const j1 = permute(p1y + mix0 + i1x);
  const j2 = permute(p2y + mix0 + i2x);
  const j3 = permute(p3y + mix0 + 1);

  const nsx = 1.0 / 7.0;
  const nsy = -3.0 * nsx + 1.0; // wait: D.wyz - D.xzx -> ns.z=1/7? Let's match exact D=(0,0.5,1,2): ns = 1/7 * (2, 0.5, 1) - (0, 1, 0) = (2/7, -13/14, 1/7)?
  // Actually D=(0.0,0.5,1.0,2.0), n_=1/7, D.wyz=(2,0.5,1), D.xzx=(0,1,0) => ns = (2/7, 0.5/7 - 1, 1/7) = (0.2857142857, -0.9285714286, 0.1428571429)
  const nsX = 2.0 / 7.0;
  const nsY = 0.5 / 7.0 - 1.0;
  const nsZ = 1.0 / 7.0;
  const nsZ2 = nsZ * nsZ;

  const evalGrad = (jv: number, xx: number, yy: number, zz: number): number => {
    const j = jv - 49.0 * Math.floor(jv * nsZ2);
    const x_ = Math.floor(j * nsZ);
    const y_ = Math.floor(j - 7.0 * x_);
    const x = x_ * nsX + nsY;
    const y = y_ * nsX + nsY;
    const h = 1.0 - Math.abs(x) - Math.abs(y);
    const sx = Math.floor(x) * 2 + 1;
    const sy = Math.floor(y) * 2 + 1;
    const sh = h < 0 ? -1 : 0;
    const px = x + sx * sh;
    const py = y + sy * sh;
    const pz = h;
    const inv = taylorInvSqrt(px * px + py * py + pz * pz);
    const d2 = Math.max(0.6 - (xx * xx + yy * yy + zz * zz), 0.0);
    return d2 * d2 * d2 * d2 * (px * inv * xx + py * inv * yy + pz * inv * zz);
  };

  return (
    42.0 *
    (evalGrad(j0, x0x, x0y, x0z) +
      evalGrad(j1, x1x, x1y, x1z) +
      evalGrad(j2, x2x, x2y, x2z) +
      evalGrad(j3, x3x, x3y, x3z))
  );
}

// ---------------------------------------------------------------------------
// 9. Lattice Network Graph (1citd renderLattice)
// ---------------------------------------------------------------------------
export interface LatticeParams {
  resolution: number;    // 0..100
  threshold: number;     // 0..100
  nodeSize: number;      // 0..100
  wireThickness: number; // 0..100
  wireOpacity: number;   // 0..100
  connections: 'ortho' | 'diag' | 'both';
  colorMode: 'source' | 'mono' | 'vivid';
  bloom: number;         // 0..100
  dimming: number;       // 0..100
  blur: number;          // 0..20
}

function applyLattice(data: Uint8ClampedArray, w: number, h: number, p: LatticeParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const resPct = clamp01((p.resolution ?? 40) / 100);
  const thresh = clamp01((p.threshold ?? 60) / 100);
  const nodePct = clamp01((p.nodeSize ?? 20) / 100);
  const wirePct = clamp01((p.wireThickness ?? 15) / 100);
  const wireAlpha = clamp01((p.wireOpacity ?? 70) / 100);
  const conn = p.connections ?? 'both';
  const colorMode = p.colorMode ?? 'source';
  const bloomAmt = clamp01((p.bloom ?? 50) / 100);
  const dimming = clamp01((p.dimming ?? 40) / 100);
  const bgBlur = Math.max(0, Math.round(p.blur ?? 0));

  let step = Math.max(4, Math.round(40 - 36 * resPct));
  while ((Math.floor(w / step) + 1) * (Math.floor(h / step) + 1) > 90000) step++;
  const cols = Math.floor(w / step) + 1;
  const rows = Math.floor(h / step) + 1;

  if (bgBlur > 0) gfBoxBlurRGBA(data, w, h, bgBlur);
  if (dimming > 0) {
    const dimK = 1 - 0.85 * dimming;
    for (let i = 0; i < n; i++) {
      const idx = i << 2;
      data[idx] = clampByte(data[idx] * dimK);
      data[idx + 1] = clampByte(data[idx + 1] * dimK);
      data[idx + 2] = clampByte(data[idx + 2] * dimK);
    }
  }

  interface Node {
    x: number;
    y: number;
    r: number;
    g: number;
    b: number;
    lum: number;
    active: boolean;
  }
  const nodes: Node[] = new Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    const py = Math.min(h - 1, gy * step);
    for (let gx = 0; gx < cols; gx++) {
      const px = Math.min(w - 1, gx * step);
      const si = (py * w + px) << 2;
      const r0 = src[si];
      const g0 = src[si + 1];
      const b0 = src[si + 2];
      const lum = luma01(r0, g0, b0);
      nodes[gy * cols + gx] = {
        x: gx * step,
        y: gy * step,
        r: Math.min(255, r0 * 1.35),
        g: Math.min(255, g0 * 1.35),
        b: Math.min(255, b0 * 1.35),
        lum,
        active: lum >= thresh,
      };
    }
  }

  const pickRgb = (r0: number, g0: number, b0: number): [number, number, number] => {
    if (colorMode === 'mono') return [255, 255, 255];
    if (colorMode === 'vivid') {
      const m = Math.max(r0, g0, b0);
      if (m > 0) {
        const s = 255 / m;
        return [Math.min(255, r0 * s), Math.min(255, g0 * s), Math.min(255, b0 * s)];
      }
    }
    return [r0, g0, b0];
  };

  const wireBuf = new Uint8ClampedArray(n * 4);
  const lineW = Math.max(0.5, 0.5 + 3 * wirePct);
  const drawEdge = (a: Node, b: Node) => {
    if (!a.active || !b.active) return;
    const [cr, cg, cb] = pickRgb((a.r + b.r) * 0.5, (a.g + b.g) * 0.5, (a.b + b.b) * 0.5);
    drawCapsuleLine(wireBuf, w, h, a.x, a.y, b.x, b.y, lineW, cr, cg, cb, wireAlpha);
  };

  const doOrtho = conn === 'ortho' || conn === 'both';
  const doDiag = conn === 'diag' || conn === 'both';
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const a = nodes[gy * cols + gx];
      if (!a.active) continue;
      if (doOrtho) {
        if (gx < cols - 1) drawEdge(a, nodes[gy * cols + gx + 1]);
        if (gy < rows - 1) drawEdge(a, nodes[(gy + 1) * cols + gx]);
      }
      if (doDiag) {
        if (gx < cols - 1 && gy < rows - 1) drawEdge(a, nodes[(gy + 1) * cols + gx + 1]);
        if (gx > 0 && gy < rows - 1) drawEdge(a, nodes[(gy + 1) * cols + gx - 1]);
      }
    }
  }

  if (nodePct > 0) {
    const baseRad = Math.max(0.5, 0.5 + 4 * nodePct);
    for (const nd of nodes) {
      if (!nd.active) continue;
      const [cr, cg, cb] = pickRgb(nd.r, nd.g, nd.b);
      fillCircleAA(wireBuf, w, h, nd.x, nd.y, baseRad * (0.5 + 0.5 * nd.lum), cr, cg, cb, 1);
    }
  }

  if (bloomAmt > 0) {
    const bloomBuf = new Uint8ClampedArray(wireBuf);
    gfBoxBlurRGBA(bloomBuf, w, h, Math.max(1, Math.round(6 * bloomAmt)));
    const bAlpha = Math.min(1, 0.4 + 0.6 * bloomAmt);
    for (let i = 0; i < n; i++) {
      const idx = i << 2;
      data[idx] = clampByte(data[idx] + bloomBuf[idx] * bAlpha + wireBuf[idx]);
      data[idx + 1] = clampByte(data[idx + 1] + bloomBuf[idx + 1] * bAlpha + wireBuf[idx + 1]);
      data[idx + 2] = clampByte(data[idx + 2] + bloomBuf[idx + 2] * bAlpha + wireBuf[idx + 2]);
    }
  } else {
    for (let i = 0; i < n; i++) {
      const idx = i << 2;
      data[idx] = clampByte(data[idx] + wireBuf[idx]);
      data[idx + 1] = clampByte(data[idx + 1] + wireBuf[idx + 1]);
      data[idx + 2] = clampByte(data[idx + 2] + wireBuf[idx + 2]);
    }
  }
}

export const latticeEffect: EffectDescriptor<LatticeParams> = {
  id: 'lattice',
  name: 'Lattice Mesh Graph',
  category: 'texture',
  description: 'Luminance-thresholded structural wireframe network with node vertices and additive bloom.',
  defaultParams: {
    resolution: 40,
    threshold: 60,
    nodeSize: 20,
    wireThickness: 15,
    wireOpacity: 70,
    connections: 'both',
    colorMode: 'source',
    bloom: 50,
    dimming: 40,
    blur: 0,
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'resolution', label: 'Node Density', type: 'range', min: 5, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'threshold', label: 'Luma Threshold', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'nodeSize', label: 'Vertex Radius', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'wireThickness', label: 'Wire Thickness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 15, unit: '%' },
    { id: 'wireOpacity', label: 'Wire Opacity', type: 'range', min: 5, max: 100, step: 1, defaultValue: 70, unit: '%' },
    {
      id: 'connections',
      label: 'Topology',
      type: 'select',
      defaultValue: 'both',
      options: [
        { value: 'both', label: 'Ortho + Diagonal' },
        { value: 'ortho', label: 'Orthogonal' },
        { value: 'diag', label: 'Diagonal' },
      ],
    },
    {
      id: 'colorMode',
      label: 'Wire Color',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Source Color' },
        { value: 'vivid', label: 'Vivid Normalized' },
        { value: 'mono', label: 'Pure White' },
      ],
    },
    { id: 'bloom', label: 'Wire Bloom', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'dimming', label: 'Plate Dimming', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'blur', label: 'Backdrop Blur', type: 'range', min: 0, max: 20, step: 1, defaultValue: 0, unit: 'px' },
  ],
  apply: applyLattice,
};

// ---------------------------------------------------------------------------
// 10. Fluid Marble (1citd renderMarble)
// ---------------------------------------------------------------------------
export interface MarbleParams {
  turbulence: number; // 0..100 %
  viscosity: number;  // 0..100 %
  detail: number;     // 0..100 %
  theme: 'source' | 'monochrome' | 'oilspill' | 'goldvein';
}

function applyMarble(data: Uint8ClampedArray, w: number, h: number, p: MarbleParams): void {
  const src = new Uint8ClampedArray(data);
  const turb = clamp01((p.turbulence ?? 50) / 100);
  const visc = clamp01((p.viscosity ?? 40) / 100);
  const det = clamp01((p.detail ?? 60) / 100);
  const themeId = p.theme === 'monochrome' ? 1 : p.theme === 'oilspill' ? 2 : p.theme === 'goldvein' ? 3 : 0;

  const initScale = mix(1, 10, visc);
  const initAmp = mix(0, 0.5, turb);
  const iters = Math.max(1, Math.min(6, Math.round(mix(1, 6, det))));
  const foldBlend = mix(0.1, 1.0, turb);
  const rgbTmp: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const uvy = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const uvx = (x + 0.5) / w;
      let qx = uvx;
      let qy = uvy;
      let scale = initScale;
      let amp = initAmp;

      for (let i = 0; i < iters; i++) {
        const nx = snoise3(qx * scale, qy * scale, 0);
        const ny = snoise3((qx + 5.2) * scale, (qy + 1.3) * scale, 10);
        const a = i * 0.5;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const ox = (nx * ca + ny * sa) * amp;
        const oy = (-nx * sa + ny * ca) * amp;
        qx += ox;
        qy += oy;
        scale *= 2;
        amp *= 0.5;
      }

      const fx = mix(uvx, qx, foldBlend);
      const fy = mix(uvy, qy, foldBlend);
      gfSampleGLUV(src, w, h, clamp01(fx), clamp01(fy), rgbTmp);
      let cr = rgbTmp[0] / 255;
      let cg = rgbTmp[1] / 255;
      let cb = rgbTmp[2] / 255;
      const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;

      if (themeId === 1) {
        cr = cg = cb = lum;
      } else if (themeId === 2) {
        const oR = smoothstep(0.1, 0.9, 0.5 + 0.5 * Math.cos(TAU * (lum + 0.0)));
        const oG = smoothstep(0.1, 0.9, 0.5 + 0.5 * Math.cos(TAU * (lum + 0.33)));
        const oB = smoothstep(0.1, 0.9, 0.5 + 0.5 * Math.cos(TAU * (lum + 0.67)));
        const spec = Math.pow(1 - Math.abs(snoise3(qx * 10, qy * 10, 0)), 8) * 0.5;
        cr = mix(cr, oR * 1.5, 0.8) + 0.8 * spec;
        cg = mix(cg, oG * 1.5, 0.8) + 0.9 * spec;
        cb = mix(cb, oB * 1.5, 0.8) + 1.0 * spec;
      } else if (themeId === 3) {
        const fold = Math.abs(snoise3(qx * 5, qy * 5, 0));
        const vein = smoothstep(0.05, 0, fold);
        const hi = smoothstep(0.5, 1, lum) * 2;
        const bR = mix(0.05, 0.2, lum);
        const bG = mix(0.05, 0.2, lum);
        const bB = mix(0.08, 0.25, lum);
        cr = mix(bR, 1.0 + hi, vein);
        cg = mix(bG, 0.8 + 0.9 * hi, vein);
        cb = mix(bB, 0.3 + 0.7 * hi, vein);
      }

      const d = Math.hypot(uvx - 0.5, uvy - 0.5) / 0.70710678;
      const vig = 1 - 0.12 * smoothstep(0.55, 1, d);
      const idx = (y * w + x) << 2;
      data[idx] = clampByte(cr * vig * 255);
      data[idx + 1] = clampByte(cg * vig * 255);
      data[idx + 2] = clampByte(cb * vig * 255);
    }
  }
}

export const marbleEffect: EffectDescriptor<MarbleParams> = {
  id: 'marble',
  name: 'Liquid Marbling',
  category: 'texture',
  description: 'Iterated 3D Simplex domain-warped hydro-dipping marble folds with oil-spill and gold-vein themes.',
  defaultParams: { turbulence: 50, viscosity: 40, detail: 60, theme: 'source' },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'turbulence', label: 'Fold Turbulence', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'viscosity', label: 'Swirl Scale', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'detail', label: 'Warp Octaves', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    {
      id: 'theme',
      label: 'Marble Theme',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Folded Source' },
        { value: 'monochrome', label: 'Ink Wash Mono' },
        { value: 'oilspill', label: 'Oil Spill Iridescent' },
        { value: 'goldvein', label: 'Kintsugi Gold Vein' },
      ],
    },
  ],
  apply: applyMarble,
};

// ---------------------------------------------------------------------------
// 11. Optical Prism Facets (1citd renderPrism)
// ---------------------------------------------------------------------------
export interface PrismParams {
  facets: number;     // 0..100 %
  refraction: number; // 0..100 %
  dispersion: number; // 0..100 %
  frost: number;      // 0..100 %
  theme: 'clear' | 'iridescent' | 'jewel';
}

function applyPrism(data: Uint8ClampedArray, w: number, h: number, p: PrismParams): void {
  const src = new Uint8ClampedArray(data);
  const facets = clamp01((p.facets ?? 15) / 100);
  const refract = clamp01((p.refraction ?? 60) / 100);
  const dispAmt = clamp01((p.dispersion ?? 70) / 100);
  const frost = clamp01((p.frost ?? 30) / 100);
  const themeId = p.theme === 'iridescent' ? 1 : p.theme === 'jewel' ? 2 : 0;

  const scale = facets < 0.5 ? mix(2, 20, facets * 2) : mix(20, 35, (facets - 0.5) * 2);
  const aspect = w / h;
  const frostThresh = mix(0.01, 0.15, frost);
  const blurRad = 0.02 * frost;
  const oTmp: [number, number] = [0, 0];
  const rgbTmp: [number, number, number] = [0, 0, 0];

  const voronoi = (px: number, py: number): [number, number, number, number] => {
    const nx = Math.floor(px);
    const ny = Math.floor(py);
    const fx = px - nx;
    const fy = py - ny;
    let md = 8.0;
    let mrX = 0;
    let mrY = 0;
    let mgX = 0;
    let mgY = 0;

    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        gfHash22(nx + i, ny + j, oTmp);
        const rx = i + oTmp[0] - fx;
        const ry = j + oTmp[1] - fy;
        const d = rx * rx + ry * ry;
        if (d < md) {
          md = d;
          mrX = rx;
          mrY = ry;
          mgX = i;
          mgY = j;
        }
      }
    }

    md = 8.0;
    for (let j = -2; j <= 2; j++) {
      for (let i = -2; i <= 2; i++) {
        const gi = mgX + i;
        const gj = mgY + j;
        gfHash22(nx + gi, ny + gj, oTmp);
        const rx = gi + oTmp[0] - fx;
        const ry = gj + oTmp[1] - fy;
        const dx = mrX - rx;
        const dy = mrY - ry;
        if (dx * dx + dy * dy > 1e-5) {
          const nd = Math.hypot(rx - mrX, ry - mrY);
          const halfX = 0.5 * (mrX + rx);
          const halfY = 0.5 * (mrY + ry);
          md = Math.min(md, (halfX * (rx - mrX) + halfY * (ry - mrY)) / nd);
        }
      }
    }
    gfHash22(nx + mgX, ny + mgY, oTmp);
    return [md, mrX, mrY, oTmp[0]];
  };

  for (let y = 0; y < h; y++) {
    const uvY = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const uvX = (x + 0.5) / w;
      const [edgeDist, toCX, toCY, cellId] = voronoi(uvX * aspect * scale, uvY * scale);
      const ang = cellId * 6.2831;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      const sX = ca * -toCX + sa * -toCY;
      const sY = -sa * -toCX + ca * -toCY;
      const refX = sX * 0.1 * refract;
      const refY = sY * 0.1 * refract;
      const sLen = Math.max(Math.hypot(sX, sY), 1e-4);
      const dX = (sX / sLen) * dispAmt * 0.025;
      const dY = (sY / sLen) * dispAmt * 0.025;

      gfSampleGLUV(src, w, h, clamp01(uvX + refX + dX), clamp01(uvY + refY + dY), rgbTmp);
      let cr = rgbTmp[0] / 255;
      gfSampleGLUV(src, w, h, clamp01(uvX + refX), clamp01(uvY + refY), rgbTmp);
      let cg = rgbTmp[1] / 255;
      gfSampleGLUV(src, w, h, clamp01(uvX + refX - dX), clamp01(uvY + refY - dY), rgbTmp);
      let cb = rgbTmp[2] / 255;

      const edgeMask = 1 - smoothstep(0, frostThresh, edgeDist);
      if (edgeMask > 0) {
        let fr = 0;
        let fg = 0;
        let fb = 0;
        for (const [ox, oy] of [
          [blurRad, 0],
          [-blurRad, 0],
          [0, blurRad],
          [0, -blurRad],
        ]) {
          gfSampleGLUV(src, w, h, clamp01(uvX + ox), clamp01(uvY + oy), rgbTmp);
          fr += rgbTmp[0];
          fg += rgbTmp[1];
          fb += rgbTmp[2];
        }
        const inv1020 = 1 / 1020;
        cr = mix(cr, fr * inv1020 + 0.1, edgeMask);
        cg = mix(cg, fg * inv1020 + 0.1, edgeMask);
        cb = mix(cb, fb * inv1020 + 0.1, edgeMask);
      }

      const nLen = Math.hypot(refX, refY, 0.5) || 1;
      const lLen = Math.hypot(0.5, 0.5, 1);
      const ndl = Math.max(0, (refX * 0.5 + refY * 0.5 + 0.5) / (nLen * lLen));
      const spec = Math.pow(ndl, 32);

      if (themeId === 1) {
        const rb0 = 0.5 + 0.5 * Math.cos(6.2831 * (cellId + 0.0));
        const rb1 = 0.5 + 0.5 * Math.cos(6.2831 * (cellId + 0.33));
        const rb2 = 0.5 + 0.5 * Math.cos(6.2831 * (cellId + 0.67));
        cr = mix(cr, cr * rb0 * 2, 0.5) + spec * rb0;
        cg = mix(cg, cg * rb1 * 2, 0.5) + spec * rb1;
        cb = mix(cb, cb * rb2 * 2, 0.5) + spec * rb2;
      } else if (themeId === 2) {
        const j = cellId > 0.5 ? [0.9, 0.1, 0.3] : [0.1, 0.8, 0.4];
        cr = cr * j[0] * 1.5 + spec;
        cg = cg * j[1] * 1.5 + spec;
        cb = cb * j[2] * 1.5 + spec;
      } else {
        cr += spec * 0.8;
        cg += spec * 0.8;
        cb += spec * 0.8;
      }

      const crack = smoothstep(0, 0.02, edgeDist);
      const idx = (y * w + x) << 2;
      data[idx] = clampByte(cr * crack * 255);
      data[idx + 1] = clampByte(cg * crack * 255);
      data[idx + 2] = clampByte(cb * crack * 255);
    }
  }
}

export const prismEffect: EffectDescriptor<PrismParams> = {
  id: 'prism',
  name: 'Crystal Prism',
  category: 'texture',
  description: 'Faceted Voronoi optical glass with per-shard ray deflection, spectral split, and frosted cracks.',
  defaultParams: { facets: 15, refraction: 60, dispersion: 70, frost: 30, theme: 'clear' },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'facets', label: 'Facet Count', type: 'range', min: 0, max: 100, step: 1, defaultValue: 15, unit: '%' },
    { id: 'refraction', label: 'Prism Bend', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'dispersion', label: 'Chroma Split', type: 'range', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
    { id: 'frost', label: 'Seam Frost', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    {
      id: 'theme',
      label: 'Crystal Finish',
      type: 'select',
      defaultValue: 'clear',
      options: [
        { value: 'clear', label: 'Clear Lead Crystal' },
        { value: 'iridescent', label: 'Dichroic Rainbow' },
        { value: 'jewel', label: 'Ruby & Emerald' },
      ],
    },
  ],
  apply: applyPrism,
};

// ---------------------------------------------------------------------------
// 12. Retro Stitch / Vintage Woven Print (1citd renderRetroStitch)
// ---------------------------------------------------------------------------
export interface RetroStitchParams {
  weave: number;       // 0..100 %
  screenPitch: number; // 0..100 %
  register: number;    // 0..100 %
  ink: number;         // 0..100 %
  fade: number;        // 0..100 %
  grain: number;       // 0..100 %
  vignette: number;    // 0..100 %
}

function applyRetroStitch(data: Uint8ClampedArray, w: number, h: number, p: RetroStitchParams): void {
  const src = new Uint8ClampedArray(data);
  const maxDim = Math.max(w, h);
  const uWeave = clamp01((p.weave ?? 55) / 100);
  const uWeavePitch = Math.max(2, (maxDim / 1000) * 4);
  const uHalfPitch = Math.max(2, (3 + 8 * clamp01((p.screenPitch ?? 45) / 100)) * (maxDim / 1000));
  const uReg = (6 * clamp01((p.register ?? 35) / 100) * (maxDim / 1000)) / maxDim;
  const uInk = 0.55 + 1.15 * clamp01((p.ink ?? 60) / 100);
  const uFade = clamp01((p.fade ?? 45) / 100);
  const uGrain = clamp01((p.grain ?? 40) / 100);
  const uVig = clamp01((p.vignette ?? 45) / 100);

  const rotDeg = (vx: number, vy: number, deg: number): [number, number] => {
    const a = (deg * PI) / 180;
    const s = Math.sin(a);
    const c = Math.cos(a);
    return [c * vx + s * vy, -s * vx + c * vy];
  };
  const oC = rotDeg(uReg, 0, 25);
  const oM = rotDeg(uReg, 0, 145);
  const oY = rotDeg(uReg, 0, 265);
  const rgbTmp: [number, number, number] = [0, 0, 0];

  const fadeSample = (u: number, v: number): [number, number, number] => {
    gfSampleGLUV(src, w, h, clamp01(u), clamp01(v), rgbTmp);
    const c0 = rgbTmp[0] / 255;
    const c1 = rgbTmp[1] / 255;
    const c2 = rgbTmp[2] / 255;
    const l = 0.299 * c0 + 0.587 * c1 + 0.114 * c2;
    return [
      mix(c0, mix(l, c0, 0.45) * 1.06 + 0.03, uFade),
      mix(c1, mix(l, c1, 0.45) * 1.0 + 0.03, uFade),
      mix(c2, mix(l, c2, 0.45) * 0.9 + 0.03, uFade),
    ];
  };

  const plate = (px: number, py: number, ang: number, inkAmt: number): number => {
    const [rx, ry] = rotDeg(px, py, ang);
    const d = Math.hypot(fract(rx / uHalfPitch) - 0.5, fract(ry / uHalfPitch) - 0.5);
    const rad = Math.sqrt(clamp01(inkAmt)) * 0.66;
    const aa = 0.08 + 0.004;
    return 1 - smoothstep(rad - aa, rad + aa, d);
  };

  const asp = w / h;
  for (let y = 0; y < h; y++) {
    const uvy = 1 - (y + 0.5) / h;
    const py = uvy * h;
    for (let x = 0; x < w; x++) {
      const uvx = (x + 0.5) / w;
      const px = uvx * w;

      const sC = fadeSample(uvx + oC[0], uvy + oC[1]);
      const sM = fadeSample(uvx + oM[0], uvy + oM[1]);
      const sY = fadeSample(uvx - oC[0], uvy - oC[1]);
      const sK = fadeSample(uvx + oY[0], uvy + oY[1]);

      const ic = Math.pow(clamp01(1 - sC[0]), 1.15) * uInk;
      const im = Math.pow(clamp01(1 - sM[1]), 1.15) * uInk;
      const iy = Math.pow(clamp01(1 - sY[2]), 1.15) * uInk;
      const ik = Math.pow(clamp01((1 - Math.max(sK[0], sK[1], sK[2])) * 0.65), 1.15) * uInk;

      const covC = plate(px, py, 105, ic);
      const covM = plate(px, py, 75, im);
      const covY = plate(px, py, 90, iy);
      const covK = plate(px, py, 45, ik);

      const tR =
        mix(1, 0.12, covC) * mix(1, 0.92, covM) * mix(1, 0.98, covY) * mix(1, 0.1, covK);
      const tG =
        mix(1, 0.66, covC) * mix(1, 0.14, covM) * mix(1, 0.86, covY) * mix(1, 0.1, covK);
      const tB =
        mix(1, 0.86, covC) * mix(1, 0.55, covM) * mix(1, 0.1, covY) * mix(1, 0.11, covK);

      let colR = 0.94 * tR;
      let colG = 0.915 * tG;
      let colB = 0.855 * tB;

      const wpx = px / uWeavePitch;
      const wpy = py / uWeavePitch;
      const warp = Math.sin(fract(wpx) * PI);
      const weft = Math.sin(fract(wpy) * PI);
      const over = (((Math.floor(wpx) + Math.floor(wpy)) % 2) + 2) % 2;
      const top = over > 0.5 ? warp : weft;
      const bot = over > 0.5 ? weft : warp;
      const crown = top * 0.85 + bot * 0.15;
      const gap = smoothstep(0, 0.5, Math.min(warp, weft));
      const shade = mix(0.66, 1.12, crown) * mix(0.82, 1, gap);
      const wMul = mix(1, shade, uWeave);
      colR = mix(colR * wMul, colR * wMul * 1.02, uWeave * 0.5);
      colG = mix(colG * wMul, colG * wMul * 0.99, uWeave * 0.5);
      colB = mix(colB * wMul, colB * wMul * 0.95, uWeave * 0.5);

      const g = gfHash21XY(Math.floor(px / 1.3), Math.floor(py / 1.3)) - 0.5;
      colR += g * uGrain * 0.16;
      colG += g * uGrain * 0.16;
      colB += g * uGrain * 0.16;

      const dist = Math.hypot((uvx - 0.5) * asp, uvy - 0.5);
      const vig = 1 - uVig * smoothstep(0.35, 1.05, dist);

      const idx = (y * w + x) << 2;
      data[idx] = clampByte(colR * vig * 255);
      data[idx + 1] = clampByte(colG * vig * 255);
      data[idx + 2] = clampByte(colB * vig * 255);
    }
  }
}

export const retroStitchEffect: EffectDescriptor<RetroStitchParams> = {
  id: 'retro_stitch',
  name: 'Retro Stitch Print',
  category: 'texture',
  description: 'Vintage CMYK halftone plates over woven linen warp/weft stock with warm tone fade and registration offset.',
  defaultParams: {
    weave: 55,
    screenPitch: 45,
    register: 35,
    ink: 60,
    fade: 45,
    grain: 40,
    vignette: 45,
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'weave', label: 'Linen Weave', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'screenPitch', label: 'Screen Pitch', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'register', label: 'CMYK Offset', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'ink', label: 'Ink Density', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'fade', label: 'Vintage Fade', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'grain', label: 'Paper Dust', type: 'range', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    { id: 'vignette', label: 'Vignette', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
  ],
  apply: applyRetroStitch,
};

// ---------------------------------------------------------------------------
// 13. Topographic Contour Relief (1citd renderTopography)
// ---------------------------------------------------------------------------
export interface TopographyParams {
  elevation: number; // 0..100 %
  density: number;   // 0..100 %
  flow: number;      // 0..100 %
  smooth: number;    // 0..100 %
  theme: 'gold' | 'cyberpunk' | 'topsecret' | 'monochrome' | 'relief' | 'custom';
  lineColor: string;
}

function applyTopography(data: Uint8ClampedArray, w: number, h: number, p: TopographyParams): void {
  const src = new Uint8ClampedArray(data);
  const elevAmt = clamp01((p.elevation ?? 60) / 100);
  const densityAmt = clamp01((p.density ?? 45) / 100);
  const flowAmt = clamp01((p.flow ?? 30) / 100);
  const smoothAmt = clamp01((p.smooth ?? 20) / 100);
  const theme = p.theme ?? 'gold';
  const [custR, custG, custB] = parseHexRgb(p.lineColor ?? '#ffb922', [255, 185, 34]).map((v) => v / 255);

  const linesScale = mix(8, 160, densityAmt);
  const amp = 2.4 / linesScale;
  const powExp = mix(1, 3, 1 - elevAmt);
  const smoothRad = mix(0, 0.02, smoothAmt);
  const zBias = mix(0.01, 0.2, 1 - elevAmt);
  const rgbTmp: [number, number, number] = [0, 0, 0];

  const getSmoothLum = (uvx: number, uvy: number): number => {
    let sum = 0;
    let wsum = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const wgt = 1 / (1 + dx * dx + dy * dy);
        gfSampleGLUV(src, w, h, clamp01(uvx + dx * smoothRad), clamp01(uvy + dy * smoothRad), rgbTmp);
        sum += luma01(rgbTmp[0], rgbTmp[1], rgbTmp[2]) * wgt;
        wsum += wgt;
      }
    }
    return sum / wsum;
  };

  const evalElev = (uvx: number, uvy: number): number => {
    let l = getSmoothLum(uvx, uvy);
    if (flowAmt > 0) {
      const n1 = snoise3(uvx * 3, uvy * 3, 0);
      const n2 = snoise3(uvx * 6, uvy * 6, 0);
      const n3 = snoise3(uvx * 15, uvy * 15, 0);
      l += (n1 + 0.5 * n2 + 0.25 * n3) * amp * flowAmt;
    }
    return Math.pow(clamp01(l), powExp);
  };

  const lDirLen = Math.hypot(0.5, 0.5, 1);
  const ldx = 0.5 / lDirLen;
  const ldy = 0.5 / lDirLen;
  const ldz = 1.0 / lDirLen;
  const hLen = Math.hypot(ldx, ldy, ldz + 1);
  const hx = ldx / hLen;
  const hy = ldy / hLen;
  const hz = (ldz + 1) / hLen;

  const px = 2 / w;
  const py = 2 / h;

  for (let y = 0; y < h; y++) {
    const uvy = 1 - (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const uvx = (x + 0.5) / w;
      const e = evalElev(uvx, uvy);
      const eX = evalElev(uvx + px, uvy);
      const eY = evalElev(uvx, uvy + py);

      const nLen = Math.hypot(e - eX, e - eY, zBias) || 1;
      const nX = (e - eX) / nLen;
      const nY = (e - eY) / nLen;
      const nZ = zBias / nLen;
      const diff = Math.max(0, nX * ldx + nY * ldy + nZ * ldz);
      const spec = Math.pow(Math.max(0, nX * hx + nY * hy + nZ * hz), 64);

      const f = e * linesScale;
      const fw = linesScale * Math.hypot(eX - e, eY - e);
      const edgeDist = Math.min(fract(f), 1 - fract(f));
      const core = theme === 'relief' ? 0.07 : 0.045;
      const aa = Math.min(fw * 1.2, 0.1);
      let line = (1 - smoothstep(core, core + aa, edgeDist)) * (1 - smoothstep(0.4, 0.9, fw));
      line *= smoothstep(0, 0.003, fw);
      line = clamp01(line);

      let bg: [number, number, number];
      let lc: [number, number, number];
      let sc: [number, number, number];
      if (theme === 'cyberpunk') {
        bg = [0.05, 0.0, 0.1];
        lc = [mix(1, 0, e), mix(0, 1, e), mix(0.5, 1, e)];
        sc = [1, 0.5, 1];
      } else if (theme === 'topsecret') {
        bg = [0.0, 0.05, 0.0];
        lc = [0.1, 1.0, 0.2];
        sc = [0.5, 1, 0.5];
      } else if (theme === 'monochrome') {
        bg = [0.02, 0.02, 0.02];
        lc = [0.95, 0.95, 0.95];
        sc = [1, 1, 1];
      } else if (theme === 'relief') {
        const g = mix(0.15, 0.85, e);
        bg = [g, g, g];
        lc = [-0.8, -0.8, -0.8];
        sc = [0.4, 0.4, 0.4];
      } else if (theme === 'custom') {
        bg = [custR * 0.05, custG * 0.05, custB * 0.05];
        lc = [custR, custG, custB];
        sc = [mix(custR, 1, 0.5), mix(custG, 1, 0.5), mix(custB, 1, 0.5)];
      } else {
        bg = [0.05, 0.04, 0.03];
        lc = [1.0, 0.8, 0.3];
        sc = [1.0, 0.9, 0.5];
      }

      if (theme !== 'relief') {
        const ao = mix(0.3, 1, e);
        bg[0] *= ao;
        bg[1] *= ao;
        bg[2] *= ao;
      }

      const lMul = theme === 'relief' ? line : line * mix(0.5, 1.5, diff);
      const sMul = theme === 'relief' ? spec * elevAmt : spec * elevAmt * 2;
      const dist = Math.hypot(uvx - 0.5, uvy - 0.5);
      const vig = smoothstep(0.8, 0.2, dist);

      const idx = (y * w + x) << 2;
      data[idx] = clampByte((bg[0] + lc[0] * lMul + sc[0] * sMul) * vig * 255);
      data[idx + 1] = clampByte((bg[1] + lc[1] * lMul + sc[1] * sMul) * vig * 255);
      data[idx + 2] = clampByte((bg[2] + lc[2] * lMul + sc[2] * sMul) * vig * 255);
    }
  }
}

export const topographyEffect: EffectDescriptor<TopographyParams> = {
  id: 'topography',
  name: 'Topography Relief',
  category: 'texture',
  description: '3D lit elevation contour map with analytical gradient anti-aliasing and geological themes.',
  defaultParams: {
    elevation: 60,
    density: 45,
    flow: 30,
    smooth: 20,
    theme: 'gold',
    lineColor: '#ffb922',
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'elevation', label: 'Relief Steepness', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'density', label: 'Contour Density', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'flow', label: 'Organic Drift', type: 'range', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { id: 'smooth', label: 'Terrain Smooth', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    {
      id: 'theme',
      label: 'Map Palette',
      type: 'select',
      defaultValue: 'gold',
      options: [
        { value: 'gold', label: 'Gold Elevation' },
        { value: 'cyberpunk', label: 'Cyberpunk Neon' },
        { value: 'topsecret', label: 'Top Secret Radar' },
        { value: 'monochrome', label: 'Mono Litho' },
        { value: 'relief', label: 'Etched Clay Relief' },
        { value: 'custom', label: 'Custom Color' },
      ],
    },
    { id: 'lineColor', label: 'Custom Color', type: 'color', defaultValue: '#ffb922' },
  ],
  apply: applyTopography,
};

// ---------------------------------------------------------------------------
// 14. Caustic Water Waves (1citd renderWaves)
// ---------------------------------------------------------------------------
export interface WavesParams {
  scale: number; // 4..32
  sheen: number; // 0..100 %
  grain: number; // 0..100 %
  weave: number; // 0..100 %
  chop: number;  // 0..100 %
  angle: number; // -180..180 deg
}

function applyWaves(data: Uint8ClampedArray, w: number, h: number, p: WavesParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const minDim = Math.min(w, h);
  const H = Math.max(16, (minDim * (p.scale ?? 11)) / 132);
  const sheen = clamp01((p.sheen ?? 65) / 100);
  const grain = clamp01((p.grain ?? 45) / 100);
  const weave = clamp01((p.weave ?? 0) / 100);
  const chop = clamp01((p.chop ?? 50) / 100) * 0.44;
  const ang = ((p.angle ?? 30) * PI) / 180;
  const crossAng = ang + (64 * PI) / 180;

  // Heightfield wave synthesis + central difference normals
  const dirOffsets = [0, 0.16, -0.22, 0.1];
  const waveLens = [1.55, 1, 0.62, 0.38];
  const waveAmps = [0.4, 0.116, 0.035, 0.011];
  const patches = [0.17, 0.53, 0.81, 0.37];
  const ef = 1 / H;
  const nOct = weave > 0 ? 5 : 4;
  const normK = 1 / (1 + 0.55 * weave);

  const fCos = new Float64Array(5);
  const fSin = new Float64Array(5);
  const gAmp = new Float64Array(5);
  for (let k = 0; k < 4; k++) {
    const t = ang + dirOffsets[k];
    const a = ef / waveLens[k];
    fCos[k] = Math.cos(t) * a;
    fSin[k] = Math.sin(t) * a;
    gAmp[k] = 1.25 * waveAmps[k];
  }
  if (weave > 0) {
    fCos[4] = Math.cos(crossAng) * ef;
    fSin[4] = Math.sin(crossAng) * ef;
    gAmp[4] = 0.3 * weave * 1.25;
  }

  const heights = new Float32Array(n);
  const cq = Math.cos(ang);
  const sq = Math.sin(ang);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = x * cq * ef + y * sq * ef;
      const sy = y * cq * ef - x * sq * ef;
      const c = gfHash21XY(Math.floor(0.045 * sy + 0.31), Math.floor(0.018 * sx + 0.11)) * 0.6 + 0.2;
      const u = 1 + 0.3 * gfHash21XY(Math.floor(0.05 * sy + 0.73), Math.floor(0.02 * sx + 0.57));
      let hSum = 0;
      for (let k = 0; k < nOct; k++) {
        let amp = gAmp[k];
        if (k < 4 && patches[k] !== 0) {
          const pn = clamp01((gfHash21XY(Math.floor(0.03 * sx + patches[k]), Math.floor(0.05 * sy)) + 0.22) * 1.1);
          amp *= 0.4 + 0.6 * smoothstep(0, 1, pn);
        }
        const ph = x * fCos[k] + y * fSin[k] + c * 0.12;
        const r = Math.sin(TAU * ph);
        hSum += amp * (r + chop * r * r);
      }
      heights[y * w + x] = 0.5 + hSum * u * normK;
    }
  }

  const refScale = Math.min(0.09 * H, 0.009 * minDim);
  const edgeFadeX = 1 / Math.max(4, refScale);
  const lLen = Math.hypot(-0.55, -0.45, 0.72);
  const lpx = -0.55 / lLen;
  const lpy = -0.45 / lLen;
  const lpz = 0.72 / lLen;
  const hLen = Math.hypot(lpx, lpy, lpz + 1);
  const hx = lpx / hLen;
  const hy = lpy / hLen;
  const hz = (lpz + 1) / hLen;

  const sp1 = 45 * sheen;
  const sp2 = 12 * sheen;
  const gMul = 18 * grain;

  const sampleChan = (fx: number, fy: number, ch: number): number => {
    const cx = Math.max(0, Math.min(w - 1.001, fx));
    const cy = Math.max(0, Math.min(h - 1.001, fy));
    const ix = cx | 0;
    const iy = cy | 0;
    const rx = cx - ix;
    const ry = cy - iy;
    const i00 = (iy * w + ix) * 4 + ch;
    const i10 = i00 + 4;
    const i01 = i00 + w * 4;
    const i11 = i01 + 4;
    return (
      src[i00] * (1 - rx) * (1 - ry) +
      src[i10] * rx * (1 - ry) +
      src[i01] * (1 - rx) * ry +
      src[i11] * rx * ry
    );
  };

  for (let y = 0; y < h; y++) {
    const yPrev = y > 0 ? y - 1 : y;
    const yNext = y < h - 1 ? y + 1 : y;
    const dyFade = Math.min(1, Math.min(y, h - 1 - y) * edgeFadeX);
    const fyW = smoothstep(0, 1, dyFade);
    for (let x = 0; x < w; x++) {
      const xPrev = x > 0 ? x - 1 : x;
      const xNext = x < w - 1 ? x + 1 : x;
      const gx = (heights[y * w + xNext] - heights[y * w + xPrev]) * H * 0.5;
      const gy = (heights[yNext * w + x] - heights[yPrev * w + x]) * H * 0.5;

      const fxW = smoothstep(0, 1, Math.min(1, Math.min(x, w - 1 - x) * edgeFadeX));
      const disp = refScale * fxW * fyW;
      const ox = gx * disp;
      const oy = gy * disp;

      const cr = sampleChan(x + 1.035 * ox, y + 1.035 * oy, 0);
      const cg = sampleChan(x + ox, y + oy, 1);
      const cb = sampleChan(x + 0.965 * ox, y + 0.965 * oy, 2);

      const nInv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const ndl = (lpz - gx * lpx - gy * lpy) * nInv;
      const shade = ndl > 0 ? 0.9 + 0.2 * ndl : 0.9;
      const ndh = (hz - gx * hx - gy * hy) * nInv;

      let spec = 0;
      if (ndh > 0.35) {
        const s2 = ndh * ndh;
        const s4 = s2 * s2;
        const s8 = s4 * s4;
        const lum = smoothstep(0, 1, Math.min(1, luma255(cr, cg, cb) / 140));
        spec = (s8 * s8 * sp1 + s4 * sp2) * (0.15 + 0.85 * lum);
      }

      const gr = (gfHash21XY(x * 0.5, y * 0.5) - 0.5) * gMul;
      const zr = cr * shade;
      const zg = cg * shade;
      const zb = cb * shade;

      const idx = (y * w + x) << 2;
      data[idx] = clampByte(zr + spec * (1 - zr / 255) + gr);
      data[idx + 1] = clampByte(zg + spec * (1 - zg / 255) + gr);
      data[idx + 2] = clampByte(zb + spec * (1 - zb / 255) + gr);
    }
  }
}

export const wavesEffect: EffectDescriptor<WavesParams> = {
  id: 'waves',
  name: 'Water Waves Refraction',
  category: 'texture',
  description: 'Multi-directional fluid surface ripples with Snell chromatic refraction and specular foam glints.',
  defaultParams: { scale: 11, sheen: 65, grain: 45, weave: 0, chop: 50, angle: 30 },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'scale', label: 'Swell Wavelength', type: 'range', min: 4, max: 32, step: 0.5, defaultValue: 11 },
    { id: 'sheen', label: 'Specular Sheen', type: 'range', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    { id: 'chop', label: 'Wave Chop', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'weave', label: 'Cross Swell', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'grain', label: 'Surface Grain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'angle', label: 'Swell Heading', type: 'range', min: -180, max: 180, step: 5, defaultValue: 30, unit: '°' },
  ],
  apply: applyWaves,
};

// ---------------------------------------------------------------------------
// 15. Forms SDF Stamp Halftone (1citd renderFormHalftone)
// ---------------------------------------------------------------------------
export type FormStampShape = 'soft' | 'dot' | 'heart' | 'triangle' | 'hourglass' | 'ring' | 'flower';

export interface FormsHalftoneParams {
  cellSize: number; // 6..44 px
  shape: FormStampShape;
  power: number;    // 0..100 %
  scale: number;    // 50..200 %
  radius: number;   // 0..100 %
  rays: number;     // 2..16
  jitter: number;   // 0..100 %
  seed: number;     // 1..50
  colorMode: 'source' | 'mono';
}

const FORM_COMPS: Record<FormStampShape, number> = {
  soft: 1.12,
  dot: 1.0,
  heart: 1.15,
  triangle: 1.3,
  hourglass: 1.2,
  ring: 1.12,
  flower: 1.28,
};

function formAlpha(qx: number, qy: number, aa: number, shape: FormStampShape, radius: number, rays: number): number {
  if (shape === 'soft') {
    const core = mix(0.05, 0.8, radius);
    return 1 - smoothstep(core, 1, Math.hypot(qx, qy));
  }
  let sd: number;
  if (shape === 'dot') {
    sd = Math.hypot(qx, qy) - 1;
  } else if (shape === 'heart') {
    const k = 1.05;
    const hpx = Math.abs(qx * k);
    const hpy = qy * k - 0.05;
    const lobes = Math.hypot(hpx - 0.5, hpy - 0.35) - 0.55;
    const wedge = Math.max(hpy - 0.35, (hpx - 1.05) * 0.78933 + (hpy - 0.35) * -0.61393);
    sd = Math.min(lobes, wedge) / k;
  } else if (shape === 'triangle') {
    const k = 1.7320508;
    let tx = Math.abs(qx * 0.9) - 1;
    let ty = qy * 0.9 + 1 / k;
    if (tx + k * ty > 0) {
      const nx = (tx - k * ty) * 0.5;
      const ny = (-k * tx - ty) * 0.5;
      tx = nx;
      ty = ny;
    }
    tx -= Math.min(0, Math.max(-2, tx));
    sd = -Math.hypot(tx, ty) * (ty >= 0 ? 1 : -1);
  } else if (shape === 'hourglass') {
    const hw = mix(0.12, 0.85, radius);
    const top = Math.abs(qy) - 1;
    const side = Math.abs(qx) - mix(hw, 1, Math.abs(qy));
    sd = Math.max(top, side);
  } else if (shape === 'ring') {
    const hr = mix(0.35, 0.72, radius);
    const mid = (1 + hr) * 0.5;
    const th = (1 - hr) * 0.5;
    sd = Math.abs(Math.hypot(qx, qy) - mid) - th;
  } else {
    // flower
    const r = Math.hypot(qx, qy);
    const th = Math.atan2(qy, qx);
    const pw = mix(3.2, 0.65, radius);
    const lobe = Math.pow(Math.abs(Math.cos(0.5 * rays * th)), pw);
    sd = r - Math.max(0.2, mix(0.16, 1, lobe));
  }
  return 1 - smoothstep(-aa, aa, sd);
}

function applyFormsHalftone(data: Uint8ClampedArray, w: number, h: number, p: FormsHalftoneParams): void {
  const src = new Uint8ClampedArray(data);
  const cellPx = Math.max(6, p.cellSize ?? 18);
  const shape = p.shape ?? 'flower';
  const comp = FORM_COMPS[shape] ?? 1;
  const uRange = clamp01((p.power ?? 60) / 100);
  const uScale = Math.max(0.05, Math.min(2, (p.scale ?? 100) / 100));
  const uRadius = clamp01((p.radius ?? 50) / 100);
  const uRays = Math.max(2, Math.min(16, Math.round(p.rays ?? 6)));
  const uJitter = clamp01((p.jitter ?? 25) / 100);
  const uSeed = Math.max(1, p.seed ?? 1);
  const isColor = (p.colorMode ?? 'source') === 'source';
  const gamma = mix(1, 2, uRange);

  const fHash = (x: number, y: number) => {
    let qx = fract(x * 123.34);
    let qy = fract(y * 456.21);
    const d = qx * (qx + 45.32) + qy * (qy + 45.32);
    qx += d;
    qy += d;
    return fract(qx * qy);
  };

  const sample01 = (sx: number, sy: number): [number, number, number] => {
    const ix = Math.max(0, Math.min(w - 1, sx | 0));
    const iy = Math.max(0, Math.min(h - 1, sy | 0));
    const i = (iy * w + ix) << 2;
    return [src[i] / 255, src[i + 1] / 255, src[i + 2] / 255];
  };

  const cellColor = (cx: number, cy: number): [number, number, number] => {
    const o = cellPx * 0.25;
    const c0 = sample01(cx, cy);
    const c1 = sample01(cx + o, cy + o);
    const c2 = sample01(cx - o, cy - o);
    const c3 = sample01(cx + o, cy - o);
    const c4 = sample01(cx - o, cy + o);
    return [
      c0[0] * 0.4 + (c1[0] + c2[0] + c3[0] + c4[0]) * 0.15,
      c0[1] * 0.4 + (c1[1] + c2[1] + c3[1] + c4[1]) * 0.15,
      c0[2] * 0.4 + (c1[2] + c2[2] + c3[2] + c4[2]) * 0.15,
    ];
  };

  for (let y = 0; y < h; y++) {
    const py = h - 1 - y + 0.5;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const bx = Math.floor(px / cellPx);
      const by = Math.floor(py / cellPx);
      let bestA = 0;
      let bestR = 0.028;
      let bestG = 0.028;
      let bestB = 0.032;

      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const cxCell = bx + di;
          const cyCell = by + dj;
          const ccX = (cxCell + 0.5) * cellPx;
          const ccY = (cyCell + 0.5) * cellPx;
          if (ccX < -cellPx || ccY < -cellPx || ccX > w + cellPx || ccY > h + cellPx) continue;
          const syImg = h - 1 - ccY;
          const c = cellColor(ccX, syImg);
          const lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
          const d = Math.min(1, mix(0.62, Math.pow(lum, gamma) * (100 / 85), uRange));
          if (d < 0.03) continue;

          const jr = fHash(cxCell * 1.37 + uSeed * 13.7, cyCell * 1.37 + uSeed * 7.31);
          const jK = mix(1, 0.3 + 1.5 * jr, uJitter);
          const sizeK = (0.24 + 0.76 * d) * jK;
          const rad = 0.5 * cellPx * uScale * comp * sizeK;
          if (rad < 0.35) continue;

          const hRot = fHash(cxCell + 0.7, cyCell + 0.7);
          const rot = (hRot - 0.5) * 1.4;
          const cs = Math.cos(rot);
          const sn = Math.sin(rot);
          const dx = px - ccX;
          const dy = py - ccY;
          const qx = (dx * cs - dy * sn) / rad;
          const qy = (dx * sn + dy * cs) / rad;
          const a = formAlpha(qx, qy, 1.4 / rad, shape, uRadius, uRays);
          if (a <= bestA) continue;
          bestA = a;
          if (isColor) {
            const lift = 0.35 + 0.65 * smoothstep(0, 0.85, lum);
            bestR = clamp01(mix(lum, c[0], 1.35)) * lift + 0.04;
            bestG = clamp01(mix(lum, c[1], 1.35)) * lift + 0.04;
            bestB = clamp01(mix(lum, c[2], 1.35)) * lift + 0.04;
          } else {
            const m = 0.3 + 0.7 * lum;
            bestR = 0.95 * m;
            bestG = 0.93 * m;
            bestB = 0.88 * m;
          }
        }
      }

      const idx = (y * w + x) << 2;
      data[idx] = clampByte(mix(0.028, bestR, bestA) * 255);
      data[idx + 1] = clampByte(mix(0.028, bestG, bestA) * 255);
      data[idx + 2] = clampByte(mix(0.032, bestB, bestA) * 255);
    }
  }
}

export const formsHalftoneEffect: EffectDescriptor<FormsHalftoneParams> = {
  id: 'forms_halftone',
  name: 'Botanical Forms Halftone',
  category: 'texture',
  description: 'Organic rotated SDF stamp halftone (petals, flowers, hearts, hourglasses, rings) with per-stamp jitter.',
  defaultParams: {
    cellSize: 18,
    shape: 'flower',
    power: 60,
    scale: 100,
    radius: 50,
    rays: 6,
    jitter: 25,
    seed: 1,
    colorMode: 'source',
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'cellSize', label: 'Stamp Pitch', type: 'range', min: 6, max: 44, step: 1, defaultValue: 18, unit: 'px' },
    {
      id: 'shape',
      label: 'Stamp Form',
      type: 'select',
      defaultValue: 'flower',
      options: [
        { value: 'flower', label: 'Flower Blossom' },
        { value: 'heart', label: 'Heart' },
        { value: 'hourglass', label: 'Hourglass Bowtie' },
        { value: 'ring', label: 'Ring' },
        { value: 'triangle', label: 'Triangle' },
        { value: 'dot', label: 'Crisp Disc' },
        { value: 'soft', label: 'Soft Gaussian Spot' },
      ],
    },
    { id: 'power', label: 'Tone Dynamic Range', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'scale', label: 'Stamp Scale', type: 'range', min: 50, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'radius', label: 'Petal / Waist Width', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'rays', label: 'Flower Petals', type: 'range', min: 2, max: 16, step: 1, defaultValue: 6 },
    { id: 'jitter', label: 'Size Jitter', type: 'range', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    { id: 'seed', label: 'Pattern Seed', type: 'range', min: 1, max: 50, step: 1, defaultValue: 1 },
    {
      id: 'colorMode',
      label: 'Ink Mode',
      type: 'select',
      defaultValue: 'source',
      options: [
        { value: 'source', label: 'Source Color' },
        { value: 'mono', label: 'Warm Chalk' },
      ],
    },
  ],
  apply: applyFormsHalftone,
};

// ---------------------------------------------------------------------------
// 16. Starburst Kaleidoscope (1citd renderStarburst)
// ---------------------------------------------------------------------------
export interface StarburstParams {
  wedges: number;   // 3..16
  zoom: number;     // 0..100 % (length 1..15)
  twist: number;    // 0..100 % (streaks -3.5..+3.5)
  spin: number;     // -180..180 deg
  chroma: number;   // 0..100 %
  vignette: number; // 0..100 %
  centerX: number;  // 0..100 %
  centerY: number;  // 0..100 %
}

function applyStarburst(data: Uint8ClampedArray, w: number, h: number, p: StarburstParams): void {
  const src = new Uint8ClampedArray(data);
  const N = Math.max(2, Math.round(3 + clamp01((p.wedges ?? 22) / 100) * 13));
  const seg = TAU / N;
  const halfSeg = seg * 0.5;
  const uLength = 1 + 14 * clamp01((p.zoom ?? 62) / 100);
  const uStreaks = -3.5 + 7 * clamp01((p.twist ?? 55) / 100);
  const uSpin = ((p.spin ?? 0) * PI) / 180;
  const uChroma = clamp01((p.chroma ?? 25) / 100) * 0.22;
  const uVig = clamp01((p.vignette ?? 42) / 100);
  const cx = clamp01((p.centerX ?? 50) / 100);
  const cy = clamp01((p.centerY ?? 50) / 100);
  const asp = w / h;
  const baseThk = mix(1.3, 0.4, uVig);
  const rgbTmp: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const uvy = 1 - (y + 0.5) / h;
    const dy = uvy - (1 - cy);
    for (let x = 0; x < w; x++) {
      const uvx = (x + 0.5) / w;
      const dx = (uvx - cx) * asp;
      const r = Math.hypot(dx, dy);
      let ang = Math.atan2(dy, dx) + uSpin + uStreaks * r;
      let aw = ((ang % seg) + seg) % seg;
      aw = Math.abs(aw - halfSeg);

      const zr = r * uLength;
      const bX = cx + (Math.cos(aw) * zr) / asp;
      const bY = 1 - cy + Math.sin(aw) * zr;

      let cr: number;
      let cg: number;
      let cb: number;
      if (uChroma > 0.0005) {
        const a1 = aw + uChroma;
        const a2 = aw - uChroma;
        gfSampleMirrorGLUV(src, w, h, cx + (Math.cos(a1) * zr) / asp, 1 - cy + Math.sin(a1) * zr, rgbTmp);
        cr = rgbTmp[0];
        gfSampleMirrorGLUV(src, w, h, bX, bY, rgbTmp);
        cg = rgbTmp[1];
        gfSampleMirrorGLUV(src, w, h, cx + (Math.cos(a2) * zr) / asp, 1 - cy + Math.sin(a2) * zr, rgbTmp);
        cb = rgbTmp[2];
      } else {
        gfSampleMirrorGLUV(src, w, h, bX, bY, rgbTmp);
        cr = rgbTmp[0];
        cg = rgbTmp[1];
        cb = rgbTmp[2];
      }

      const seamDist = aw / halfSeg;
      const thickness = mix(baseThk, 0.08, smoothstep(0, 1, r));
      const gap = smoothstep(thickness - 0.15, thickness + 0.05, seamDist);
      const mask = (1 - gap) * (1 - uVig * 0.6 * smoothstep(0.55, 1.3, r));

      const idx = (y * w + x) << 2;
      data[idx] = clampByte(cr * mask);
      data[idx + 1] = clampByte(cg * mask);
      data[idx + 2] = clampByte(cb * mask);
    }
  }
}

export const starburstKaleidoscopeEffect: EffectDescriptor<StarburstParams> = {
  id: 'starburst_kaleidoscope',
  name: 'Starburst Kaleidoscope',
  category: 'color',
  description: 'N-fold mirrored kaleidoscope lens with radial spiral twist, prismatic wedge dispersion, and petal gaps.',
  defaultParams: {
    wedges: 22,
    zoom: 62,
    twist: 55,
    spin: 0,
    chroma: 25,
    vignette: 42,
    centerX: 50,
    centerY: 50,
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'wedges', label: 'Mirror Wedges', type: 'range', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' },
    { id: 'zoom', label: 'Radial Magnify', type: 'range', min: 0, max: 100, step: 1, defaultValue: 62, unit: '%' },
    { id: 'twist', label: 'Spiral Twist', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'spin', label: 'Mandala Spin', type: 'range', min: -180, max: 180, step: 5, defaultValue: 0, unit: '°' },
    { id: 'chroma', label: 'Seam Dispersion', type: 'range', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    { id: 'vignette', label: 'Petal Carving', type: 'range', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
    { id: 'centerX', label: 'Center X', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    { id: 'centerY', label: 'Center Y', type: 'range', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
  ],
  apply: applyStarburst,
};

// ---------------------------------------------------------------------------
// 17. Forensics X-Ray & Spectral Windows (14oy7 renderForensics)
// ---------------------------------------------------------------------------
export interface ForensicsScanParams {
  xrayContrast: number; // 0..100 %
  edge: number;         // 0..100 %
  noise: number;        // 0..100 %
  regions: number;      // 0..6
  winSize: number;      // 0..100 %
  softness: number;     // 0..100 %
  chroma: number;       // 0..100 %
  overlay: number;      // 0..100 %
  asciiPitch: number;   // 0..100 % (0 = smooth, >0 = 5x5 glyph matrix)
  intensity: number;    // 0..100 %
  seed: number;         // 1..50
}

const FORENSICS_GLYPHS = [
  0x000000, 0x000080, 0x020080, 0x003800, 0x0701c0,
  0x427c84, 0x4abaa4, 0xafabea, 0xefefee,
];

function applyForensicsScan(data: Uint8ClampedArray, w: number, h: number, p: ForensicsScanParams): void {
  const src = new Uint8ClampedArray(data);
  const uXC = clamp01((p.xrayContrast ?? 60) / 100);
  const uEdge = clamp01((p.edge ?? 45) / 100);
  const uNoise = clamp01((p.noise ?? 20) / 100);
  const nReg = Math.max(0, Math.min(6, Math.round(p.regions ?? 2)));
  const uSize = clamp01((p.winSize ?? 45) / 100);
  const uSoft = clamp01((p.softness ?? 12) / 100);
  const uChroma = clamp01((p.chroma ?? 35) / 100);
  const uOverlay = clamp01((p.overlay ?? 55) / 100);
  const uAscii = clamp01((p.asciiPitch ?? 0) / 100);
  const uIntensity = clamp01((p.intensity ?? 100) / 100);
  const uSeed = Math.max(1, Math.round(p.seed ?? 1));

  const hash11 = (v: number) => fract(Math.sin(v * 127.1) * 43758.5453123);
  const lo = mix(0.02, 0.3, uXC);
  const hi = 1 - 0.22 * uXC;
  const rgbTmp: [number, number, number] = [0, 0, 0];

  const sampleSrc01 = (u: number, v: number): [number, number, number] => {
    gfSampleGLUV(src, w, h, clamp01(u), clamp01(v), rgbTmp);
    return [rgbTmp[0] / 255, rgbTmp[1] / 255, rgbTmp[2] / 255];
  };
  const xray = (u: number, v: number): number => {
    const [r, g, b] = sampleSrc01(u, v);
    const l = smoothstep(lo, hi, 0.299 * r + 0.587 * g + 0.114 * b);
    return 0.035 + 0.93 * l;
  };

  const margin = 0.05;
  const nGrid = Math.max(nReg, 1);
  const cols = Math.ceil(Math.sqrt(nGrid));
  const rows = Math.ceil(nGrid / cols);
  const slotW = (1 - 2 * margin) / cols;
  const slotH = (1 - 2 * margin) / rows;
  const lw = 1.2;
  const minRes = Math.min(w, h);
  const softPx = Math.max(1.5, uSoft * minRes * 0.05);
  const asciiOn = uAscii > 0.001;
  const cellPx = mix(7, 20, uAscii);
  const ox = 1.25 / w;
  const oy = 1.25 / h;
  const obx = 3 / w;
  const oby = 3 / h;

  const wins = Array.from({ length: nReg }, (_, i) => {
    const h1 = hash11(i * 7.31 + uSeed * 13.73);
    const h2 = hash11(i * 3.77 + uSeed * 7.19 + 11);
    const h3 = hash11(i * 9.13 + uSeed * 5.41 + 29);
    const h4 = hash11(i * 5.57 + uSeed * 3.91 + 47);
    const row = Math.floor(i / cols);
    const col = i - row * cols;
    const scx = margin + (col + 0.5) * slotW;
    const scy = margin + (row + 0.5) * slotH;
    const fill = 0.34 + uSize * 0.54;
    const halfW = Math.min(0.5 * slotW * 0.92, 0.5 * slotW * fill * (0.82 + h2 * 0.3));
    const halfH = Math.min(0.5 * slotH * 0.92, 0.5 * slotH * fill * (0.82 + h3 * 0.3));
    const roomW = Math.max(0, 0.5 * slotW * 0.92 - halfW);
    const roomH = Math.max(0, 0.5 * slotH * 0.92 - halfH);
    const cx = Math.max(scx - roomW, Math.min(scx + roomW, scx + (h1 - 0.5) * 2 * roomW));
    const cy = Math.max(scy - roomH, Math.min(scy + roomH, scy + (h4 - 0.5) * 2 * roomH));
    const tint = Math.floor(hash11(i * 4.99 + uSeed * 17 + 5) * 3);
    return { cx, cy, halfW, halfH, tint };
  });

  for (let y = 0; y < h; y++) {
    const pxlY = h - 1 - y + 0.5;
    const uvY = pxlY / h;
    for (let x = 0; x < w; x++) {
      const pxlX = x + 0.5;
      const uvX = pxlX / w;
      const suvX = asciiOn ? ((Math.floor(pxlX / cellPx) + 0.5) * cellPx) / w : uvX;
      const suvY = asciiOn ? ((Math.floor(pxlY / cellPx) + 0.5) * cellPx) / h : uvY;

      let g = xray(suvX, suvY);
      const tl = xray(suvX - ox, suvY - oy);
      const tc = xray(suvX, suvY - oy);
      const tr = xray(suvX + ox, suvY - oy);
      const ml = xray(suvX - ox, suvY);
      const mr = xray(suvX + ox, suvY);
      const bl = xray(suvX - ox, suvY + oy);
      const bc = xray(suvX, suvY + oy);
      const br = xray(suvX + ox, suvY + oy);
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      g += Math.hypot(gx, gy) * uEdge * 0.9;
      const halo =
        (xray(suvX + obx, suvY) + xray(suvX - obx, suvY) + xray(suvX, suvY + oby) + xray(suvX, suvY - oby)) * 0.25;
      g += smoothstep(0.55, 1, halo) * 0.28;

      let mBest = 0;
      let ctrBestX = 0.5;
      let ctrBestY = 0.5;
      let tintBest = 0;
      let marks = 0;

      for (const wn of wins) {
        const px = (uvX - wn.cx) * w;
        const py = (uvY - wn.cy) * h;
        const hfx = wn.halfW * w;
        const hfy = wn.halfH * h;
        const d = Math.max(Math.abs(px) - hfx, Math.abs(py) - hfy);
        const m = 1 - smoothstep(-softPx, softPx, d);
        if (m > mBest) {
          mBest = m;
          ctrBestX = wn.cx;
          ctrBestY = wn.cy;
          tintBest = wn.tint;
        }
        const aqx = Math.abs(px);
        const aqy = Math.abs(py);
        const arm = Math.min(hfx, hfy) * 0.34;
        if (
          (Math.abs(aqx - hfx) <= lw && aqy >= hfy - arm && aqy <= hfy + lw) ||
          (Math.abs(aqy - hfy) <= lw && aqx >= hfx - arm && aqx <= hfx + lw)
        ) {
          marks = 1;
        }
        const dcx = Math.abs(aqx - hfx - 7);
        const dcy = Math.abs(aqy - hfy - 7);
        if ((dcx <= lw && dcy <= 5) || (dcy <= lw && dcx <= 5)) {
          marks = Math.max(marks, 0.8);
        }
      }

      let colR = g;
      let colG = g;
      let colB = g;
      if (mBest > 0.001) {
        const dx = uvX - ctrBestX;
        const dy = uvY - ctrBestY;
        const dl = Math.hypot(dx, dy);
        const dirX = dl > 1e-4 ? dx / dl : 1;
        const dirY = dl > 1e-4 ? dy / dl : 0;
        const coX = (dirX * uChroma * 5) / w;
        const coY = (dirY * uChroma * 5) / h;
        let wr = sampleSrc01(suvX + coX, suvY + coY)[0];
        let wg = sampleSrc01(suvX, suvY)[1];
        let wb = sampleSrc01(suvX - coX, suvY - coY)[2];
        if (tintBest === 2) {
          wr = Math.pow(wr, 3) * 0.45;
          wg = Math.pow(wg, 1.35) * 0.8;
          wb = Math.pow(wb, 0.5);
        } else if (tintBest === 1) {
          wr = Math.pow(wr, 0.5);
          wg = Math.pow(wg, 1.6) * 0.62;
          wb = Math.pow(wb, 3.2) * 0.4;
        }
        colR = mix(g, wr * 1.08, mBest);
        colG = mix(g, wg * 1.08, mBest);
        colB = mix(g, wb * 1.08, mBest);
      }

      if (asciiOn) {
        const lum = 0.299 * colR + 0.587 * colG + 0.114 * colB;
        const gx = Math.floor(fract(pxlX / cellPx) * 6);
        const gy = Math.floor(fract(pxlY / cellPx) * 7);
        let bit = 0;
        if (gx < 5 && gy > 0 && gy < 6) {
          const gi = Math.min(8, Math.max(0, (clamp01(lum) * 8.99) | 0));
          const b = (gy - 1) * 5 + (4 - gx);
          bit = (FORENSICS_GLYPHS[gi] >>> b) & 1;
        }
        colR = Math.min(colR * 1.25, 1) * bit;
        colG = Math.min(colG * 1.25, 1) * bit;
        colB = Math.min(colB * 1.25, 1) * bit;
      }

      colR = mix(colR, 0.93, marks * uOverlay);
      colG = mix(colG, 0.93, marks * uOverlay);
      colB = mix(colB, 0.93, marks * uOverlay);

      // Corner ticks at 20px inset
      const qx = Math.min(pxlX, w - pxlX) - 20;
      const qy = Math.min(pxlY, h - pxlY) - 20;
      if ((Math.abs(qx) <= lw && Math.abs(qy) <= 6) || (Math.abs(qy) <= lw && Math.abs(qx) <= 6)) {
        const tickA = uOverlay * 0.7;
        colR = mix(colR, 0.93, tickA);
        colG = mix(colG, 0.93, tickA);
        colB = mix(colB, 0.93, tickA);
      }

      const scan = 1 - uOverlay * 0.05 * (0.5 + 0.5 * Math.sin(pxlY * (PI / 2)));
      colR *= scan;
      colG *= scan;
      colB *= scan;

      if (uNoise > 0.001) {
        const nVal = gfHash21XY(pxlX, pxlY) - 0.5;
        const lm = 0.299 * colR + 0.587 * colG + 0.114 * colB;
        const sNoise = nVal * uNoise * mix(0.22, 0.07, clamp01(lm * 1.8));
        colR += sNoise;
        colG += sNoise;
        colB += sNoise;
      }

      const vig = 1 - 0.22 * smoothstep(0.12, 0.6, (uvX - 0.5) ** 2 + (uvY - 0.5) ** 2);
      const idx = (y * w + x) << 2;
      const sR = src[idx] / 255;
      const sG = src[idx + 1] / 255;
      const sB = src[idx + 2] / 255;
      data[idx] = clampByte(mix(sR, colR * vig, uIntensity) * 255);
      data[idx + 1] = clampByte(mix(sG, colG * vig, uIntensity) * 255);
      data[idx + 2] = clampByte(mix(sB, colB * vig, uIntensity) * 255);
    }
  }
}

export const forensicsScanEffect: EffectDescriptor<ForensicsScanParams> = {
  id: 'forensics_scan',
  name: 'Forensics X-Ray HUD',
  category: 'glitch',
  description: 'Translucent S-curve X-ray lab monitor with Sobel halos, thermal/ice inspection windows, and 5x5 glyph mode.',
  defaultParams: {
    xrayContrast: 60,
    edge: 45,
    noise: 20,
    regions: 2,
    winSize: 45,
    softness: 12,
    chroma: 35,
    overlay: 55,
    asciiPitch: 0,
    intensity: 100,
    seed: 1,
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'xrayContrast', label: 'X-Ray Contrast', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    { id: 'edge', label: 'Edge Halo', type: 'range', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'regions', label: 'Scan Windows', type: 'range', min: 0, max: 6, step: 1, defaultValue: 2 },
    { id: 'winSize', label: 'Window Size', type: 'range', min: 10, max: 100, step: 1, defaultValue: 45, unit: '%' },
    { id: 'softness', label: 'Window Feather', type: 'range', min: 0, max: 100, step: 1, defaultValue: 12, unit: '%' },
    { id: 'chroma', label: 'Chromatic Split', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'overlay', label: 'HUD Brackets', type: 'range', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    { id: 'asciiPitch', label: '5x5 Glyph Pitch', type: 'range', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
    { id: 'noise', label: 'Sensor Grain', type: 'range', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    { id: 'intensity', label: 'Mix Intensity', type: 'range', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    { id: 'seed', label: 'Scan Seed', type: 'range', min: 1, max: 50, step: 1, defaultValue: 1 },
  ],
  apply: applyForensicsScan,
};

// ---------------------------------------------------------------------------
// 18. Specimen Feature Callouts (14oy7 renderSpecimen)
// ---------------------------------------------------------------------------
export interface SpecimenBoxesParams {
  swatchCount: number; // 10..100 % (1..6 boxes)
  boxSize: number;     // 40..200 %
  weight: number;      // 10..100 %
  connectors: number;  // 0..100 %
  showCoords: boolean;
  boxColor: string;
  seed: number;        // 0..50
}

const TINY_3X5_FONT: Record<string, number[]> = {
  '0': [7, 5, 5, 5, 7],
  '1': [2, 6, 2, 2, 7],
  '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7],
  '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7],
  '6': [7, 4, 7, 5, 7],
  '7': [7, 1, 1, 1, 1],
  '8': [7, 5, 7, 5, 7],
  '9': [7, 5, 7, 1, 7],
  x: [0, 5, 2, 5, 0],
  y: [0, 5, 5, 3, 6],
  ':': [0, 2, 0, 2, 0],
  ' ': [0, 0, 0, 0, 0],
};

function drawCaption3x5(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  text: string,
  ox: number,
  oy: number,
  scale: number,
  r: number,
  g: number,
  b: number
): void {
  const s = Math.max(1, Math.round(scale));
  let curX = Math.round(ox);
  const topY = Math.round(oy);
  for (const ch of text) {
    const rows = TINY_3X5_FONT[ch];
    if (rows) {
      for (let ry = 0; ry < 5; ry++) {
        for (let rx = 0; rx < 3; rx++) {
          if ((rows[ry] & (4 >> rx)) === 0) continue;
          for (let dy = 0; dy < s; dy++) {
            for (let dx = 0; dx < s; dx++) {
              blendPixelRgb(data, w, h, curX + rx * s + dx, topY + ry * s + dy, r, g, b, 1);
            }
          }
        }
      }
    }
    curX += 4 * s;
  }
}

function applySpecimenBoxes(data: Uint8ClampedArray, w: number, h: number, p: SpecimenBoxesParams): void {
  const n = w * h;
  const src = new Uint8ClampedArray(data);
  const maxBoxes = Math.max(1, Math.min(6, Math.round(6 * clamp01((p.swatchCount ?? 50) / 100))));
  const sizeMul = Math.max(0.2, (p.boxSize ?? 100) / 100);
  const lw = Math.max(0.5, (p.weight ?? 30) / 100);
  const connAlpha = clamp01((p.connectors ?? 35) / 100);
  const showCoords = p.showCoords !== false;
  const [cr, cg, cb] = parseHexRgb(p.boxColor ?? '#b4dc64', [180, 220, 100]);
  const seed = (p.seed ?? 0) | 0;

  const lum = new Float32Array(n);
  let sumX = 0;
  let sumY = 0;
  let sumW = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const idx = i << 2;
      const l = luma255(src[idx], src[idx + 1], src[idx + 2]);
      lum[i] = l;
      sumX += x * l;
      sumY += y * l;
      sumW += l;
    }
  }
  const cX = sumW > 0 ? sumX / sumW : w * 0.5;
  const cY = sumW > 0 ? sumY / sumW : h * 0.5;

  const sobel = (ix: number, iy: number): number => {
    const g = (xx: number, yy: number) =>
      lum[Math.max(0, Math.min(h - 1, yy)) * w + Math.max(0, Math.min(w - 1, xx))];
    const gx =
      g(ix + 1, iy - 1) + 2 * g(ix + 1, iy) + g(ix + 1, iy + 1) -
      (g(ix - 1, iy - 1) + 2 * g(ix - 1, iy) + g(ix - 1, iy + 1));
    const gy =
      g(ix - 1, iy + 1) + 2 * g(ix, iy + 1) + g(ix + 1, iy + 1) -
      (g(ix - 1, iy - 1) + 2 * g(ix, iy - 1) + g(ix + 1, iy - 1));
    return Math.hypot(gx, gy);
  };

  interface Cand {
    cx: number;
    cy: number;
    edge: number;
    score: number;
    ix: number;
    iy: number;
  }
  const cands: Cand[] = [];
  for (let iy = 0; (iy + 0.5) * 26 < h; iy++) {
    const py = (iy + 0.5) * 26;
    for (let ix = 0; (ix + 0.5) * 26 < w; ix++) {
      const px = (ix + 0.5) * 26;
      const ix0 = px | 0;
      const iy0 = py | 0;
      const e = (sobel(ix0, iy0) + sobel(ix0 + 2, iy0) + sobel(ix0 - 2, iy0) + sobel(ix0, iy0 + 2) + sobel(ix0, iy0 - 2)) / 5;
      const distC = Math.hypot(px / w - 0.5, py / h - 0.5);
      const subj = clamp01(1 - distC * 1.4);
      cands.push({ cx: px, cy: py, edge: e, score: e * (0.2 + 1.6 * subj), ix, iy });
    }
  }

  let maxScore = 1e-4;
  let maxEdge = 1e-4;
  for (const c of cands) {
    if (c.score > maxScore) maxScore = c.score;
    if (c.edge > maxEdge) maxEdge = c.edge;
  }

  const seedHash = (a: number, b: number, c: number) => {
    const f = (v: number) => {
      v ^= v >>> 16;
      v = Math.imul(v, 0x7feb352d);
      v ^= v >>> 15;
      v = Math.imul(v, 0x846ca68b);
      return (v ^ (v >>> 16)) >>> 0;
    };
    return (f(f(f(a) ^ b) + c) + 0.5) / 0x100000000;
  };

  const filtered = cands.filter((c) => c.score >= 0.18 * maxScore);
  if (seed !== 0) {
    filtered.sort(
      (a, b) =>
        Math.log(seedHash(seed, b.ix, b.iy)) / Math.pow(b.score / maxScore, 0.25) -
        Math.log(seedHash(seed, a.ix, a.iy)) / Math.pow(a.score / maxScore, 0.25)
    );
  } else {
    filtered.sort((a, b) => b.score - a.score);
  }

  const baseHalf = 0.055 * Math.min(w, h);
  const minHalf = Math.max(7, 3 * lw);
  const margin = 4;
  const gapPx = 3;
  const chosen: { c: Cand; hw: number; hh: number; x0: number; y0: number; x1: number; y1: number }[] = [];

  for (const c of filtered) {
    if (chosen.length >= maxBoxes) break;
    const hw = Math.max(minHalf, baseHalf * (0.45 + (c.edge / maxEdge) * 0.75) * sizeMul);
    const hh = hw;
    const x0 = c.cx - hw;
    const y0 = c.cy - hh - (showCoords ? 10 : 0);
    const x1 = c.cx + hw;
    const y1 = c.cy + hh;
    if (x0 < margin || x1 > w - margin || y0 < margin || y1 > h - margin) continue;
    let overlap = false;
    for (const o of chosen) {
      if (x0 - gapPx < o.x1 && x1 + gapPx > o.x0 && y0 - gapPx < o.y1 && y1 + gapPx > o.y0) {
        overlap = true;
        break;
      }
    }
    if (!overlap) chosen.push({ c, hw, hh, x0, y0, x1, y1 });
  }

  const drawCurve = (x0: number, y0: number, x1: number, y1: number, k: number, alpha: number) => {
    const mx = (x0 + x1) * 0.5 - (y1 - y0) * k;
    const my = (y0 + y1) * 0.5 + (x1 - x0) * k;
    let px = x0;
    let py = y0;
    for (let s = 1; s <= 18; s++) {
      const t = s / 18;
      const u = 1 - t;
      const nx = u * u * x0 + 2 * u * t * mx + t * t * x1;
      const ny = u * u * y0 + 2 * u * t * my + t * t * y1;
      if ((s & 1) === 1) {
        drawCapsuleLine(data, w, h, px, py, nx, ny, lw, cr, cg, cb, alpha);
      }
      px = nx;
      py = ny;
    }
  };

  if (connAlpha > 0.01 && chosen.length >= 2) {
    const pairs = new Set<number>();
    for (let i = 0; i < chosen.length; i++) {
      const nearest = chosen
        .map((it, j) => ({ j, d: (chosen[i].c.cx - it.c.cx) ** 2 + (chosen[i].c.cy - it.c.cy) ** 2 }))
        .filter((it) => it.j !== i)
        .sort((a, b) => a.d - b.d);
      for (let k = 0; k < Math.min(2, nearest.length); k++) {
        const a = Math.min(i, nearest[k].j);
        const b = Math.max(i, nearest[k].j);
        const key = a * chosen.length + b;
        if (!pairs.has(key)) {
          pairs.add(key);
          drawCurve(chosen[a].c.cx, chosen[a].c.cy, chosen[b].c.cx, chosen[b].c.cy, 0.16, connAlpha);
        }
      }
    }
    for (const b of chosen) {
      drawCurve(cX, cY, b.c.cx, b.c.cy, 0.12, connAlpha * 0.4);
      drawCapsuleLine(data, w, h, b.c.cx - 4, b.c.cy, b.c.cx + 4, b.c.cy, lw, cr, cg, cb, connAlpha);
      drawCapsuleLine(data, w, h, b.c.cx, b.c.cy - 4, b.c.cx, b.c.cy + 4, lw, cr, cg, cb, connAlpha);
    }
  }

  for (const b of chosen) {
    const xL = b.c.cx - b.hw;
    const xR = b.c.cx + b.hw;
    const yT = b.c.cy - b.hh;
    const yB = b.c.cy + b.hh;
    drawCapsuleLine(data, w, h, xL, yT, xR, yT, lw, cr, cg, cb, 1);
    drawCapsuleLine(data, w, h, xR, yT, xR, yB, lw, cr, cg, cb, 1);
    drawCapsuleLine(data, w, h, xR, yB, xL, yB, lw, cr, cg, cb, 1);
    drawCapsuleLine(data, w, h, xL, yB, xL, yT, lw, cr, cg, cb, 1);
    if (showCoords) {
      const label = `x:${Math.round(b.c.cx)} y:${Math.round(b.c.cy)}`;
      drawCaption3x5(data, w, h, label, xL, Math.max(2, yT - 8), 1, cr, cg, cb);
    }
  }
}

export const specimenBoxesEffect: EffectDescriptor<SpecimenBoxesParams> = {
  id: 'specimen_boxes',
  name: 'Specimen Callouts',
  category: 'texture',
  description: 'Sobel feature-tracked specimen bounding frames connected by curved telemetry leader lines.',
  defaultParams: {
    swatchCount: 50,
    boxSize: 100,
    weight: 30,
    connectors: 35,
    showCoords: true,
    boxColor: '#b4dc64',
    seed: 0,
  },
  defaultOpacity: 1,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'swatchCount', label: 'Box Budget', type: 'range', min: 10, max: 100, step: 5, defaultValue: 50, unit: '%' },
    { id: 'boxSize', label: 'Frame Scale', type: 'range', min: 40, max: 200, step: 5, defaultValue: 100, unit: '%' },
    { id: 'weight', label: 'Line Weight', type: 'range', min: 10, max: 100, step: 5, defaultValue: 30, unit: '%' },
    { id: 'connectors', label: 'Leader Curves', type: 'range', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    { id: 'showCoords', label: 'Coordinate Tags', type: 'boolean', defaultValue: true },
    { id: 'boxColor', label: 'Overlay Ink', type: 'color', defaultValue: '#b4dc64' },
    { id: 'seed', label: 'Sample Seed', type: 'range', min: 0, max: 50, step: 1, defaultValue: 0 },
  ],
  apply: applySpecimenBoxes,
};
