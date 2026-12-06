// DitherForge - Pure CPU deterministic rasterization primitives for GlyphForge effects
// Zero DOM / Canvas2D dependency so Web Workers, Node parity tests, and Rust produce identical results.

import { clampByte, smoothstep } from './glyphforgeMath';

/** Alpha-blend (over) an RGB color onto data at pixel (x, y), preserving original alpha channel. */
export function blendPixelRgb(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  if (x < 0 || x >= w || y < 0 || y >= h || alpha <= 0) return;
  const idx = (y * w + x) << 2;
  if (alpha >= 0.9999) {
    data[idx] = clampByte(r);
    data[idx + 1] = clampByte(g);
    data[idx + 2] = clampByte(b);
  } else {
    const a = alpha;
    const inv = 1 - a;
    data[idx] = clampByte(data[idx] * inv + r * a);
    data[idx + 1] = clampByte(data[idx + 1] * inv + g * a);
    data[idx + 2] = clampByte(data[idx + 2] * inv + b * a);
  }
}

/** Anti-aliased line segment (capsule SDF) matching Canvas2D stroke fidelity deterministically. */
export function drawCapsuleLine(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lineWidth: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  const halfW = Math.max(0.25, lineWidth * 0.5);
  const pad = Math.ceil(halfW + 1.5);
  const minX = Math.max(0, Math.floor(Math.min(x0, x1)) - pad);
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1)) + pad);
  const minY = Math.max(0, Math.floor(Math.min(y0, y1)) - pad);
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1)) + pad);
  if (minX > maxX || minY > maxY) return;

  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;

  for (let py = minY; py <= maxY; py++) {
    const qy = py + 0.5 - y0;
    for (let px = minX; px <= maxX; px++) {
      const qx = px + 0.5 - x0;
      let t = len2 > 1e-8 ? (qx * dx + qy * dy) / len2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const cx = qx - dx * t;
      const cy = qy - dy * t;
      const dist = Math.hypot(cx, cy);
      if (dist <= halfW + 0.75) {
        const cov = 1 - smoothstep(halfW - 0.5, halfW + 0.65, dist);
        if (cov > 0) blendPixelRgb(data, w, h, px, py, r, g, b, cov * alpha);
      }
    }
  }
}

/** Anti-aliased filled disc. */
export function fillCircleAA(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  if (radius <= 0 || alpha <= 0) return;
  const pad = Math.ceil(radius + 1.5);
  const minX = Math.max(0, Math.floor(cx - pad));
  const maxX = Math.min(w - 1, Math.ceil(cx + pad));
  const minY = Math.max(0, Math.floor(cy - pad));
  const maxY = Math.min(h - 1, Math.ceil(cy + pad));
  const r2Outer = (radius + 0.75) * (radius + 0.75);

  for (let py = minY; py <= maxY; py++) {
    const dy = py + 0.5 - cy;
    for (let px = minX; px <= maxX; px++) {
      const dx = px + 0.5 - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2Outer) {
        const d = Math.sqrt(d2);
        const cov = 1 - smoothstep(radius - 0.55, radius + 0.55, d);
        if (cov > 0) blendPixelRgb(data, w, h, px, py, r, g, b, cov * alpha);
      }
    }
  }
}

/** Anti-aliased filled ring (outerR down to innerR). */
export function fillRingAA(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  if (outerR <= 0 || alpha <= 0) return;
  const pad = Math.ceil(outerR + 1.5);
  const minX = Math.max(0, Math.floor(cx - pad));
  const maxX = Math.min(w - 1, Math.ceil(cx + pad));
  const minY = Math.max(0, Math.floor(cy - pad));
  const maxY = Math.min(h - 1, Math.ceil(cy + pad));

  for (let py = minY; py <= maxY; py++) {
    const dy = py + 0.5 - cy;
    for (let px = minX; px <= maxX; px++) {
      const dx = px + 0.5 - cx;
      const d = Math.hypot(dx, dy);
      if (d <= outerR + 0.75 && d >= Math.max(0, innerR - 0.75)) {
        const covOut = 1 - smoothstep(outerR - 0.55, outerR + 0.55, d);
        const covIn = innerR > 0 ? smoothstep(innerR - 0.55, innerR + 0.55, d) : 1;
        const cov = covOut * covIn;
        if (cov > 0) blendPixelRgb(data, w, h, px, py, r, g, b, cov * alpha);
      }
    }
  }
}

