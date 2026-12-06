// Low & Mid Preview Quality Scaling Helpers
// Scales pixel-space dither parameters & post-effect sizes (unit === 'px') by previewScale
// so Low (0.25x) and Mid (0.5x) proxy renders match 1x Full Export proportions without mutating store state.

import { getEffectDescriptor } from '../effects';
import type { EffectItem } from '../effects/types';

const PIXEL_ALGO_PARAM_KEYS: Array<{ key: string; min: number }> = [
  { key: 'cellSize', min: 2 },
  { key: 'dotSize', min: 1 },
  { key: 'blockSize', min: 2 },
  { key: 'checkersSize', min: 2 },
  { key: 'lineSpacing', min: 2 },
  { key: 'period', min: 2 },
  { key: 'inkThickness', min: 1 },
  { key: 'orbSize', min: 1 },
  { key: 'orbOffset', min: 1 },
  { key: 'dotScale', min: 0.25 },
];

export function scaleAlgoParamsForPreview(
  algorithmId: string,
  params: Record<string, any> | undefined,
  previewScale: number
): Record<string, any> {
  if (!params || !Number.isFinite(previewScale) || previewScale <= 0 || previewScale >= 0.999) {
    return params || {};
  }

  const next: Record<string, any> = { ...params };
  const normId = (algorithmId || '').replace(/_/g, '-');

  // Shape Shifter pixel cellSize & per-band widths
  if (next.shapeShifterConfig && typeof next.shapeShifterConfig === 'object') {
    const cfg = next.shapeShifterConfig;
    next.shapeShifterConfig = {
      ...cfg,
      cellSize: Math.max(2, Math.round(Number(cfg.cellSize ?? 12) * previewScale)),
      bands: Array.isArray(cfg.bands)
        ? cfg.bands.map((b: any) => ({
            ...b,
            width: Math.max(1, Math.round(Number(b?.width ?? 16) * previewScale)),
          }))
        : cfg.bands,
    };
  }

  // Pattern scale
  if (typeof next.scale === 'number' && Number.isFinite(next.scale)) {
    if (normId.startsWith('medieval-') || normId.startsWith('gf-')) {
      next.scale = Math.max(0.5, Number((next.scale * previewScale).toFixed(2)));
    } else if (next.scale > 1) {
      next.scale = Math.max(1, Number((next.scale * previewScale).toFixed(2)));
    }
  }

  for (const { key, min } of PIXEL_ALGO_PARAM_KEYS) {
    const val = next[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > min) {
      if (min >= 1) {
        next[key] = Math.max(min, Math.round(val * previewScale));
      } else {
        next[key] = Math.max(min, Number((val * previewScale).toFixed(2)));
      }
    }
  }

  return next;
}

export function scaleEffectsForPreview<T extends EffectItem | Record<string, any>>(
  effects: T[] | undefined,
  previewScale: number
): T[] {
  if (!Array.isArray(effects) || effects.length === 0) return effects || [];
  if (!Number.isFinite(previewScale) || previewScale <= 0 || previewScale >= 0.999) {
    return effects;
  }

  return effects.map((eff) => {
    if (!eff || !(eff as any).enabled || !(eff as any).params) return eff;
    const effId = (eff as any).type || (eff as any).id;
    const desc = getEffectDescriptor(effId);
    if (!desc || !Array.isArray(desc.paramsMeta)) return eff;

    let changed = false;
    const nextParams: Record<string, any> = { ...(eff as any).params };
    for (const meta of desc.paramsMeta) {
      if (meta.unit !== 'px' || (meta.type !== 'range' && meta.type !== 'number')) continue;
      const cur = nextParams[meta.id];
      if (typeof cur !== 'number' || !Number.isFinite(cur) || cur <= 0) continue;
      const minBound = meta.min !== undefined ? Math.min(meta.min, cur) : 0;
      const scaled = cur * previewScale;
      const step = meta.step ?? 1;
      const quantized =
        step >= 1
          ? Math.round(scaled)
          : Math.round(scaled / step) * step;
      const clamped = Math.max(minBound, meta.max !== undefined ? Math.min(meta.max, quantized) : quantized);
      const cleanVal = step >= 1 ? clamped : Number(clamped.toFixed(4));
      if (cleanVal !== cur) {
        nextParams[meta.id] = cleanVal;
        changed = true;
      }
    }

    return changed ? { ...eff, params: nextParams } : eff;
  });
}
