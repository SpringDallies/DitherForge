import type React from 'react';
import { downsampleAreaGamma } from './areaDownsample';

export type ViewportZoomMode = 'smooth' | 'dynamic' | 'fixed' | 'hybrid' | 'simple';
export type ViewportZoomAnchor = 'auto' | 'cursor' | 'center';
export type ViewportPixelHandling = 'auto' | 'nearest' | 'bilinear' | 'bicubic' | 'area';

export const VIEWPORT_ZOOM_MODES: Array<{
  id: ViewportZoomMode;
  label: string;
}> = [
  { id: 'smooth', label: 'Smooth' },
  { id: 'dynamic', label: 'Dynamic' },
  { id: 'fixed', label: 'Fixed' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'simple', label: 'Simple' },
];

export const VIEWPORT_ZOOM_ANCHORS: Array<{
  id: ViewportZoomAnchor;
  label: string;
}> = [
  { id: 'auto', label: 'Auto (Per Mode)' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'center', label: 'Center' },
];

export const VIEWPORT_PIXEL_HANDLINGS: Array<{
  id: ViewportPixelHandling;
  label: string;
}> = [
  { id: 'area', label: 'Area Averaging' },
  { id: 'auto', label: 'Auto (Smart)' },
  { id: 'nearest', label: 'Nearest Neighbor' },
  { id: 'bilinear', label: 'Bilinear' },
  { id: 'bicubic', label: 'Bicubic (Catmull-Rom)' },
];

export const FIXED_ZOOM_STOPS = [
  10, 15, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400, 600, 800, 1200, 1600, 2400, 3200,
] as const;

export const MIN_VIEWPORT_ZOOM = 10;
export const MAX_VIEWPORT_ZOOM = 3200;

export function clampViewportZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 100;
  return Math.max(MIN_VIEWPORT_ZOOM, Math.min(MAX_VIEWPORT_ZOOM, Math.round(zoom)));
}

export function clampZoomSpeed(speed: unknown): number {
  const n = typeof speed === 'number' ? speed : 1;
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.5, Math.min(2.0, n));
}

export function clampZoomSmoothing(smoothing: unknown): number {
  const n = typeof smoothing === 'number' ? smoothing : 1;
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.3, Math.min(2.0, n));
}

export function normalizeViewportZoomMode(mode: unknown): ViewportZoomMode {
  if (
    mode === 'smooth' ||
    mode === 'dynamic' ||
    mode === 'fixed' ||
    mode === 'hybrid' ||
    mode === 'simple'
  ) {
    return mode;
  }
  return 'smooth';
}

export function normalizeViewportZoomAnchor(anchor: unknown): ViewportZoomAnchor {
  if (anchor === 'cursor' || anchor === 'center' || anchor === 'auto') {
    return anchor;
  }
  return 'auto';
}

export function normalizeViewportPixelHandling(handling: unknown): ViewportPixelHandling {
  if (
    handling === 'area' ||
    handling === 'auto' ||
    handling === 'nearest' ||
    handling === 'bilinear' ||
    handling === 'bicubic'
  ) {
    return handling;
  }
  return 'area';
}

function stepFixedStop(currentZoom: number, direction: 1 | -1, stepCount = 1): number {
  let z = clampViewportZoom(currentZoom);
  const steps = Math.max(1, Math.round(stepCount));
  for (let s = 0; s < steps; s++) {
    if (direction > 0) {
      let found = MAX_VIEWPORT_ZOOM;
      for (let i = 0; i < FIXED_ZOOM_STOPS.length; i++) {
        if (FIXED_ZOOM_STOPS[i] > z) {
          found = FIXED_ZOOM_STOPS[i];
          break;
        }
      }
      z = found;
    } else {
      let found = MIN_VIEWPORT_ZOOM;
      for (let i = FIXED_ZOOM_STOPS.length - 1; i >= 0; i--) {
        if (FIXED_ZOOM_STOPS[i] < z) {
          found = FIXED_ZOOM_STOPS[i];
          break;
        }
      }
      z = found;
    }
  }
  return z;
}

export interface ViewportZoomConfig {
  speed?: number;
  anchorOverride?: ViewportZoomAnchor;
}

