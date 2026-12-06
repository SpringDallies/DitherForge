// Verbatim GlyphForge ASCII & Character Matrix Modes integrated into DitherForge's ASCII pipeline
import type { AsciiAlgorithmFn } from '../pipeline';
import type { AsciiBlendMode, GlyphAtlasData } from '../types';
import { blendAsciiChannel } from '../rasterizer';
import { getGlyphMask5x7, renderProceduralGlyph } from '../fallbackFont';
import { boolParam, clamp01, hashCell, numParam, parseHex, strParam } from './shared';

// Exact 5x5 hardware bitmap glyph masks from 14oy7epej0wf_.js mod 35722
const FORENSIC_CHARS = [' ', '.', ':', '-', '=', '+', '*', '#', '@'];
const BITMAP_GLYPHS: Record<string, number> = {
  ' ': 0,
  '.': 128,
  ':': 131200,
  '-': 14336,
  '=': 459200,
  '+': 4357252,
  '*': 4897444,
  '#': 0xafabea,
  '@': 0xefefee
};

// Exact STUDIO_PALETTES from 0bh3r09q91j2s.js / SPEC.md §5.3
const STUDIO_PALETTES: Record<string, [number, number, number][]> = {
  acidPop: [[245, 229, 0], [0, 179, 65], [255, 255, 255], [10, 107, 255], [255, 45, 160]],
  cmykShock: [[0, 232, 255], [255, 0, 225], [255, 242, 0], [17, 17, 17]],
  yvesDots: [[23, 56, 240], [247, 247, 255]],
  candyDots: [[255, 0, 200], [176, 28, 255], [255, 242, 0], [255, 75, 166], [14, 255, 163], [255, 255, 255]],
  toxicGreen: [[13, 255, 0], [30, 75, 255], [255, 20, 147], [255, 242, 0], [0, 0, 0]],
  purplePop: [[0, 0, 0], [216, 75, 255]],
  nightDots: [[21, 54, 255], [11, 140, 74], [255, 45, 160], [255, 255, 255]],
  lemonade: [[255, 61, 138], [255, 122, 0], [255, 210, 0], [13, 190, 98], [10, 132, 255]],
  neonSunset: [[255, 0, 85], [255, 107, 0], [255, 213, 0], [107, 0, 255], [0, 255, 209]],
  cottonCandy: [[255, 155, 224], [155, 232, 255], [201, 255, 75], [255, 255, 255], [255, 75, 75]],
  laserGrid: [[15, 15, 45], [0, 240, 255], [255, 0, 168], [123, 255, 0], [255, 255, 255]],
  vapor: [[61, 12, 255], [255, 106, 213], [0, 229, 255], [255, 249, 75]],
  heat: [[255, 34, 0], [255, 136, 0], [255, 238, 0], [255, 255, 255]],
  mono: [[255, 255, 255], [136, 136, 136], [0, 0, 0]],
  blueprint: [[10, 42, 107], [46, 124, 255], [185, 212, 255], [255, 255, 255]]
};

// Verbatim percentile luminance contrast stretch (1st..99th percentile, min span 20/255) from 0bh3r09q91j2s.js mod 74247
function computePercentileStretch(luma: Float32Array): [number, number] {
  const n = luma.length;
  if (n === 0) return [0, 1];
  const hist = new Uint32Array(256);
  let maxL = 0;
  for (let i = 0; i < n; i++) {
    const b = Math.min(255, Math.max(0, Math.round(luma[i] * 255)));
    hist[b]++;
    if (b > maxL) maxL = b;
  }
  const lowTarget = Math.max(0, Math.floor(n * 0.01));
  const highTarget = Math.min(n - 1, Math.floor(n * 0.99));
  let acc = 0;
  let q = 0;
  let z = 255;
  let foundLow = false;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!foundLow && acc >= lowTarget) {
      q = b;
      foundLow = true;
    }
    if (acc >= highTarget) {
      z = b;
      break;
    }
  }
  z = Math.max(z, q + Math.round(0.5 * (maxL - q)));
  if (z - q < 20) {
    const mid = (q + z) * 0.5;
    q = Math.max(0, mid - 10);
    z = Math.min(255, mid + 10);
  }
  return [q / 255, Math.max(0.05, (z - q) / 255)];
}

function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const k = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k)
  ];
}

function blendWritePixel(
  outRgba: Uint8ClampedArray,
  pIdx: number,
  fr: number,
  fg: number,
  fb: number,
  alpha01: number,
  blendMode: AsciiBlendMode
): void {
  if (alpha01 <= 0.004) return;
  const a = alpha01 >= 1 ? 1 : alpha01;
  const dr = outRgba[pIdx];
  const dg = outRgba[pIdx + 1];
  const db = outRgba[pIdx + 2];
  const da = outRgba[pIdx + 3] / 255;
  if (da >= 0.996) {
    const bR = blendMode === 'normal' ? fr : blendAsciiChannel(dr, fr, blendMode);
    const bG = blendMode === 'normal' ? fg : blendAsciiChannel(dg, fg, blendMode);
    const bB = blendMode === 'normal' ? fb : blendAsciiChannel(db, fb, blendMode);
    outRgba[pIdx] = Math.round(dr + (bR - dr) * a);
    outRgba[pIdx + 1] = Math.round(dg + (bG - dg) * a);
    outRgba[pIdx + 2] = Math.round(db + (bB - db) * a);
    outRgba[pIdx + 3] = 255;
    return;
  }
  const outA = a + da * (1 - a);
  if (outA <= 0.001) return;
  const bR = da <= 0.004 || blendMode === 'normal' ? fr : blendAsciiChannel(dr, fr, blendMode);
  const bG = da <= 0.004 || blendMode === 'normal' ? fg : blendAsciiChannel(dg, fg, blendMode);
  const bB = da <= 0.004 || blendMode === 'normal' ? fb : blendAsciiChannel(db, fb, blendMode);
  outRgba[pIdx] = Math.round((bR * a + dr * da * (1 - a)) / outA);
  outRgba[pIdx + 1] = Math.round((bG * a + dg * da * (1 - a)) / outA);
  outRgba[pIdx + 2] = Math.round((bB * a + db * da * (1 - a)) / outA);
  outRgba[pIdx + 3] = Math.min(255, Math.round(outA * 255));
}