/** Axis-aligned filled rectangle (clipped, alpha-preserving). */
export function fillRectRGB(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1)));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1)) - 1);
  const minY = Math.max(0, Math.floor(Math.min(y0, y1)));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1)) - 1);
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      blendPixelRgb(data, w, h, px, py, r, g, b, alpha);
    }
  }
}

/** Exact scanline fill for any simple polygon (convex or non-convex, e.g. star/cross), vertices as [x0,y0,x1,y1,...]. */
export function fillPolygonEvenOdd(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  pts: ArrayLike<number>,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  const n = pts.length >> 1;
  if (n < 3 || alpha <= 0) return;
  let minY = h;
  let maxY = -1;
  let minX = w;
  let maxX = -1;
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i];
    const y = pts[2 * i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(h - 1, Math.ceil(maxY));
  if (yStart > yEnd || minX >= w || maxX < 0) return;

  const xs: number[] = [];
  for (let py = yStart; py <= yEnd; py++) {
    const sy = py + 0.5;
    xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[2 * i];
      const yi = pts[2 * i + 1];
      const xj = pts[2 * j];
      const yj = pts[2 * j + 1];
      if ((yi > sy) !== (yj > sy)) {
        xs.push(xi + ((sy - yi) * (xj - xi)) / (yj - yi));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b2) => a - b2);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k] - 0.5));
      const x1 = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let px = x0; px <= x1; px++) {
        blendPixelRgb(data, w, h, px, py, r, g, b, alpha);
      }
    }
  }
}

/** Stroke polygon perimeter using drawCapsuleLine. */
export function strokePolygonLines(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  pts: ArrayLike<number>,
  lineWidth: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  const n = pts.length >> 1;
  if (n < 2) return;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    drawCapsuleLine(data, w, h, pts[2 * i], pts[2 * i + 1], pts[2 * j], pts[2 * j + 1], lineWidth, r, g, b, alpha);
  }
}

/** Tiny 5x7 bitmap glyphs for the cutout ASCII overlay (' .:-=+*#%@') with zero font/Canvas dependency. */
const ASCII_5X7_GLYPHS: Record<string, number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
  ':': [0, 12, 12, 0, 12, 12, 0],
  '-': [0, 0, 0, 30, 0, 0, 0],
  '=': [0, 0, 30, 0, 30, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '*': [0, 21, 14, 31, 14, 21, 0],
  '#': [10, 31, 10, 10, 31, 10, 0],
  '%': [24, 25, 2, 4, 8, 19, 3],
  '@': [14, 17, 23, 21, 23, 16, 14],
};

export function drawAsciiGlyph5x7(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  ch: string,
  ox: number,
  oy: number,
  cellSize: number,
  r: number,
  g: number,
  b: number
): void {
  const rows = ASCII_5X7_GLYPHS[ch];
  if (!rows) return;
  const sx = cellSize / 5;
  const sy = cellSize / 7;
  for (let gy = 0; gy < 7; gy++) {
    const bits = rows[gy];
    if (!bits) continue;
    for (let gx = 0; gx < 5; gx++) {
      if ((bits & (16 >> gx)) === 0) continue;
      fillRectRGB(
        data,
        w,
        h,
        Math.floor(ox + gx * sx),
        Math.floor(oy + gy * sy),
        Math.max(Math.floor(ox + gx * sx) + 1, Math.ceil(ox + (gx + 1) * sx)),
        Math.max(Math.floor(oy + gy * sy) + 1, Math.ceil(oy + (gy + 1) * sy)),
        r,
        g,
        b,
        1
      );
    }
  }
}
