// Verbatim GlyphForge LED Matrix Effect (1w_w6bk2u9ijc.js module 79665 `renderLedMatrix`)
import type { EffectDescriptor } from '../types';
import { clamp01, clampByte, luma255, mix, parseHexRgb, smoothstep } from '../glyphforgeMath';

export type LedType = 'round' | 'square' | 'bulb' | 'stripe';
export type LedColorMode = 'solid' | 'source';

export interface LedMatrixPanelParams {
  ledScale: number;
  ledGlow: number;
  ledType: LedType;
  ledColorMode: LedColorMode;
  ledColor: string;
  ledBg: string;
  ledBrightness: number;
}

function addPixel(buf: Float32Array, w: number, h: number, px: number, py: number, r: number, g: number, b: number, a: number): void {
  if (px < 0 || py < 0 || px >= w || py >= h || a <= 0.001) return;
  const idx = (py * w + px) * 3;
  buf[idx] += r * a;
  buf[idx + 1] += g * a;
  buf[idx + 2] += b * a;
}

export function applyLedMatrixPanel(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: LedMatrixPanelParams
): void {
  const src = new Uint8ClampedArray(data);
  const scaleVal = Number(params.ledScale ?? 45);
  const tdVal = Math.max(3, Math.round((w / 900) * (4 + (scaleVal / 100) * 24)));
  const pitch = Math.max(4, 1.4 * tdVal);
  const half = 0.5 * pitch;
  const glowAmt = clamp01(Number(params.ledGlow ?? 60) / 100);
  const ledType: LedType = params.ledType || 'round';
  const [solidR, solidG, solidB] = parseHexRgb(params.ledColor ?? '#ff7a18', [255, 122, 24]);
  const [bgR, bgG, bgB] = parseHexRgb(params.ledBg ?? '#000000', [0, 0, 0]);
  const bright = Math.max(0.1, Number(params.ledBrightness ?? 100) / 100);
  const useSource = (params.ledColorMode || 'solid') === 'source' && ledType !== 'stripe';

  const cols = Math.ceil(w / pitch);
  const rows = Math.ceil(h / pitch);

  // Additive RGB float canvas initialized with panel background
  const acc = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    acc[i * 3] = bgR;
    acc[i * 3 + 1] = bgG;
    acc[i * 3 + 2] = bgB;
  }

  const stripeW = 0.24 * pitch;
  const stripeH = 1.5 * half;
  const stripeStep = 0.3 * pitch;

  // Helper to paint an anti-aliased disc / radial gradient / rect onto acc
  const paintRadial = (cx: number, cy: number, rad: number, stops: [number, number, number, number, number][]) => {
    const x0 = Math.max(0, Math.floor(cx - rad - 1));
    const x1 = Math.min(w - 1, Math.ceil(cx + rad + 1));
    const y0 = Math.max(0, Math.floor(cy - rad - 1));
    const y1 = Math.min(h - 1, Math.ceil(cy + rad + 1));
    for (let yy = y0; yy <= y1; yy++) {
      const dy = yy + 0.5 - cy;
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx + 0.5 - cx;
        const t = Math.hypot(dx, dy) / Math.max(0.001, rad);
        if (t > 1.0) continue;
        let sIdx = 0;
        while (sIdx < stops.length - 2 && t > stops[sIdx + 1][0]) sIdx++;
        const s0 = stops[sIdx];
        const s1 = stops[Math.min(stops.length - 1, sIdx + 1)];
        const f = s1[0] > s0[0] ? (t - s0[0]) / (s1[0] - s0[0]) : 0;
        const sr = mix(s0[1], s1[1], f);
        const sg = mix(s0[2], s1[2], f);
        const sb = mix(s0[3], s1[3], f);
        const sa = mix(s0[4], s1[4], f);
        addPixel(acc, w, h, xx, yy, sr, sg, sb, sa);
      }
    }
  };

  const paintDisc = (cx: number, cy: number, rad: number, r: number, g: number, b: number, a: number, alphaBlend = false) => {
    const x0 = Math.max(0, Math.floor(cx - rad - 1));
    const x1 = Math.min(w - 1, Math.ceil(cx + rad + 1));
    const y0 = Math.max(0, Math.floor(cy - rad - 1));
    const y1 = Math.min(h - 1, Math.ceil(cy + rad + 1));
    for (let yy = y0; yy <= y1; yy++) {
      const dy = yy + 0.5 - cy;
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx + 0.5 - cx;
        const cov = 1 - smoothstep(rad - 0.7, rad + 0.7, Math.hypot(dx, dy));
        if (cov <= 0.001) continue;
        const p = (yy * w + xx) * 3;
        const effA = a * cov;
        if (alphaBlend) {
          acc[p] = mix(acc[p], r, effA);
          acc[p + 1] = mix(acc[p + 1], g, effA);
          acc[p + 2] = mix(acc[p + 2], b, effA);
        } else {
          acc[p] += r * effA;
          acc[p + 1] += g * effA;
          acc[p + 2] += b * effA;
        }
      }
    }
  };

  const paintRect = (rx0: number, ry0: number, rw: number, rh: number, r: number, g: number, b: number, a: number, alphaBlend = false) => {
    const x0 = Math.max(0, Math.floor(rx0));
    const x1 = Math.min(w - 1, Math.ceil(rx0 + rw));
    const y0 = Math.max(0, Math.floor(ry0));
    const y1 = Math.min(h - 1, Math.ceil(ry0 + rh));
    for (let yy = y0; yy <= y1; yy++) {
      const cy = clamp01(Math.min(yy + 1 - ry0, ry0 + rh - yy));
      for (let xx = x0; xx <= x1; xx++) {
        const cx = clamp01(Math.min(xx + 1 - rx0, rx0 + rw - xx));
        const effA = a * cx * cy;
        if (effA <= 0.001) continue;
        const p = (yy * w + xx) * 3;
        if (alphaBlend) {
          acc[p] = mix(acc[p], r, effA);
          acc[p + 1] = mix(acc[p + 1], g, effA);
          acc[p + 2] = mix(acc[p + 2], b, effA);
        } else {
          acc[p] += r * effA;
          acc[p + 1] += g * effA;
          acc[p + 2] += b * effA;
        }
      }
    }
  };

  // Pass 1: unlit LED housing sockets
  const sockAlpha = useSource ? 0.05 : 0.06;
  const sockR = useSource ? 255 : solidR;
  const sockG = useSource ? 255 : solidG;
  const sockB = useSource ? 255 : solidB;
  for (let row = 0; row < rows; row++) {
    const cy = row * pitch + half;
    for (let col = 0; col < cols; col++) {
      const cx = col * pitch + half;
      if (ledType === 'square') {
        const t = 0.78 * half;
        paintRect(cx - t, cy - t, 2 * t, 2 * t, sockR, sockG, sockB, sockAlpha, true);
      } else if (ledType === 'stripe') {
        for (let k = 0; k < 3; k++) {
          paintRect(cx + (k - 1) * stripeStep - 0.5 * stripeW, cy - 0.5 * stripeH, stripeW, stripeH, sockR, sockG, sockB, sockAlpha, true);
        }
      } else {
        paintDisc(cx, cy, half * (ledType === 'bulb' ? 0.62 : 0.42), sockR, sockG, sockB, sockAlpha, true);
      }
    }
  }

  // Pass 2: lit diodes with additive halo + hot core + bulb glint
  for (let row = 0; row < rows; row++) {
    const cy = row * pitch + half;
    const sy = Math.min(h - 1, Math.floor(row * pitch + (pitch >> 1)));
    for (let col = 0; col < cols; col++) {
      const cx = col * pitch + half;
      const sx = Math.min(w - 1, Math.floor(col * pitch + (pitch >> 1)));
      const sIdx = (sy * w + sx) * 4;
      const sr = src[sIdx];
      const sg = src[sIdx + 1];
      const sb = src[sIdx + 2];
      let lum = luma255(sr, sg, sb) / 255;
      if (lum < 0.04) continue;
      lum = clamp01(lum * bright);

      if (ledType === 'stripe') {
        const haloR = half * (0.8 + 1.8 * glowAmt);
        paintRadial(cx, cy, haloR, [
          [0, sr, sg, sb, 0.5 * lum * (0.4 + glowAmt)],
          [1, sr, sg, sb, 0]
        ]);
        const rgb = [sr, sg, sb];
        for (let k = 0; k < 3; k++) {
          const val = clamp01((rgb[k] / 255) * bright);
          paintRect(
            cx + (k - 1) * stripeStep - 0.5 * stripeW,
            cy - 0.5 * stripeH,
            stripeW,
            stripeH,
            k === 0 ? 255 : 0,
            k === 1 ? 255 : 0,
            k === 2 ? 255 : 0,
            0.9 * val,
            false
          );
        }
        continue;
      }

      let ur = solidR;
      let ug = solidG;
      let ub = solidB;
      if (useSource) {
        const l255 = luma255(sr, sg, sb);
        const satBoost = 0.5 + 0.5 * smoothstep(0, 0.9, l255 / 255);
        ur = clampByte(l255 + 1.25 * (sr - l255)) * satBoost;
        ug = clampByte(l255 + 1.25 * (sg - l255)) * satBoost;
        ub = clampByte(l255 + 1.25 * (sb - l255)) * satBoost;
      }

      const l2 = lum * lum;
      const coreR = ur + (255 - ur) * l2 * 0.7;
      const coreG = ug + (255 - ug) * l2 * 0.7;
      const coreB = ub + (255 - ub) * l2 * 0.7;
      const haloR = half * (0.9 + 2.2 * glowAmt) * (0.55 + 0.45 * lum);

      paintRadial(cx, cy, haloR, [
        [0, coreR, coreG, coreB, 0.95 * lum],
        [0.28, ur, ug, ub, 0.72 * lum],
        [0.6, ur, ug, ub, 0.28 * lum * (0.4 + glowAmt)],
        [1, ur, ug, ub, 0]
      ]);

      if (ledType === 'square') {
        const t = half * (0.34 + 0.46 * lum);
        paintRect(cx - t, cy - t, 2 * t, 2 * t, coreR, coreG, coreB, 0.85 * lum, false);
      } else if (ledType === 'bulb') {
        const rad = half * (0.42 + 0.48 * lum);
        paintDisc(cx, cy, rad, coreR, coreG, coreB, 0.8 * lum, false);
        paintRadial(cx - 0.28 * rad, cy - 0.3 * rad, Math.max(0.5, 0.38 * rad), [
          [0, 255, 255, 255, 0.85 * lum],
          [1, 255, 255, 255, 0]
        ]);
      } else {
        const rad = half * (0.3 + 0.5 * lum);
        paintDisc(cx, cy, rad, coreR, coreG, coreB, 0.85 * lum, false);
      }
    }
  }

  for (let i = 0; i < w * h; i++) {
    data[i * 4] = clampByte(acc[i * 3]);
    data[i * 4 + 1] = clampByte(acc[i * 3 + 1]);
    data[i * 4 + 2] = clampByte(acc[i * 3 + 2]);
  }
}