/** Draw a centered 5x7 crisp bitmap glyph (or bilinear-sampled atlas/procedural glyph) into a rectangle */
function drawCenteredKeycapGlyph(
  outRgba: Uint8ClampedArray,
  width: number,
  height: number,
  ch: string,
  centerX: number,
  centerY: number,
  glyphW: number,
  glyphH: number,
  fr: number,
  fg: number,
  fb: number,
  alpha01: number,
  blendMode: AsciiBlendMode,
  atlas: GlyphAtlasData,
  atlasIdxMap: Map<string, number>
): void {
  if (!ch || ch === ' ' || alpha01 <= 0.01) return;
  const w = Math.max(3, Math.round(glyphW));
  const h = Math.max(4, Math.round(glyphH));
  const startX = Math.round(centerX - w * 0.5);
  const startY = Math.round(centerY - h * 0.5);
  const xStart = Math.max(0, startX);
  const xEnd = Math.min(width, startX + w);
  const yStart = Math.max(0, startY);
  const yEnd = Math.min(height, startY + h);
  if (xStart >= xEnd || yStart >= yEnd) return;

  const mask5x7 = getGlyphMask5x7(ch);
  if (mask5x7) {
    // Supersampled sharp 5x7 vector-pixel rasterization for any keycap size
    const stepX = w / 5;
    const stepY = h / 7;
    if (w <= 12 && h <= 15) {
      for (let py = yStart; py < yEnd; py++) {
        const my = Math.min(6, Math.max(0, Math.floor((py - startY) / stepY)));
        const bits = mask5x7[my];
        if (!bits) continue;
        const rowBase = py * width * 4;
        for (let px = xStart; px < xEnd; px++) {
          const mx = Math.min(4, Math.max(0, Math.floor((px - startX) / stepX)));
          if (((bits >> (4 - mx)) & 1) === 0) continue;
          blendWritePixel(outRgba, rowBase + px * 4, fr, fg, fb, alpha01, blendMode);
        }
      }
    } else {
      for (let py = yStart; py < yEnd; py++) {
        const ry0 = (py - startY) / stepY;
        const ry1 = (py + 1 - startY) / stepY;
        const my0 = Math.max(0, Math.floor(ry0));
        const my1 = Math.min(6, Math.floor(ry1 - 1e-4));
        const rowBase = py * width * 4;
        for (let px = xStart; px < xEnd; px++) {
          const rx0 = (px - startX) / stepX;
          const rx1 = (px + 1 - startX) / stepX;
          const mx0 = Math.max(0, Math.floor(rx0));
          const mx1 = Math.min(4, Math.floor(rx1 - 1e-4));
          let cov = 0;
          let tot = 0;
          for (let my = my0; my <= my1; my++) {
            const wy = Math.min(my + 1, ry1) - Math.max(my, ry0);
            const bits = mask5x7[my];
            for (let mx = mx0; mx <= mx1; mx++) {
              const wx = Math.min(mx + 1, rx1) - Math.max(mx, rx0);
              const area = wx * wy;
              tot += area;
              if (((bits >> (4 - mx)) & 1) !== 0) cov += area;
            }
          }
          if (tot > 0 && cov > 0) {
            blendWritePixel(outRgba, rowBase + px * 4, fr, fg, fb, (cov / tot) * alpha01, blendMode);
          }
        }
      }
    }
    return;
  }

  // Fallback: bilinear sample from GlyphAtlas or procedural bitmap
  const foundIdx = atlasIdxMap.get(ch);
  let srcBuf: Uint8Array;
  let srcOff: number;
  let sw: number;
  let sh: number;
  if (foundIdx !== undefined) {
    srcBuf = atlas.alphaBitmaps;
    sw = atlas.cellWidth;
    sh = atlas.cellHeight;
    srcOff = foundIdx * sw * sh;
  } else {
    sw = Math.max(5, w);
    sh = Math.max(7, h);
    srcBuf = new Uint8Array(sw * sh);
    renderProceduralGlyph(ch, sw, sh, srcBuf, 0);
    srcOff = 0;
  }

  for (let py = yStart; py < yEnd; py++) {
    const sy = ((py - startY + 0.5) / h) * sh - 0.5;
    const iy0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const iy1 = Math.min(sh - 1, iy0 + 1);
    const fy = Math.max(0, sy - iy0);
    const rowBase = py * width * 4;
    for (let px = xStart; px < xEnd; px++) {
      const sx = ((px - startX + 0.5) / w) * sw - 0.5;
      const ix0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const ix1 = Math.min(sw - 1, ix0 + 1);
      const fx = Math.max(0, sx - ix0);
      const c00 = srcBuf[srcOff + iy0 * sw + ix0];
      const c10 = srcBuf[srcOff + iy0 * sw + ix1];
      const c01 = srcBuf[srcOff + iy1 * sw + ix0];
      const c11 = srcBuf[srcOff + iy1 * sw + ix1];
      const top = c00 + (c10 - c00) * fx;
      const bot = c01 + (c11 - c01) * fx;
      const cov = (top + (bot - top) * fy) / 255;
      if (cov > 0.02) {
        blendWritePixel(outRgba, rowBase + px * 4, fr, fg, fb, cov * alpha01, blendMode);
      }
    }
  }
}

/** Crisp 5x7 technical label text with optional dark backing plate for Specimen coordinate tags */
function drawLabel5x7(
  outRgba: Uint8ClampedArray,
  width: number,
  height: number,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  fg: [number, number, number],
  fgAlpha: number,
  bgAlpha: number
): void {
  if (!text) return;
  const charW = 5 * scale;
  const charH = 7 * scale;
  const stepX = 6 * scale;
  const totalW = text.length * stepX - scale;
  const padX = Math.max(2, scale * 2);
  const padY = Math.max(1, scale);
  const bx0 = Math.max(0, Math.floor(startX - padX));
  const by0 = Math.max(0, Math.floor(startY - padY));
  const bx1 = Math.min(width, Math.ceil(startX + totalW + padX));
  const by1 = Math.min(height, Math.ceil(startY + charH + padY));

  if (bgAlpha > 0.01) {
    for (let py = by0; py < by1; py++) {
      const rowBase = py * width * 4;
      for (let px = bx0; px < bx1; px++) {
        blendWritePixel(outRgba, rowBase + px * 4, 10, 14, 18, bgAlpha, 'normal');
      }
    }
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') continue;
    const mask = getGlyphMask5x7(ch);
    if (!mask) continue;
    const cx0 = Math.round(startX + i * stepX);
    for (let r = 0; r < 7; r++) {
      const bits = mask[r];
      if (!bits) continue;
      for (let c = 0; c < 5; c++) {
        if (((bits >> (4 - c)) & 1) === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          const py = Math.round(startY + r * scale + sy);
          if (py < 0 || py >= height) continue;
          const rowBase = py * width * 4;
          for (let sx = 0; sx < scale; sx++) {
            const px = cx0 + c * scale + sx;
            if (px < 0 || px >= width) continue;
            blendWritePixel(outRgba, rowBase + px * 4, fg[0], fg[1], fg[2], fgAlpha, 'normal');
          }
        }
      }
    }
  }
}