export interface WheelZoomComputation {
  newZoom: number;
  anchor: 'cursor' | 'center';
  eased: boolean;
}

function resolveAnchor(mode: ViewportZoomMode, anchorOverride?: ViewportZoomAnchor): 'cursor' | 'center' {
  if (anchorOverride === 'cursor') return 'cursor';
  if (anchorOverride === 'center') return 'center';
  return mode === 'simple' ? 'center' : 'cursor';
}

/**
 * Computes the next zoom level and anchoring behavior for a wheel event
 * according to the active ViewportZoomMode and configuration.
 */
export function computeWheelZoom(
  currentZoom: number,
  deltaY: number,
  mode: ViewportZoomMode,
  config: ViewportZoomConfig = {}
): WheelZoomComputation {
  const z = clampViewportZoom(currentZoom);
  const speed = clampZoomSpeed(config.speed);
  const anchor = resolveAnchor(mode, config.anchorOverride);

  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return { newZoom: z, anchor, eased: mode === 'smooth' };
  }

  const direction: 1 | -1 = deltaY < 0 ? 1 : -1;

  switch (mode) {
    case 'fixed': {
      const steps = speed >= 1.75 ? 2 : 1;
      return {
        newZoom: stepFixedStop(z, direction, steps),
        anchor,
        eased: false,
      };
    }

    case 'simple': {
      const linearStep = Math.max(2, Math.round(10 * speed));
      const next = clampViewportZoom(z + direction * linearStep);
      return {
        newZoom: next,
        anchor,
        eased: false,
      };
    }

    case 'hybrid': {
      let next: number;
      if (z < 100 || (z === 100 && direction < 0)) {
        const factor = direction > 0 ? 1 + 0.12 * speed : 1 / (1 + 0.12 * speed);
        next = clampViewportZoom(z * factor);
        if (direction > 0 && next >= 93 && next <= 107) {
          next = 100;
        }
      } else {
        const baseStep = z >= 400 ? 100 : z >= 200 ? 50 : 25;
        const step = Math.max(10, Math.round(baseStep * speed));
        if (direction > 0) {
          next = clampViewportZoom(Math.floor(z / step) * step + step);
        } else {
          const prev = Math.ceil(z / step) * step - step;
          next = clampViewportZoom(prev < 100 ? 100 : prev);
        }
      }
      if (next === z) {
        next = clampViewportZoom(z + direction);
      }
      return {
        newZoom: next,
        anchor,
        eased: false,
      };
    }

    case 'dynamic': {
      const clampedDelta = Math.max(-240, Math.min(240, deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022 * speed);
      let next = clampViewportZoom(z * factor);
      if (next === z) {
        next = clampViewportZoom(z + direction);
      }
      return {
        newZoom: next,
        anchor,
        eased: false,
      };
    }

    case 'smooth':
    default: {
      const clampedDelta = Math.max(-240, Math.min(240, deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022 * speed);
      let next = clampViewportZoom(z * factor);
      if (next === z) {
        next = clampViewportZoom(z + direction);
      }
      return {
        newZoom: next,
        anchor,
        eased: true,
      };
    }
  }
}

/**
 * Computes the next zoom level for discrete +/- buttons and Ctrl+=/Ctrl+- shortcuts.
 */
export function computeStepZoom(
  currentZoom: number,
  direction: 1 | -1,
  mode: ViewportZoomMode,
  config: ViewportZoomConfig = {}
): number {
  const z = clampViewportZoom(currentZoom);
  const speed = clampZoomSpeed(config.speed);

  switch (mode) {
    case 'fixed':
      return stepFixedStop(z, direction, speed >= 1.75 ? 2 : 1);
    case 'simple': {
      const linearStep = Math.max(2, Math.round(10 * speed));
      return clampViewportZoom(z + direction * linearStep);
    }
    case 'hybrid': {
      if (z < 100 || (z === 100 && direction < 0)) {
        const next = clampViewportZoom(z + direction * Math.round(15 * speed));
        return direction > 0 && next >= 93 && next <= 107 ? 100 : next;
      }
      const baseStep = z >= 400 ? 100 : z >= 200 ? 50 : 25;
      const step = Math.max(10, Math.round(baseStep * speed));
      return clampViewportZoom(
        direction > 0 ? Math.floor(z / step) * step + step : Math.max(100, Math.ceil(z / step) * step - step)
      );
    }
    case 'dynamic':
    case 'smooth':
    default: {
      const factor = direction > 0 ? 1 + 0.2 * speed : 1 / (1 + 0.2 * speed);
      const next = clampViewportZoom(z * factor);
      return next === z ? clampViewportZoom(z + direction) : next;
    }
  }
}

/**
 * Resolves natural CSS imageRendering for the viewport canvas
 * based on the user's ViewportPixelHandling setting.
 */
export function resolveViewportCanvasStyle(
  pixelHandling: ViewportPixelHandling,
  highQualityZoom: boolean,
  zoom: number,
  isAscii: boolean
): {
  imageRendering: React.CSSProperties['imageRendering'];
  smoothDownscale: boolean;
} {
  switch (pixelHandling) {
    case 'nearest':
      return { imageRendering: 'pixelated', smoothDownscale: false };
    case 'bilinear':
    case 'bicubic':
      return { imageRendering: 'auto', smoothDownscale: true };
    case 'area':
      return {
        imageRendering: zoom < 100 || isAscii ? 'auto' : 'pixelated',
        smoothDownscale: zoom < 100,
      };
    case 'auto':
    default: {
      const smoothDownscale = highQualityZoom && zoom < 100;
      return {
        imageRendering: smoothDownscale || isAscii ? 'auto' : 'pixelated',
        smoothDownscale,
      };
    }
  }
}

/**
 * Bilinear 2x2 image resampling.
 */
export function resampleBilinear(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  if (dstW === srcW && dstH === srcH) return srcData;
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;

    for (let x = 0; x < dstW; x++) {
      const sx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const di = (y * dstW + x) * 4;
      out[di] = Math.round(srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11);
      out[di + 1] = Math.round(srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11);
      out[di + 2] = Math.round(srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11);
      out[di + 3] = Math.round(srcData[i00 + 3] * w00 + srcData[i10 + 3] * w10 + srcData[i01 + 3] * w01 + srcData[i11 + 3] * w11);
    }
  }
  return out;
}

