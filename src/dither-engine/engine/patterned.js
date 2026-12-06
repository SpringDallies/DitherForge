// Category: Patterned (13 Algorithms)
import { FastPaletteLUT, getLuminance } from './palette.js';

function posMod(n, m) {
  return ((n % m) + m) % m;
}

export function clampTileBounds(startX, startY, cellW, cellH, width, height) {
  const minPx = Math.max(0, -startX);
  const minPy = Math.max(0, -startY);
  const maxPx = Math.min(cellW, width - startX);
  const maxPy = Math.min(cellH, height - startY);
  return { minPx, minPy, maxPx, maxPy };
}

export function ditherBlockTone(w, h, data, palette, controls = {}) {
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const baseDot = controls.dotSize !== undefined ? Number(controls.dotSize) : 4;
  const S = Math.max(1, Math.round(baseDot * scale));
  const halfS = S / 2;

  for (let by = 0; by < h; by += S) {
    const maxPy = Math.min(S, h - by);
    for (let bx = 0; bx < w; bx += S) {
      const maxPx = Math.min(S, w - bx);
      const cx = bx + halfS, cy = by + halfS;
      const cIdx = (Math.min(h - 1, Math.max(0, Math.floor(cy))) * w + Math.min(w - 1, Math.max(0, Math.floor(cx)))) * 4;
      const lum = getLuminance(data[cIdx], data[cIdx + 1], data[cIdx + 2]);
      const maxR = halfS * 0.95;
      const radius = maxR * Math.sqrt(Math.max(0, 1 - lum / 255));

      for (let py = 0; py < maxPy; py++) {
        const y = by + py;
        const rowOffset = y * w;
        for (let px = 0; px < maxPx; px++) {
          const x = bx + px;
          const idx = (rowOffset + x) << 2;
          const dist = Math.hypot(x - cx, y - cy);
          const threshold = dist <= radius ? 0.75 : 0.25;

          lut.inlinePairMatch(
            data[idx],
            data[idx + 1],
            data[idx + 2],
            threshold,
            out,
            idx
          );
          out[idx + 3] = data[idx + 3];
        }
      }
    }
  }
  return out;
}