/** 25. Forensic 5x5 Bitmap Matrix (`renderForensics` / `BITMAP_GLYPHS` from 14oy7epej0wf_.js mod 35722) */
export const asciiForensicBitmap: AsciiAlgorithmFn = (samples, grid, _atlas, settings) => {
  const { cols, rows, luma } = samples;
  const n = cols * rows;
  const xContrast = clamp01(numParam(settings.algoParams, 'xContrast', 0.6));
  const coverage = clamp01(numParam(settings.algoParams, 'coverage', 1.0));
  const showScan = boolParam(settings.algoParams, 'scanlines', true);
  const crossMarks = clamp01(numParam(settings.algoParams, 'overlay', 0.55));
  const [pLow, pSpan] = computePercentileStretch(luma);
  const direct = new Array<string>(n);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const hashDrop = (((Math.imul(0x466f45d, c) ^ Math.imul(0x127409f, r)) >>> 0) % 1000) > coverage * 1000;
      if (hashDrop) {
        direct[i] = ' ';
        grid.charIndices[i] = 0;
        continue;
      }
      let v = clamp01((luma[i] - pLow) / pSpan);
      // X-ray S-curve from Shader #05
      if (xContrast > 0) {
        const s = v * v * (3 - 2 * v);
        v = v + (s - v) * xContrast;
      }
      const chIdx = Math.min(FORENSIC_CHARS.length - 1, Math.max(0, Math.round(v * (FORENSIC_CHARS.length - 1))));
      direct[i] = FORENSIC_CHARS[chIdx];
      grid.charIndices[i] = chIdx;
    }
  }
  grid.directChars = direct;

  grid.customCellRasterizer = (outRgba, width, height, g, st) => {
    const strideX = g.cellWidth + g.cellSpacing;
    const strideY = g.cellHeight + g.cellSpacing;
    const blend = st.blendMode || 'normal';
    const pxW = g.cellWidth / 6;
    const pxH = g.cellHeight / 7;

    for (let r = 0; r < g.rows; r++) {
      const baseY = r * strideY;
      for (let c = 0; c < g.cols; c++) {
        const idx = r * g.cols + c;
        const ch = (g.directChars && g.directChars[idx]) || ' ';
        const mask = BITMAP_GLYPHS[ch] ?? 0;
        if (mask === 0) continue;
        const baseX = c * strideX + g.offsetX[idx];
        const by = baseY + g.offsetY[idx];
        const i4 = idx * 4;
        const fr = g.fgRgba[i4];
        const fg = g.fgRgba[i4 + 1];
        const fb = g.fgRgba[i4 + 2];
        const fa = g.fgRgba[i4 + 3] / 255;

        for (let row5 = 0; row5 < 5; row5++) {
          const shift = (4 - row5) * 5;
          const y0 = Math.round(by + (row5 + 1) * pxH);
          const y1 = Math.max(y0 + 1, Math.round(by + (row5 + 2) * pxH));
          for (let col5 = 0; col5 < 5; col5++) {
            if (((mask >> (shift + (4 - col5))) & 1) === 0) continue;
            const x0 = Math.round(baseX + col5 * pxW);
            const x1 = Math.max(x0 + 1, Math.round(baseX + (col5 + 1) * pxW));
            for (let py = Math.max(0, y0); py < Math.min(height, y1); py++) {
              const rowBase = py * width * 4;
              for (let px = Math.max(0, x0); px < Math.min(width, x1); px++) {
                blendWritePixel(outRgba, rowBase + px * 4, fr, fg, fb, fa, blend);
              }
            }
          }
        }
      }
    }

    // Lab monitor faint scanline & corner cross marks from Shader #05
    if (showScan && crossMarks > 0.01) {
      for (let y = 0; y < height; y++) {
        const s = 1 - crossMarks * 0.05 * (0.5 + 0.5 * Math.sin((y * Math.PI) / 4));
        const rowBase = y * width * 4;
        for (let x = 0; x < width; x++) {
          const p = rowBase + x * 4;
          outRgba[p] = Math.round(outRgba[p] * s);
          outRgba[p + 1] = Math.round(outRgba[p + 1] * s);
          outRgba[p + 2] = Math.round(outRgba[p + 2] * s);
        }
      }
      const corners = [
        [20, 20],
        [width - 21, 20],
        [20, height - 21],
        [width - 21, height - 21]
      ];
      for (const [cx, cy] of corners) {
        for (let d = -6; d <= 6; d++) {
          for (const [px, py] of [[cx + d, cy], [cx, cy + d]]) {
            if (px >= 0 && px < width && py >= 0 && py < height) {
              blendWritePixel(outRgba, (py * width + px) * 4, 237, 237, 237, crossMarks * 0.7, 'normal');
            }
          }
        }
      }
    }
  };
};

const KEYCAP_CHARSETS: Record<string, string[]> = {
  classic: Array.from(".'`:;!otS%X8#@"),
  blocks: Array.from('·░▒▓█'),
  binary: Array.from('01'),
  hex: Array.from('1723456980ABCDEF'),
  letters: Array.from('ilcrvsoaeuxzkhbdgpqmwMW')
};