export const ledMatrixPanelEffect: EffectDescriptor<LedMatrixPanelParams> = {
  id: 'led_matrix_panel',
  name: 'LED Matrix',
  category: 'crt',
  description: 'Additive multi-stop LED diode array with unlit housings, bloom halos, glass bulb speculars, and RGB stripe subpixels',
  defaultParams: {
    ledScale: 45,
    ledGlow: 60,
    ledType: 'round',
    ledColorMode: 'solid',
    ledColor: '#ff7a18',
    ledBg: '#000000',
    ledBrightness: 100
  },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    { id: 'ledScale', label: 'LED Pitch', type: 'range', min: 10, max: 100, step: 1, defaultValue: 45 },
    { id: 'ledGlow', label: 'Bloom Halo', type: 'range', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    {
      id: 'ledType',
      label: 'Diode Type',
      type: 'select',
      defaultValue: 'round',
      options: [
        { value: 'round', label: 'Round Diode' },
        { value: 'square', label: 'Square SMDs' },
        { value: 'bulb', label: 'Glass Bulbs' },
        { value: 'stripe', label: 'RGB Phosphor Stripes' }
      ]
    },
    {
      id: 'ledColorMode',
      label: 'Color Mode',
      type: 'select',
      defaultValue: 'solid',
      options: [
        { value: 'solid', label: 'Monochrome LED' },
        { value: 'source', label: 'Source Color' }
      ]
    },
    { id: 'ledColor', label: 'LED Color', type: 'color', defaultValue: '#ff7a18' },
    { id: 'ledBg', label: 'Panel Backplate', type: 'color', defaultValue: '#000000' },
    { id: 'ledBrightness', label: 'Drive Brightness', type: 'range', min: 20, max: 200, step: 5, defaultValue: 100, unit: '%' }
  ],
  apply: (data, width, height, params) => applyLedMatrixPanel(data, width, height, params)
};