function catmullRomWeight(t: number): number {
  const a = Math.abs(t);
  if (a <= 1) return 1.5 * a * a * a - 2.5 * a * a + 1;
  if (a < 2) return -0.5 * a * a * a + 2.5 * a * a - 4 * a + 2;
  return 0;
}

/**
 * Bicubic (Catmull-Rom 4x4) image resampling.
 */
export function resampleBicubic(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  if (dstW === srcW && dstH === srcH) return srcData;
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const iy = Math.floor(sy);
    const fy = sy - iy;
    const wy = [
      catmullRomWeight(fy + 1),
      catmullRomWeight(fy),
      catmullRomWeight(fy - 1),
      catmullRomWeight(fy - 2),
    ];

    for (let x = 0; x < dstW; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      const ix = Math.floor(sx);
      const fx = sx - ix;
      const wx = [
        catmullRomWeight(fx + 1),
        catmullRomWeight(fx),
        catmullRomWeight(fx - 1),
        catmullRomWeight(fx - 2),
      ];

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let ky = 0; ky < 4; ky++) {
        const py = Math.max(0, Math.min(srcH - 1, iy - 1 + ky));
        const rowOffset = py * srcW;
        const wky = wy[ky];
        for (let kx = 0; kx < 4; kx++) {
          const px = Math.max(0, Math.min(srcW - 1, ix - 1 + kx));
          const w = wky * wx[kx];
          const si = (rowOffset + px) * 4;
          r += srcData[si] * w;
          g += srcData[si + 1] * w;
          b += srcData[si + 2] * w;
          a += srcData[si + 3] * w;
        }
      }
      const di = (y * dstW + x) * 4;
      out[di] = Math.max(0, Math.min(255, Math.round(r)));
      out[di + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[di + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out[di + 3] = Math.max(0, Math.min(255, Math.round(a)));
    }
  }
  return out;
}