/** 26. Keycap ASCII (`keycap` from 01jpk1hfnhssj.js — 3D beveled molded keycaps + glass caps + legends) */
export const asciiKeycap: AsciiAlgorithmFn = (samples, grid, atlas, settings) => {
  const { cols, rows, luma } = samples;
  const maxIdx = Math.max(0, atlas.chars.length - 1);
  const kcSize = Math.max(0.08, Math.min(1.0, numParam(settings.algoParams, 'keySize', 35) / 100));
  const kcAspect = Math.max(0.65, Math.min(1.8, numParam(settings.algoParams, 'keyAspect', 1.15)));
  const gapAmt = clamp01(numParam(settings.algoParams, 'gap', 0.24));
  const radiusAmt = clamp01(numParam(settings.algoParams, 'radius', 0.28));
  const bevelAmt = clamp01(numParam(settings.algoParams, 'bevel', 0.4));
  const cutoff = clamp01(numParam(settings.algoParams, 'cutoff', 0.16));
  const invertKeysAmt = 0.8 * Math.pow(clamp01(numParam(settings.algoParams, 'invertKeys', 0.2)), 1.3);
  const accentAmt = 0.35 * Math.pow(clamp01(numParam(settings.algoParams, 'accent', 0.18)), 1.2);
  const gridAmt = clamp01(numParam(settings.algoParams, 'grid', 0.22));
  const kcCharsetKey = strParam(settings.algoParams, 'kcChars', 'classic');
  const keyBaseHex = strParam(settings.algoParams, 'keyColor', '#4a9e96');
  const accentHex = strParam(settings.algoParams, 'accentColor', '#f2ce4a');
  const tintRgb = parseHex(keyBaseHex, [74, 158, 150]);
  const accentA = parseHex(accentHex, [242, 206, 74]);
  const accentB: [number, number, number] = [255, 122, 168];

  const [pLow, pSpan] = computePercentileStretch(luma);
  for (let i = 0; i < cols * rows; i++) {
    const v = clamp01((luma[i] - pLow) / pSpan);
    grid.charIndices[i] = v < cutoff ? 0 : Math.min(maxIdx, Math.max(0, Math.round(v * maxIdx)));
  }

  grid.customCellRasterizer = (outRgba, width, height, _g, st, srcRgba, at) => {
    const minDim = Math.min(width, height);
    const cellTargetH = Math.max(6, Math.round(minDim * (0.02 + 0.125 * Math.pow(kcSize, 1.45))));
    const gapFrac = Math.min(0.45, Math.max(0.04, gapAmt * 0.65));
    const kcCols = Math.max(1, Math.ceil(width / Math.max(4, cellTargetH * (1 - gapFrac) * kcAspect + cellTargetH * gapFrac)));
    const kcRows = Math.max(1, Math.ceil(height / cellTargetH));
    const pitchX = width / kcCols;
    const pitchY = height / kcRows;
    const gapY = Math.max(1, pitchY * gapFrac);
    const gapX = Math.max(1, Math.min(0.65 * pitchX, gapY));
    const keyW = Math.max(2, pitchX - gapX);
    const keyH = Math.max(2, pitchY - gapY);
    const halfW = keyW * 0.5;
    const halfH = keyH * 0.5;
    const radiusPx = Math.min(halfW, halfH) * radiusAmt;
    const borderPx = bevelAmt > 0 ? Math.max(0.75, 0.16 * Math.min(keyW, keyH) * bevelAmt) : 0;
    const fontH = Math.min(keyH * 0.66, keyW * 0.64);
    const fontW = Math.max(3, fontH * 0.72);
    const blend = st.blendMode || 'normal';
    const isSourceColor = st.colorMode === 'source';

    // Choose legend character set
    const charsetChars =
      st.charsetId !== 'classic' && at.chars.length > 2
        ? at.chars
        : (KEYCAP_CHARSETS[kcCharsetKey] || KEYCAP_CHARSETS.classic);
    const charLen = Math.max(1, charsetChars.length);

    // Keyboard base plate color (GlyphForge #080d0f when background is default black)
    const bgHex = (st.backgroundColor || '').trim().toLowerCase();
    const plateRgb: [number, number, number] =
      !bgHex || bgHex === '#000000' ? [8, 13, 15] : parseHex(st.backgroundColor, [8, 13, 15]);
    const isLightPlate = (0.299 * plateRgb[0] + 0.587 * plateRgb[1] + 0.114 * plateRgb[2]) / 255 > 0.5;
    const farRgb: [number, number, number] = isLightPlate ? [0, 0, 0] : [255, 255, 255];

    // Paint clean solid keyboard plate (only opaque silhouette pixels if preserveAlpha)
    const solidPlate = st.backgroundMode !== 'transparent';
    for (let py = 0; py < height; py++) {
      const rowBase = py * width * 4;
      for (let px = 0; px < width; px++) {
        const p = rowBase + px * 4;
        if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
        if (solidPlate) {
          outRgba[p] = plateRgb[0];
          outRgba[p + 1] = plateRgb[1];
          outRgba[p + 2] = plateRgb[2];
          outRgba[p + 3] = 255;
        }
      }
    }

    // Subtle mechanical keyboard matrix grid lines on the plate
    if (gridAmt > 0.01 && solidPlate) {
      const gridColor = lerpRgb(plateRgb, isLightPlate || isSourceColor ? farRgb : tintRgb, 0.03 + 0.55 * gridAmt);
      const lineThick = Math.max(1, Math.round(Math.min(pitchX, pitchY) * (0.02 + 0.06 * gridAmt)));
      for (let c = 0; c <= kcCols; c++) {
        const gx = Math.min(width - 1, Math.max(0, Math.round(c * pitchX)));
        for (let py = 0; py < height; py++) {
          for (let t = 0; t < lineThick; t++) {
            const x = Math.min(width - 1, gx + t);
            const p = (py * width + x) * 4;
            if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
            blendWritePixel(outRgba, p, gridColor[0], gridColor[1], gridColor[2], 0.85, 'normal');
          }
        }
      }
      for (let r = 0; r <= kcRows; r++) {
        const gy = Math.min(height - 1, Math.max(0, Math.round(r * pitchY)));
        for (let t = 0; t < lineThick; t++) {
          const y = Math.min(height - 1, gy + t);
          const rowBase = y * width * 4;
          for (let px = 0; px < width; px++) {
            const p = rowBase + px * 4;
            if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
            blendWritePixel(outRgba, p, gridColor[0], gridColor[1], gridColor[2], 0.85, 'normal');
          }
        }
      }
    }

    // Area-average source luminance and RGB per keycap cell from full-res srcRgba
    const totalCells = kcCols * kcRows;
    const cellLum = new Float32Array(totalCells);
    const cellRgb = new Uint8Array(totalCells * 3);
    const cellOpaque = new Uint8Array(totalCells);
    for (let r = 0; r < kcRows; r++) {
      const y0 = Math.floor(r * pitchY);
      const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil((r + 1) * pitchY)));
      for (let c = 0; c < kcCols; c++) {
        const x0 = Math.floor(c * pitchX);
        const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil((c + 1) * pitchX)));
        let sumR = 0, sumG = 0, sumB = 0, sumA = 0, cnt = 0;
        for (let py = y0; py < y1; py++) {
          const rowBase = py * width * 4;
          for (let px = x0; px < x1; px++) {
            const p = rowBase + px * 4;
            const pa = srcRgba[p + 3];
            if (pa > 0) {
              sumR += srcRgba[p];
              sumG += srcRgba[p + 1];
              sumB += srcRgba[p + 2];
              sumA += pa;
            }
            cnt++;
          }
        }
        const i = r * kcCols + c;
        const nOpaque = Math.max(1, cnt);
        const mr = sumR / nOpaque;
        const mg = sumG / nOpaque;
        const mb = sumB / nOpaque;
        cellRgb[i * 3] = Math.round(mr);
        cellRgb[i * 3 + 1] = Math.round(mg);
        cellRgb[i * 3 + 2] = Math.round(mb);
        cellOpaque[i] = sumA > 0 ? 1 : 0;
        cellLum[i] = (0.299 * mr + 0.587 * mg + 0.114 * mb) / 255;
      }
    }

    // 2%..98% contrast stretch from GlyphForge keycap helper z()
    const hist = new Uint32Array(256);
    for (let i = 0; i < totalCells; i++) {
      hist[Math.min(255, Math.max(0, Math.floor(cellLum[i] * 255)))]++;
    }
    const lowTarget = totalCells * 0.02;
    const highTarget = totalCells * 0.98;
    let acc = 0, qLow = 0, qHigh = 255;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= lowTarget) { qLow = b; break; }
    }
    acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= highTarget) { qHigh = b; break; }
    }
    if (qHigh - qLow < 8) {
      qLow = Math.max(0, qLow - 4);
      qHigh = Math.min(255, qHigh + 4);
    }
    const kLow = qLow / 255;
    const kSpan = Math.max(0.001, (qHigh - qLow) / 255);

    // Apply brightness/contrast/invert normalization per cell
    const contrastFactor = (259 * (st.contrast + 255)) / (255 * Math.max(1, 259 - st.contrast));
    const brightOffset = st.brightness / 100;
    const normLum = new Float32Array(totalCells);
    const invMin = Math.max(cutoff, 0.4);
    const invCandidates: number[] = [];
    for (let r = 0; r < kcRows; r++) {
      for (let c = 0; c < kcCols; c++) {
        const i = r * kcCols + c;
        if (!cellOpaque[i] && st.preserveAlpha) continue;
        let v = clamp01((cellLum[i] - kLow) / kSpan);
        if (st.contrast !== 0 || st.brightness !== 0) {
          v = clamp01(contrastFactor * (v - 0.5) + 0.5 + brightOffset);
        }
        if (st.invert) v = 1 - v;
        if (isLightPlate) v = 1 - v;
        normLum[i] = v + 1e-4 * hashCell(c, r, 11);
        if (normLum[i] >= invMin) {
          invCandidates.push(normLum[i] + (hashCell(c, r, 12) - 0.5) * 0.5);
        }
      }
    }

    let invThresh = Infinity;
    if (invertKeysAmt > 0 && invCandidates.length > 0) {
      const kCount = Math.round(invCandidates.length * invertKeysAmt);
      if (kCount > 0) {
        invCandidates.sort((a, b) => b - a);
        invThresh = invCandidates[Math.min(invCandidates.length - 1, kCount - 1)];
      }
    }

    const atlasIdxMap = new Map<string, number>();
    for (let i = 0; i < at.chars.length; i++) atlasIdxMap.set(at.chars[i], i);

    for (let r = 0; r < kcRows; r++) {
      const cellY = r * pitchY;
      for (let c = 0; c < kcCols; c++) {
        const i = r * kcCols + c;
        if (!cellOpaque[i] && st.preserveAlpha) continue;
        const s = normLum[i];
        if (s < cutoff) continue;

        const t = (s - cutoff) / Math.max(0.001, 1 - cutoff);
        const ciRaw = Math.round(t * (charLen - 1) + (hashCell(c, r, 1) - 0.5) * 1.6);
        const ch = charsetChars[Math.max(0, Math.min(charLen - 1, ciRaw))];

        let mode: 'inv' | 'bare' | 'tile';
        let level = 0;
        let accentPick = 0;
        const invScore = s + (hashCell(c, r, 12) - 0.5) * 0.5;
        if (s >= invMin && invScore >= invThresh) {
          mode = 'inv';
        } else if (t < 0.12) {
          if (hashCell(c, r, 8) > t / 0.12) continue;
          mode = 'bare';
        } else {
          mode = 'tile';
          level = Math.max(1, Math.min(6, 1 + Math.floor(((t - 0.12) / 0.88) * 6 + (hashCell(c, r, 10) - 0.5) * 3)));
          if (accentAmt > 0 && hashCell(c, r, 2) < accentAmt) {
            accentPick = hashCell(c, r, 9) < 0.62 ? 1 : 2;
          }
        }

        const cellTint: [number, number, number] = isSourceColor
          ? [cellRgb[i * 3], cellRgb[i * 3 + 1], cellRgb[i * 3 + 2]]
          : tintRgb;
        const legendBase = lerpRgb(cellTint, farRgb, isLightPlate ? 0.46 : 0.62);

        let fillRgb: [number, number, number] | null = null;
        let fillAlpha = 1;
        let borderRgb: [number, number, number] | null = null;
        let borderAlpha = 1;
        let glyphRgb: [number, number, number] = legendBase;
        let glyphAlpha = 1;

        if (mode === 'inv') {
          fillRgb = lerpRgb(cellTint, farRgb, 0.45);
          fillAlpha = 0.35;
          borderRgb = lerpRgb(cellTint, farRgb, 0.7);
          borderAlpha = 0.38;
          glyphRgb = lerpRgb(plateRgb, cellTint, 0.32);
          glyphAlpha = 0.55;
        } else if (mode === 'bare') {
          glyphRgb = lerpRgb(plateRgb, legendBase, 0.6);
          glyphAlpha = 0.85;
        } else {
          const u = level / 6;
          fillRgb = lerpRgb(plateRgb, cellTint, isLightPlate ? 0.1 + 0.42 * u : 0.28 + 0.66 * u);
          borderRgb = lerpRgb(fillRgb, farRgb, 0.06 + 0.5 * bevelAmt);
          glyphRgb = accentPick === 1 ? accentA : accentPick === 2 ? accentB : legendBase;
        }

        const centerX = c * pitchX + pitchX * 0.5;
        const centerY = cellY + pitchY * 0.5;

        if (fillRgb) {
          const x0 = Math.max(0, Math.floor(centerX - halfW - 1));
          const x1 = Math.min(width - 1, Math.ceil(centerX + halfW + 1));
          const y0 = Math.max(0, Math.floor(centerY - halfH - 1));
          const y1 = Math.min(height - 1, Math.ceil(centerY + halfH + 1));
          for (let py = y0; py <= y1; py++) {
            const ly = py + 0.5 - centerY;
            const qy = Math.max(0, Math.abs(ly) - (halfH - radiusPx));
            const rowBase = py * width * 4;
            for (let px = x0; px <= x1; px++) {
              const p = rowBase + px * 4;
              if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
              const lx = px + 0.5 - centerX;
              const qx = Math.max(0, Math.abs(lx) - (halfW - radiusPx));
              const sdf = Math.hypot(qx, qy) - radiusPx;
              if (sdf > 0.75) continue;
              const aa = Math.max(0, Math.min(1, 0.75 - sdf));
              // Directional top highlight / bottom shadow 3D keycap sculpting
              const slope = (-ly / Math.max(1, halfH)) * bevelAmt * 0.14;
              let cr = Math.min(255, Math.max(0, fillRgb[0] * (1 + slope)));
              let cg = Math.min(255, Math.max(0, fillRgb[1] * (1 + slope)));
              let cb = Math.min(255, Math.max(0, fillRgb[2] * (1 + slope)));
              blendWritePixel(outRgba, p, cr, cg, cb, aa * fillAlpha, 'normal');

              // Crisp inner rim border stroke
              if (borderPx > 0 && borderRgb && sdf > -borderPx) {
                const rimAA = Math.min(aa, clamp01(sdf + borderPx + 0.5));
                const rimMult = ly < 0 ? 1 + bevelAmt * 0.16 : 1 - bevelAmt * 0.3;
                blendWritePixel(
                  outRgba,
                  p,
                  Math.min(255, Math.max(0, borderRgb[0] * rimMult)),
                  Math.min(255, Math.max(0, borderRgb[1] * rimMult)),
                  Math.min(255, Math.max(0, borderRgb[2] * rimMult)),
                  rimAA * borderAlpha,
                  'normal'
                );
              }
            }
          }
        }

        // Paint centered crisp keycap legend glyph
        drawCenteredKeycapGlyph(
          outRgba,
          width,
          height,
          ch,
          centerX,
          centerY,
          fontW,
          fontH,
          glyphRgb[0],
          glyphRgb[1],
          glyphRgb[2],
          glyphAlpha * st.foregroundOpacity,
          blend,
          at,
          atlasIdxMap
        );
      }
    }
  };
};