export function ditherPopTone(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const density = (controls.density !== undefined ? Number(controls.density) : 20) / 100;
  const angle = (controls.variation !== undefined ? Number(controls.variation) : 45) * (Math.PI / 180);
  const S = Math.max(0.6, 12 * scale);
  const cosA = Math.cos(angle), sinA = Math.sin(angle);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const rx = x * cosA - y * sinA;
      const ry = x * sinA + y * cosA;
      const cx = (Math.floor(rx / S) + 0.5) * S;
      const cy = (Math.floor(ry / S) + 0.5) * S;

      const idx = (y * w + x) * 4;
      const lum = getLuminance(data[idx], data[idx + 1], data[idx + 2]);
      const maxR = (S / 2) * (1 + density);
      const radius = maxR * Math.sqrt(Math.max(0, 1 - lum / 255));

      const dist = Math.hypot(rx - cx, ry - cy);
      const threshold = dist <= radius ? 0.75 : 0.25;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherCamo(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const density = Math.max(3, controls.density !== undefined ? Number(controls.density) : 30);
  const S = Math.max(0.8, (200 / density) * scale);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cellX = Math.floor(x / S), cellY = Math.floor(y / S);
      let closestDist = Infinity, closestSeedIdx = (y * w + x) * 4;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = cellX + dx, cy = cellY + dy;
          const hashX = (((Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453) % 1) + 1) % 1;
          const hashY = (((Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453) % 1) + 1) % 1;
          const sx = Math.max(0, Math.min(w - 1, Math.round((cx + hashX) * S)));
          const sy = Math.max(0, Math.min(h - 1, Math.round((cy + hashY) * S)));
          const d = Math.hypot(x - sx, y - sy);
          if (d < closestDist) {
            closestDist = d;
            closestSeedIdx = (sy * w + sx) * 4;
          }
        }
      }
      const idx = (y * w + x) * 4;
      lut.inlineMatch(data[closestSeedIdx], data[closestSeedIdx + 1], data[closestSeedIdx + 2], out, idx);
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherCheckers(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const sizeMap = { small: 4, medium: 8, large: 16 };
  let base = 8;
  if (typeof controls.checkersSize === 'number') {
    base = controls.checkersSize;
  } else if (sizeMap[controls.checkersSize]) {
    base = sizeMap[controls.checkersSize];
  } else if (!isNaN(Number(controls.checkersSize))) {
    base = Number(controls.checkersSize);
  }
  const S = Math.max(1, Math.round(base * scale));

  for (let y = 0; y < h; y++) {
    const cy = Math.floor(y / S);
    for (let x = 0; x < w; x++) {
      const cx = Math.floor(x / S);
      const isAlt = ((cx + cy) & 1) === 1;
      const threshold = isAlt ? 0.35 : 0.65;
      const idx = (y * w + x) * 4;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherCircleGrid(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const S = Math.max(0.8, 10 * scale), r = Math.max(0.2, 4 * scale);

  for (let y = 0; y < h; y++) {
    const cy = (Math.floor(y / S) + 0.5) * S;
    for (let x = 0; x < w; x++) {
      const cx = (Math.floor(x / S) + 0.5) * S;
      const isCircle = Math.hypot(x - cx, y - cy) <= r;
      const threshold = isCircle ? 0.35 : 0.65;
      const idx = (y * w + x) * 4;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherCrosshatch(w, h, data, palette, controls = {}) {
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const baseSpacing = controls.lineSpacing !== undefined ? Number(controls.lineSpacing) : 1;
  const spacing = Math.max(1, Math.round(baseSpacing * scale * 3));

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const idx = (rowOffset + x) << 2;
      const lum = getLuminance(data[idx], data[idx + 1], data[idx + 2]);
      let isLine = false;

      if (lum < 192 && y % spacing === 0) isLine = true;
      if (lum < 128 && x % spacing === 0) isLine = true;
      if (lum < 64 && (x + y) % spacing === 0) isLine = true;
      if (lum < 32 && posMod(x - y, spacing) === 0) isLine = true;

      const threshold = isLine ? 0.75 : 0.25;
      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherDiamondGrid(w, h, data, palette, controls = {}) {
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const S = Math.max(0.6, 12 * scale);

  for (let y = 0; y < h; y++) {
    const my = Math.abs(posMod(y, S) - S / 2);
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const mx = Math.abs(posMod(x, S) - S / 2);
      const isDiamond = (mx + my) <= S / 2.5;
      const threshold = isDiamond ? 0.35 : 0.65;
      const idx = (rowOffset + x) << 2;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherDiamond(w, h, data, palette, controls = {}) {
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const basePeriod = controls.period !== undefined ? Number(controls.period) : 8;
  const S = Math.max(0.6, basePeriod * scale);

  for (let y = 0; y < h; y++) {
    const my = Math.abs(posMod(y, S) - S / 2);
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const idx = (rowOffset + x) << 2;
      const lum = getLuminance(data[idx], data[idx + 1], data[idx + 2]);
      const mx = Math.abs(posMod(x, S) - S / 2);
      const d = (mx + my) / S;
      const target = 1.0 - lum / 255;
      const threshold = d <= target ? 0.75 : 0.25;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherGridlockTraffic(w, h, data, palette, controls = {}) {
  if (w <= 0 || h <= 0) return new Uint8ClampedArray(0);
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const step = Math.max(1, Math.round(8 * scale));

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const isLine = ((x + y) % step === 0) || (posMod(x - y, step) === 0);
      const threshold = isLine ? 0.75 : 0.25;
      const idx = (rowOffset + x) << 2;
      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherHeartGrid(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const S = Math.max(0.8, 16 * scale);

  for (let y = 0; y < h; y++) {
    const cy = Math.floor(y / S) * S + S / 2;
    for (let x = 0; x < w; x++) {
      const cx = Math.floor(x / S) * S + S / 2;
      const u = (x - cx) / (S * 0.35);
      const v = -(y - cy) / (S * 0.35);
      const u2 = u * u, v2 = v * v;
      const isHeart = Math.pow(u2 + v2 - 1, 3) - u2 * Math.pow(v, 3) <= 0;
      const threshold = isHeart ? 0.75 : 0.25;
      const idx = (y * w + x) * 4;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherPrintPattern(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const baseScale = controls.dotScale !== undefined ? Number(controls.dotScale) : 8;
  const S = Math.max(0.4, baseScale * scale);
  const ang45 = Math.PI / 4;
  const cos45 = Math.cos(ang45), sin45 = Math.sin(ang45);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const rx = (x * cos45 - y * sin45);
      const ry = (x * sin45 + y * cos45);
      const wave = (Math.sin(rx / S * Math.PI) * Math.cos(ry / S * Math.PI));
      const threshold = 0.5 + wave * 0.4;
      const idx = (y * w + x) * 4;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherSquareMosaic(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const baseBlock = controls.blockSize !== undefined ? Number(controls.blockSize) : 8;
  const S = Math.max(1, Math.round(baseBlock * scale));
  const gap = Math.min(S, Math.max(1, Math.round(scale)));

  for (let y = 0; y < h; y++) {
    const isGapY = (y % S) < gap;
    for (let x = 0; x < w; x++) {
      const isGap = isGapY || ((x % S) < gap);
      const threshold = isGap ? 0.75 : 0.25;
      const idx = (y * w + x) * 4;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

export function ditherStippling(w, h, data, palette, controls = {}) {
  const lut = new FastPaletteLUT(palette, controls);
  const out = new Uint8ClampedArray(data.length);
  const scale = Math.max(0.05, Number(controls.scale || 1.0));
  const density = controls.dotDensity !== undefined ? Number(controls.dotDensity) : 1;

  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < w; x++) {
      const sx = Math.floor(x / scale);
      const idx = (y * w + x) * 4;
      const lum = getLuminance(data[idx], data[idx + 1], data[idx + 2]);
      const rand = (((Math.sin(sx * 12.9898 + sy * 78.233) * 43758.5453) % 1) + 1) % 1;
      const thresholdVal = (1 - lum / 255) * (0.3 + density * 0.07);
      const threshold = rand < thresholdVal ? 0.8 : 0.2;

      lut.inlinePairMatch(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        threshold,
        out,
        idx
      );
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}