// Reusable scratch buffers for zero-GC area downsampling during rapid zoom
let areaMipScratchA: Uint8ClampedArray | null = null;
let areaMipScratchB: Uint8ClampedArray | null = null;
let areaOutScratch: Uint8ClampedArray | null = null;

function ensureScratch(buf: Uint8ClampedArray | null, needed: number): Uint8ClampedArray {
  if (!buf || buf.length < needed) {
    return new Uint8ClampedArray(needed);
  }
  return buf.subarray(0, needed);
}

/**
 * Fast gamma-correct area downsampler with 2x mipmap pre-reduction and reusable scratch buffers
 * so rapid zoom-in / zoom-out never stalls or allocates per-frame heap memory.
 */
function fastAreaDownsample(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  let curData = srcData;
  let curW = srcW;
  let curH = srcH;
  let toggle = false;

  // Step down by 2x while source is >= 2.5x larger than destination
  while (curW >= dstW * 2.5 && curH >= dstH * 2.5 && curW > 4 && curH > 4) {
    const nextW = Math.max(dstW, curW >> 1);
    const nextH = Math.max(dstH, curH >> 1);
    const needed = nextW * nextH * 4;
    const scratch = toggle
      ? (areaMipScratchB = ensureScratch(areaMipScratchB, needed))
      : (areaMipScratchA = ensureScratch(areaMipScratchA, needed));
    downsampleAreaGamma(curData, curW, curH, nextW, nextH, scratch);
    curData = scratch;
    curW = nextW;
    curH = nextH;
    toggle = !toggle;
  }

  const outNeeded = dstW * dstH * 4;
  areaOutScratch = ensureScratch(areaOutScratch, outNeeded);
  downsampleAreaGamma(curData, curW, curH, dstW, dstH, areaOutScratch);
  return areaOutScratch;
}

/**
 * Resamples an ImageData buffer for viewport display according to the active
 * pixel handling algorithm, capped to keep interactive rendering fast.
 */
export function resampleViewportImageData(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  zoom: number,
  dpr: number,
  pixelHandling: ViewportPixelHandling,
  highQualityZoom: boolean
): { data: Uint8ClampedArray; width: number; height: number } {
  if (
    srcW <= 0 ||
    srcH <= 0 ||
    srcData.length < srcW * srcH * 4 ||
    zoom >= 100 && (pixelHandling === 'area' || pixelHandling === 'auto' || pixelHandling === 'nearest') ||
    pixelHandling === 'nearest' ||
    (pixelHandling === 'auto' && !highQualityZoom)
  ) {
    return { data: srcData, width: srcW, height: srcH };
  }

  const maxBackingDim = 1600;
  const rawScale = (zoom / 100) * Math.max(1, dpr);
  const cappedScale = Math.min(rawScale, maxBackingDim / Math.max(srcW, srcH, 1));
  const dstW = Math.max(1, Math.round(srcW * cappedScale));
  const dstH = Math.max(1, Math.round(srcH * cappedScale));

  if (dstW === srcW && dstH === srcH) {
    return { data: srcData, width: srcW, height: srcH };
  }

  if (pixelHandling === 'area' || (pixelHandling === 'auto' && dstW < srcW)) {
    if (dstW < srcW && dstH < srcH) {
      return {
        data: fastAreaDownsample(srcData, srcW, srcH, dstW, dstH),
        width: dstW,
        height: dstH,
      };
    }
    return { data: srcData, width: srcW, height: srcH };
  }

  if (pixelHandling === 'bilinear') {
    return {
      data: resampleBilinear(srcData, srcW, srcH, dstW, dstH),
      width: dstW,
      height: dstH,
    };
  }

  if (pixelHandling === 'bicubic') {
    return {
      data: resampleBicubic(srcData, srcW, srcH, dstW, dstH),
      width: dstW,
      height: dstH,
    };
  }

  return { data: srcData, width: srcW, height: srcH };
}

export function requestViewportZoomTo(zoom: number, panX?: number, panY?: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('ditherforge_viewport_zoom_to', {
      detail: { zoom: clampViewportZoom(zoom), panX, panY },
    })
  );
}