/** 27. ASCII Studio (`asciiStudio` from 0bh3r09q91j2s.js — STUDIO_PALETTES quantized bands) */
export const asciiStudioPalette: AsciiAlgorithmFn = (samples, grid, atlas, settings) => {
  const { cols, rows, luma, rgba } = samples;
  const n = cols * rows;
  const maxIdx = Math.max(0, atlas.chars.length - 1);
  const palId = strParam(settings.algoParams, 'studioPalette', 'acidPop');
  const bandSpread = clamp01(numParam(settings.algoParams, 'bandSpread', 0.2));
  const jitter = clamp01(numParam(settings.algoParams, 'confetti', 0.05));
  const seed = Math.round(numParam(settings.algoParams, 'seed', 1));
  const pal = STUDIO_PALETTES[palId] || STUDIO_PALETTES.acidPop;
  const [pLow, pSpan] = computePercentileStretch(luma);
  const fgA = Math.round(clamp01(settings.foregroundOpacity) * 255);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const v = clamp01((luma[i] - pLow) / pSpan);
      grid.charIndices[i] = Math.min(maxIdx, Math.max(0, Math.round(v * maxIdx)));
      const bandCoord = clamp01(v + (c / Math.max(1, cols) - 0.5) * bandSpread + (hashCell(c, r, seed) - 0.5) * jitter * 0.6);
      const pIdx = Math.min(pal.length - 1, Math.floor(bandCoord * pal.length));
      const col = pal[pIdx];
      const i4 = i * 4;
      grid.fgRgba[i4] = col[0];
      grid.fgRgba[i4 + 1] = col[1];
      grid.fgRgba[i4 + 2] = col[2];
      grid.fgRgba[i4 + 3] = settings.preserveAlpha ? Math.round((fgA * rgba[i4 + 3]) / 255) : fgA;
    }
  }
};

/** Helper: Draw crisp anti-aliased rounded rectangle outline */
function drawRoundedRectStroke(
  outRgba: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  boxW: number,
  boxH: number,
  radius: number,
  strokeW: number,
  rgb: [number, number, number],
  alpha: number,
  srcRgba: Uint8ClampedArray,
  preserveAlpha: boolean
): void {
  const halfW = boxW * 0.5;
  const halfH = boxH * 0.5;
  const cx = x0 + halfW;
  const cy = y0 + halfH;
  const rad = Math.min(halfW - 0.5, halfH - 0.5, Math.max(0, radius));
  const halfStroke = Math.max(0.55, strokeW * 0.5);
  const px0 = Math.max(0, Math.floor(x0 - halfStroke - 1));
  const px1 = Math.min(width - 1, Math.ceil(x0 + boxW + halfStroke + 1));
  const py0 = Math.max(0, Math.floor(y0 - halfStroke - 1));
  const py1 = Math.min(height - 1, Math.ceil(y0 + boxH + halfStroke + 1));

  for (let py = py0; py <= py1; py++) {
    const ly = Math.abs(py + 0.5 - cy) - (halfH - rad);
    const qy = Math.max(0, ly);
    const rowBase = py * width * 4;
    for (let px = px0; px <= px1; px++) {
      const p = rowBase + px * 4;
      if (preserveAlpha && srcRgba[p + 3] === 0) continue;
      const lx = Math.abs(px + 0.5 - cx) - (halfW - rad);
      const qx = Math.max(0, lx);
      const sdf = Math.hypot(qx, qy) - rad + Math.min(Math.max(lx, ly), 0);
      const distFromEdge = Math.abs(sdf);
      if (distFromEdge > halfStroke + 0.85) continue;
      const cov = clamp01(halfStroke + 0.85 - distFromEdge);
      blendWritePixel(outRgba, p, rgb[0], rgb[1], rgb[2], cov * alpha, 'normal');
    }
  }
}

