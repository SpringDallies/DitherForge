// Verbatim GlyphForge Distortion Shader (SPEC.md Shader #01 `14oy7epej0wf_.js`)
import type { EffectDescriptor } from '../types';
import { PI, TAU, clampByte, gfSampleBilinearPx } from '../glyphforgeMath';

export type DistortMode = 'twirl' | 'pinch' | 'spherize' | 'ripple' | 'zigzag' | 'polar' | 'shear';

export interface SwirlDistortParams {
  mode: DistortMode;
  amount: number;
  radius: number;
  waves: number;
}

export function applySwirlDistort(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  params: SwirlDistortParams
): void {
  const src = new Uint8ClampedArray(data);
  const mode: DistortMode = params.mode || 'twirl';
  const amount = Math.max(-100, Math.min(100, Number(params.amount ?? 55))) / 100;
  const radFrac = Math.max(0.1, Math.min(1.0, Number(params.radius ?? 0.6)));
  const waves = Math.max(1, Math.min(12, Number(params.waves ?? 4)));

  const cx = w * 0.5;
  const cy = h * 0.5;
  const R = Math.max(1, Math.min(w, h) * 0.5 * radFrac);
  const tmpRgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sx = x;
      let sy = y;

      if (mode === 'pinch' || mode === 'spherize') {
        const dx = x - cx;
        const dy = y - cy;
        const rp = Math.hypot(dx, dy);
        const r = rp / R;
        if (r < 1.0 && rp >= 1e-3) {
          const e = mode === 'pinch' ? 1.0 + amount : 1.0 - amount * 0.7;
          const mult = (Math.pow(r, e) * R) / rp;
          sx = cx + dx * mult;
          sy = cy + dy * mult;
        }
      } else if (mode === 'twirl') {
        const dx = x - cx;
        const dy = y - cy;
        const rp = Math.hypot(dx, dy);
        const r = rp / R;
        if (r < 1.0) {
          const ang = Math.atan2(dy, dx) - amount * 3.0 * (1.0 - r);
          sx = cx + rp * Math.cos(ang);
          sy = cy + rp * Math.sin(ang);
        }
      } else if (mode === 'ripple') {
        const amp = amount * Math.min(w, h) * 0.04;
        const freq = (waves * TAU) / Math.max(1, Math.min(w, h));
        sx = x + amp * Math.sin(y * freq);
        sy = y + amp * Math.sin(x * freq);
      } else if (mode === 'zigzag') {
        const dx = x - cx;
        const dy = y - cy;
        const rp = Math.hypot(dx, dy);
        const r = rp / R;
        if (rp >= 1e-3) {
          const amp = amount * R * 0.18;
          const f = (rp + amp * Math.sin(r * PI * waves)) / rp;
          sx = cx + dx * f;
          sy = cy + dy * f;
        }
      } else if (mode === 'polar') {
        const dx = x - cx;
        const dy = y - cy;
        const rr = Math.hypot(dx, dy) / R;
        const r = Math.min(1.0, rr);
        let ang = Math.atan2(dy, dx) + amount * PI;
        ang = ((ang + PI) % TAU + TAU) % TAU;
        sx = (ang / TAU) * (w - 1);
        sy = (1.0 - r) * (h - 1);
      } else {
        // shear
        const amp = amount * w * 0.25;
        const arg = (y / Math.max(1, h)) * TAU * (waves * 0.5);
        sx = x - amp * Math.sin(arg);
        sy = y;
      }

      gfSampleBilinearPx(
        src,
        w,
        h,
        Math.max(0, Math.min(w - 1.001, sx)),
        Math.max(0, Math.min(h - 1.001, sy)),
        tmpRgb
      );
      const idx = (row + x) * 4;
      data[idx] = clampByte(tmpRgb[0]);
      data[idx + 1] = clampByte(tmpRgb[1]);
      data[idx + 2] = clampByte(tmpRgb[2]);
    }
  }
}

export const swirlDistortEffect: EffectDescriptor<SwirlDistortParams> = {
  id: 'swirl_distort',
  name: 'Radial Distort',
  category: 'glitch',
  description: 'Verbatim GlyphForge warp shader (Twirl, Pinch, Spherize, Ripple, ZigZag, Polar, Shear)',
  defaultParams: { mode: 'twirl', amount: 55, radius: 0.6, waves: 4 },
  defaultOpacity: 1.0,
  defaultBlendMode: 'normal',
  paramsMeta: [
    {
      id: 'mode',
      label: 'Warp Mode',
      type: 'select',
      defaultValue: 'twirl',
      options: [
        { value: 'twirl', label: 'Twirl' },
        { value: 'pinch', label: 'Pinch' },
        { value: 'spherize', label: 'Spherize' },
        { value: 'ripple', label: 'Ripple' },
        { value: 'zigzag', label: 'ZigZag' },
        { value: 'polar', label: 'Polar' },
        { value: 'shear', label: 'Shear' }
      ]
    },
    { id: 'amount', label: 'Warp Amount', type: 'range', min: -100, max: 100, step: 2, defaultValue: 55, unit: '%' },
    { id: 'radius', label: 'Effect Radius', type: 'range', min: 0.1, max: 1.0, step: 0.02, defaultValue: 0.6 },
    { id: 'waves', label: 'Wave / Cycles', type: 'range', min: 1, max: 12, step: 1, defaultValue: 4 }
  ],
  apply: (data, width, height, params) => applySwirlDistort(data, width, height, params)
};