/** Helper: Draw curved dashed quadratic Bezier connector between two specimen boxes */
function drawDashedQuadBezier(
  outRgba: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  dashLen: number,
  gapLen: number,
  strokeW: number,
  rgb: [number, number, number],
  alpha: number,
  srcRgba: Uint8ClampedArray,
  preserveAlpha: boolean
): void {
  const approxLen = Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy);
  const steps = Math.max(24, Math.ceil(approxLen * 1.5));
  const cycle = dashLen + gapLen;
  const r = Math.max(0.5, strokeW * 0.5);
  let distAcc = 0;
  let prevX = x0;
  let prevY = y0;

  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const it = 1 - t;
    const px = it * it * x0 + 2 * it * t * cx + t * t * x1;
    const py = it * it * y0 + 2 * it * t * cy + t * t * y1;
    distAcc += Math.hypot(px - prevX, py - prevY);
    prevX = px;
    prevY = py;

    if (distAcc % cycle > dashLen) continue;
    const ix0 = Math.max(0, Math.floor(px - r - 0.5));
    const ix1 = Math.min(width - 1, Math.ceil(px + r + 0.5));
    const iy0 = Math.max(0, Math.floor(py - r - 0.5));
    const iy1 = Math.min(height - 1, Math.ceil(py + r + 0.5));
    for (let yy = iy0; yy <= iy1; yy++) {
      const rowBase = yy * width * 4;
      for (let xx = ix0; xx <= ix1; xx++) {
        const p = rowBase + xx * 4;
        if (preserveAlpha && srcRgba[p + 3] === 0) continue;
        const d = Math.hypot(xx + 0.5 - px, yy + 0.5 - py);
        if (d > r + 0.65) continue;
        blendWritePixel(outRgba, p, rgb[0], rgb[1], rgb[2], clamp01(r + 0.65 - d) * alpha, 'normal');
      }
    }
  }
}

/** 28. Specimen Inspector (`renderSpecimen` from 14oy7epej0wf_.js — Sobel 6-quadrant boxes, coords, Bezier telemetry) */
export const asciiSpecimen: AsciiAlgorithmFn = (samples, grid, atlas, settings) => {
  const { cols, rows, luma } = samples;
  const maxIdx = Math.max(0, atlas.chars.length - 1);
  const gridOpacity = clamp01(numParam(settings.algoParams, 'gridLines', 0.35));
  const boxDensity = clamp01(numParam(settings.algoParams, 'boxDensity', 0.67));
  const boxSizeMult = Math.max(0.35, Math.min(2.2, numParam(settings.algoParams, 'boxSize', 1.0)));
  const connectorsAmt = clamp01(numParam(settings.algoParams, 'connectors', 0.55));
  const asciiMix = clamp01(numParam(settings.algoParams, 'asciiMix', 0.1));
  const seed = Math.round(numParam(settings.algoParams, 'seed', 1));
  const boxHex = strParam(settings.algoParams, 'boxColor', '#b4dc64');
  const boxRgb = parseHex(boxHex, [180, 220, 100]);
  const [pLow, pSpan] = computePercentileStretch(luma);

  for (let i = 0; i < cols * rows; i++) {
    const v = clamp01((luma[i] - pLow) / pSpan);
    grid.charIndices[i] = Math.min(maxIdx, Math.max(0, Math.round(v * maxIdx)));
  }

  grid.customCellRasterizer = (outRgba, width, height, g, st, srcRgba, at) => {
    const minDim = Math.min(width, height);
    const totalPixels = width * height;
    const lumPlane = new Float32Array(totalPixels);
    const contrastFactor = (259 * (st.contrast + 255)) / (255 * Math.max(1, 259 - st.contrast));
    const brightOffset = 255 * (st.brightness / 100);
    const hasToneAdj = st.contrast !== 0 || st.brightness !== 0 || st.invert;

    // Step 1: Crisp Specimen plate from full-res srcRgba (#0e1117 dark backing where needed)
    for (let i = 0; i < totalPixels; i++) {
      const p = i * 4;
      const sa = srcRgba[p + 3];
      if (sa === 0) {
        if (st.preserveAlpha) {
          outRgba[p] = 0;
          outRgba[p + 1] = 0;
          outRgba[p + 2] = 0;
          outRgba[p + 3] = 0;
        } else {
          outRgba[p] = 14;
          outRgba[p + 1] = 17;
          outRgba[p + 2] = 23;
          outRgba[p + 3] = 255;
        }
        lumPlane[i] = 0;
        continue;
      }

      let r = srcRgba[p];
      let gr = srcRgba[p + 1];
      let b = srcRgba[p + 2];
      if (hasToneAdj) {
        r = Math.max(0, Math.min(255, contrastFactor * (r - 128) + 128 + brightOffset));
        gr = Math.max(0, Math.min(255, contrastFactor * (gr - 128) + 128 + brightOffset));
        b = Math.max(0, Math.min(255, contrastFactor * (b - 128) + 128 + brightOffset));
        if (st.invert) {
          r = 255 - r;
          gr = 255 - gr;
          b = 255 - b;
        }
      }
      outRgba[p] = Math.round(r);
      outRgba[p + 1] = Math.round(gr);
      outRgba[p + 2] = Math.round(b);
      outRgba[p + 3] = st.preserveAlpha ? sa : 255;
      lumPlane[i] = 0.299 * r + 0.587 * gr + 0.114 * b;
    }

    // Step 2: Optional subtle ASCII texture underlay
    if (asciiMix > 0.02) {
      const strideX = g.cellWidth + g.cellSpacing;
      const strideY = g.cellHeight + g.cellSpacing;
      const glyphPix = g.cellWidth * g.cellHeight;
      const blend = st.blendMode || 'normal';
      const mixAlpha = asciiMix * 0.45;
      for (let r = 0; r < g.rows; r++) {
        const baseY = r * strideY;
        for (let c = 0; c < g.cols; c++) {
          const idx = r * g.cols + c;
          const gIdx = Math.min(at.chars.length - 1, g.charIndices[idx]);
          if (at.chars[gIdx] === ' ') continue;
          const baseX = c * strideX + g.offsetX[idx];
          const by = baseY + g.offsetY[idx];
          const i4 = idx * 4;
          const fr = g.fgRgba[i4];
          const fg = g.fgRgba[i4 + 1];
          const fb = g.fgRgba[i4 + 2];
          const off = gIdx * glyphPix;
          for (let gy = 0; gy < g.cellHeight; gy++) {
            const py = by + gy;
            if (py < 0 || py >= height) continue;
            const rowBase = py * width * 4;
            for (let gx = 0; gx < g.cellWidth; gx++) {
              const px = baseX + gx;
              if (px < 0 || px >= width) continue;
              const p = rowBase + px * 4;
              if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
              const cov = at.alphaBitmaps[off + gy * g.cellWidth + gx];
              if (cov > 0) blendWritePixel(outRgba, p, fr, fg, fb, (cov / 255) * mixAlpha, blend);
            }
          }
        }
      }
    }

    // Step 3: Technical coordinate hairline grid + intersection cross ticks
    if (gridOpacity > 0.01) {
      const gridStep = Math.max(18, Math.round(minDim * 0.095));
      for (let y = gridStep; y < height; y += gridStep) {
        const rowBase = y * width * 4;
        for (let x = 0; x < width; x++) {
          const p = rowBase + x * 4;
          if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
          blendWritePixel(outRgba, p, boxRgb[0], boxRgb[1], boxRgb[2], gridOpacity * 0.16, 'normal');
        }
      }
      for (let x = gridStep; x < width; x += gridStep) {
        for (let y = 0; y < height; y++) {
          const p = (y * width + x) * 4;
          if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
          blendWritePixel(outRgba, p, boxRgb[0], boxRgb[1], boxRgb[2], gridOpacity * 0.16, 'normal');
        }
      }
      for (let y = gridStep; y < height; y += gridStep) {
        for (let x = gridStep; x < width; x += gridStep) {
          for (let d = -2; d <= 2; d++) {
            const hx = x + d;
            const hy = y + d;
            if (hx >= 0 && hx < width) {
              const p = (y * width + hx) * 4;
              if (!st.preserveAlpha || srcRgba[p + 3] > 0) {
                blendWritePixel(outRgba, p, boxRgb[0], boxRgb[1], boxRgb[2], gridOpacity * 0.35, 'normal');
              }
            }
            if (hy >= 0 && hy < height) {
              const p = (hy * width + x) * 4;
              if (!st.preserveAlpha || srcRgba[p + 3] > 0) {
                blendWritePixel(outRgba, p, boxRgb[0], boxRgb[1], boxRgb[2], gridOpacity * 0.35, 'normal');
              }
            }
          }
        }
      }
    }

    // Step 4: Sobel edge saliency over candidate nodes
    const lumAt = (x: number, y: number): number => {
      const cx = Math.max(0, Math.min(width - 1, x));
      const cy = Math.max(0, Math.min(height - 1, y));
      return lumPlane[cy * width + cx];
    };
    const sobelAt = (x: number, y: number): number => {
      const gx =
        lumAt(x + 1, y - 1) + 2 * lumAt(x + 1, y) + lumAt(x + 1, y + 1) -
        (lumAt(x - 1, y - 1) + 2 * lumAt(x - 1, y) + lumAt(x - 1, y + 1));
      const gy =
        lumAt(x - 1, y + 1) + 2 * lumAt(x, y + 1) + lumAt(x + 1, y + 1) -
        (lumAt(x - 1, y - 1) + 2 * lumAt(x, y - 1) + lumAt(x + 1, y - 1));
      return Math.hypot(gx, gy);
    };

    const nodeStep = Math.max(6, Math.min(26, Math.round(minDim / 18)));
    interface Candidate {
      cx: number;
      cy: number;
      edge: number;
      score: number;
      ix: number;
      iy: number;
    }
    const candidates: Candidate[] = [];
    let maxScore = 0;
    let maxEdge = 1e-4;
    for (let iy = 0; (iy + 0.5) * nodeStep < height; iy++) {
      const cy = Math.round((iy + 0.5) * nodeStep);
      for (let ix = 0; (ix + 0.5) * nodeStep < width; ix++) {
        const cx = Math.round((ix + 0.5) * nodeStep);
        const p = (Math.min(height - 1, cy) * width + Math.min(width - 1, cx)) * 4;
        if (st.preserveAlpha && srcRgba[p + 3] === 0) continue;
        const edge =
          (sobelAt(cx, cy) + sobelAt(cx + 2, cy) + sobelAt(cx - 2, cy) + sobelAt(cx, cy + 2) + sobelAt(cx, cy - 2)) / 5;
        const rx = cx / width - 0.5;
        const ry = cy / height - 0.5;
        const subj = Math.max(0.2, 1 - Math.hypot(rx, ry) * 0.9);
        // Tiny deterministic variation breaks exact flat ties gracefully
        const score = (edge + 0.25) * (0.2 + 1.6 * subj);
        if (score > maxScore) maxScore = score;
        if (edge > maxEdge) maxEdge = edge;
        candidates.push({ cx, cy, edge, score, ix, iy });
      }
    }

    const maxBoxes = Math.max(1, Math.min(6, Math.round(boxDensity * 6)));
    if (candidates.length === 0 || boxDensity <= 0.01) return;

    const minEdgeCut = 0.14 * maxScore;
    let filtered = candidates.filter((c) => c.score >= minEdgeCut);
    if (filtered.length < maxBoxes) filtered = candidates.slice();
    filtered.sort((a, b) => b.score - a.score);

    const baseRadius = Math.max(6, Math.round(0.055 * minDim));
    const labelScale = minDim < 120 ? 1 : minDim >= 500 ? 2 : 1;
    const labelH = 7 * labelScale + 4;
    const padBorder = 3;
    const minSep = 3;

    const boxDims = (c: Candidate) => {
      const half = Math.max(6, Math.round(baseRadius * (0.45 + (c.edge / maxEdge) * 0.75) * boxSizeMult));
      const tag = minDim < 110 ? `${Math.round(c.cx)},${Math.round(c.cy)}` : `X:${Math.round(c.cx)} Y:${Math.round(c.cy)}`;
      const tagW = tag.length * 6 * labelScale + 4;
      const x0 = c.cx - half;
      return {
        hw: half,
        hh: half,
        tag,
        rx0: x0,
        ry0: c.cy - half - labelH,
        rx1: Math.max(c.cx + half, x0 + tagW),
        ry1: c.cy + half
      };
    };

    const fitsInBounds = (b: ReturnType<typeof boxDims>) =>
      b.rx0 >= padBorder && b.rx1 <= width - padBorder && b.ry0 >= padBorder && b.ry1 <= height - padBorder;

    const pickQuadrants = (ordered: Candidate[], targetCount: number, qOrder: number[]): Candidate[] => {
      const buckets: Candidate[][] = Array.from({ length: 6 }, () => []);
      for (const c of ordered) {
        const qx = Math.min(2, Math.max(0, Math.floor((c.cx / width) * 3)));
        const qy = Math.min(1, Math.max(0, Math.floor((c.cy / height) * 2)));
        buckets[qy * 3 + qx].push(c);
      }
      const cursors = new Array(6).fill(0);
      const chosen: Candidate[] = [];
      const rects: ReturnType<typeof boxDims>[] = [];
      let madeProgress = true;
      while (chosen.length < targetCount && madeProgress) {
        madeProgress = false;
        for (const q of qOrder) {
          if (chosen.length >= targetCount) break;
          const bucket = buckets[q];
          while (cursors[q] < bucket.length) {
            const cand = bucket[cursors[q]++];
            const rect = boxDims(cand);
            if (!fitsInBounds(rect)) continue;
            let overlaps = false;
            for (const prev of rects) {
              if (
                rect.rx0 - minSep < prev.rx1 &&
                rect.rx1 + minSep > prev.rx0 &&
                rect.ry0 - minSep < prev.ry1 &&
                rect.ry1 + minSep > prev.ry0
              ) {
                overlaps = true;
                break;
              }
            }
            if (!overlaps) {
              chosen.push(cand);
              rects.push(rect);
              madeProgress = true;
              break;
            }
          }
        }
      }
      return chosen;
    };

    let qOrder = [0, 1, 2, 3, 4, 5];
    let selected = pickQuadrants(filtered, maxBoxes, qOrder);
    if (seed > 1 && selected.length > 0 && maxScore > 0) {
      const seededPool = candidates
        .filter((c) => c.score >= 0.05 * maxScore)
        .map((c) => {
          const u = Math.max(1e-4, hashCell(c.ix, c.iy, seed));
          return { c, key: Math.log(u) / Math.pow(c.score / maxScore, 0.25) };
        })
        .sort((a, b) => b.key - a.key)
        .map((e) => e.c);
      const shuffledQ = qOrder.slice();
      for (let i = shuffledQ.length - 1; i > 0; i--) {
        const j = Math.floor(hashCell(i, seed, 97) * (i + 1));
        [shuffledQ[i], shuffledQ[j]] = [shuffledQ[j], shuffledQ[i]];
      }
      const seeded = pickQuadrants(seededPool, maxBoxes, shuffledQ);
      if (seeded.length > 0) selected = seeded;
    }

    selected.sort((a, b) => b.score - a.score);

    // Step 5: Curved dashed Bezier telemetry connectors between nearest neighbor boxes
    if (connectorsAmt > 0.01 && selected.length >= 2) {
      const pairs: [Candidate, Candidate][] = [];
      const seen = new Set<number>();
      for (let i = 0; i < selected.length; i++) {
        const nearest = selected
          .map((other, j) => ({
            j,
            d: (selected[i].cx - other.cx) ** 2 + (selected[i].cy - other.cy) ** 2
          }))
          .filter((x) => x.j !== i)
          .sort((a, b) => a.d - b.d);
        for (let k = 0; k < Math.min(2, nearest.length); k++) {
          const a = Math.min(i, nearest[k].j);
          const b = Math.max(i, nearest[k].j);
          const key = a * selected.length + b;
          if (!seen.has(key)) {
            seen.add(key);
            pairs.push([selected[a], selected[b]]);
          }
        }
      }
      pairs.forEach(([b1, b2], idx) => {
        const midX = (b1.cx + b2.cx) * 0.5;
        const midY = (b1.cy + b2.cy) * 0.5;
        const sign = idx % 2 === 0 ? 0.14 : -0.14;
        const ctrlX = midX - (b2.cy - b1.cy) * sign;
        const ctrlY = midY + (b2.cx - b1.cx) * sign;
        drawDashedQuadBezier(
          outRgba,
          width,
          height,
          b1.cx,
          b1.cy,
          ctrlX,
          ctrlY,
          b2.cx,
          b2.cy,
          minDim < 120 ? 3 : 6,
          minDim < 120 ? 2 : 4,
          1.15,
          boxRgb,
          connectorsAmt * 0.78,
          srcRgba,
          st.preserveAlpha
        );
      });
    }

    // Step 6: Rounded Specimen callout boxes, corner ticks, center reticle +, and coordinate labels
    const boxStrokeW = minDim >= 500 ? 1.8 : 1.25;
    for (const c of selected) {
      const dims = boxDims(c);
      const x0 = c.cx - dims.hw;
      const y0 = c.cy - dims.hh;
      const bw = dims.hw * 2;
      const bh = dims.hh * 2;
      const cornerRad = Math.min(dims.hw, dims.hh) * 0.25;

      drawRoundedRectStroke(
        outRgba,
        width,
        height,
        x0,
        y0,
        bw,
        bh,
        cornerRad,
        boxStrokeW,
        boxRgb,
        0.92,
        srcRgba,
        st.preserveAlpha
      );

      // Center reticle crosshair (+)
      for (let d = -3; d <= 3; d++) {
        for (const [px, py] of [[c.cx + d, c.cy], [c.cx, c.cy + d]]) {
          if (px >= 0 && px < width && py >= 0 && py < height) {
            const p = (py * width + px) * 4;
            if (!st.preserveAlpha || srcRgba[p + 3] > 0) {
              blendWritePixel(outRgba, p, boxRgb[0], boxRgb[1], boxRgb[2], 0.78, 'normal');
            }
          }
        }
      }

      // Crisp dark-backed coordinate readout above top-left of box
      const labelY = Math.max(2, y0 - 7 * labelScale - 3);
      const maxLabelX = Math.max(3, width - dims.tag.length * 6 * labelScale - 4);
      const labelX = Math.max(3, Math.min(x0, maxLabelX));
      drawLabel5x7(outRgba, width, height, dims.tag, labelX, labelY, labelScale, boxRgb, 0.96, 0.72);
    }
  };
};

/** 29. Forms Matrix (`renderFormHalftone` from 1citd-91emiv-.js — geometric flower/ring/heart/hourglass glyphs) */
export const asciiFormsHalftone: AsciiAlgorithmFn = (samples, grid, atlas, settings) => {
  const { cols, rows, luma } = samples;
  const maxIdx = Math.max(0, atlas.chars.length - 1);
  const shape = strParam(settings.algoParams, 'formShape', 'flower');
  const power = Math.max(0.2, numParam(settings.algoParams, 'power', 1.0));
  const rays = Math.max(3, Math.min(12, Math.round(numParam(settings.algoParams, 'rays', 6))));
  const jitter = clamp01(numParam(settings.algoParams, 'jitter', 0.0));

  for (let i = 0; i < cols * rows; i++) {
    const v = Math.pow(clamp01(luma[i]), power);
    grid.charIndices[i] = Math.min(maxIdx, Math.max(0, Math.round(v * maxIdx)));
  }

  grid.customCellRasterizer = (outRgba, width, height, g, st) => {
    const strideX = g.cellWidth + g.cellSpacing;
    const strideY = g.cellHeight + g.cellSpacing;
    const blend = st.blendMode || 'normal';
    const halfMax = Math.min(g.cellWidth, g.cellHeight) * 0.48;

    for (let r = 0; r < g.rows; r++) {
      const baseY = r * strideY;
      for (let c = 0; c < g.cols; c++) {
        const idx = r * g.cols + c;
        const v = Math.pow(clamp01(luma[idx]), power);
        if (v < 0.04) continue;
        const rad = halfMax * Math.min(1, v * 1.05);
        const jx = jitter > 0 ? (hashCell(c, r, 19) - 0.5) * jitter * g.cellWidth * 0.4 : 0;
        const jy = jitter > 0 ? (hashCell(c, r, 37) - 0.5) * jitter * g.cellHeight * 0.4 : 0;
        const cx = c * strideX + g.offsetX[idx] + g.cellWidth * 0.5 + jx;
        const cy = baseY + g.offsetY[idx] + g.cellHeight * 0.5 + jy;

        const i4 = idx * 4;
        const fr = g.fgRgba[i4];
        const fg = g.fgRgba[i4 + 1];
        const fb = g.fgRgba[i4 + 2];
        const fa = g.fgRgba[i4 + 3] / 255;

        const x0 = Math.max(0, Math.floor(cx - rad - 1));
        const x1 = Math.min(width - 1, Math.ceil(cx + rad + 1));
        const y0 = Math.max(0, Math.floor(cy - rad - 1));
        const y1 = Math.min(height - 1, Math.ceil(cy + rad + 1));
        for (let py = y0; py <= y1; py++) {
          const dy = (py + 0.5 - cy) / Math.max(0.5, rad);
          const rowBase = py * width * 4;
          for (let px = x0; px <= x1; px++) {
            const dx = (px + 0.5 - cx) / Math.max(0.5, rad);
            const dist = Math.hypot(dx, dy);
            let inside = 0;
            if (shape === 'flower') {
              const theta = Math.atan2(dy, dx);
              const petalR = 0.65 + 0.35 * Math.cos(theta * rays);
              inside = dist <= petalR ? 1 : 0;
            } else if (shape === 'ring') {
              inside = dist <= 1.0 && dist >= 0.48 ? 1 : 0;
            } else if (shape === 'diamond') {
              inside = Math.abs(dx) + Math.abs(dy) <= 1.05 ? 1 : 0;
            } else if (shape === 'hourglass') {
              inside = Math.abs(dx) <= Math.abs(dy) * 0.95 + 0.15 && Math.abs(dy) <= 1.0 ? 1 : 0;
            } else {
              inside = dist <= 1.0 ? 1 : 0;
            }
            if (inside > 0) {
              blendWritePixel(outRgba, rowBase + px * 4, fr, fg, fb, fa, blend);
            }
          }
        }
      }
    }
  };
};

/** 30. Mixed Style Pools (`mixed` from SPEC.md §5.4 — 5 hashed GlyphForge character pools) */
const MIXED_POOLS = [' ·░▒', ' ┊│┃║', ' ⋱\\⟍╲╳', ' +┼✚╋', ' ⋄◇⬥◆'];
export const asciiMixedPools: AsciiAlgorithmFn = (samples, grid, _atlas, settings) => {
  const { cols, rows, luma } = samples;
  const n = cols * rows;
  const coverage = clamp01(numParam(settings.algoParams, 'coverage', 1.0));
  const [pLow, pSpan] = computePercentileStretch(luma);
  const direct = new Array<string>(n);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const hashDrop = (((Math.imul(0x466f45d, c) ^ Math.imul(0x127409f, r)) >>> 0) % 1000) > coverage * 1000;
      if (hashDrop) {
        direct[i] = ' ';
        grid.charIndices[i] = 0;
        continue;
      }
      const v = clamp01((luma[i] - pLow) / pSpan);
      const poolIdx = (((Math.imul(0x466f45d, c) ^ Math.imul(0x127409f, r)) >>> 0) % MIXED_POOLS.length);
      const pool = Array.from(MIXED_POOLS[poolIdx]);
      const gIdx = Math.min(pool.length - 1, Math.max(0, Math.round(v * (pool.length - 1))));
      direct[i] = pool[gIdx];
      grid.charIndices[i] = gIdx;
    }
  }
  grid.directChars = direct;
};
