// @ts-ignore
import { GifEncoder } from './gifEncoder.ts';
// Import frozen dither engine UNCHANGED via allowJs
// @ts-ignore
import { applyDitherAlgorithm } from '../dither-engine/algorithms.js';
import { isLegacyAlgorithm, applyLegacyAlgorithm } from '../algorithms/legacy';
import { isGlyphForgeAlgorithm, applyGlyphForgeAlgorithm } from '../algorithms/glyphforge';
import { isCustomAlgorithm, applyCustomAlgorithm } from '../algorithms/custom';
import { applyEffectPipeline } from '../effects';
// @ts-ignore
import { BUILTIN_PALETTES } from '../dither-engine/palettes.js';
import { findAppPaletteById } from './customPalettes';
// @ts-ignore
import { applyTweaksFast, rotateHueHsvBuffer, rotateHueHsvPixel } from './fastTweaks.ts';
import { useAppStore } from '../state/useAppStore';
import { ffmpegService } from '../services/ffmpegService';
import { invoke } from '@tauri-apps/api/core';
import {
  DEFAULT_ASCII_SETTINGS,
  renderAsciiFrame,
  renderAsciiVectorToCanvas,
  usesCustomAsciiRasterizer,
  type AsciiGridFrame,
  type AsciiSettings,
  type GlyphAtlasData
} from '../ascii';
import { buildAtlasForAsciiSettings } from '../ascii/workerAtlasSync';
import { ASCII_RENDER_EFFECT_ID, effectParamsToAsciiSettings } from '../effects/texture/asciiRender';
import {
  createExportWorkerPool,
  type ExportProgressPhase,
  type ExportWorkerPool,
} from '../workers/exportWorkerPool';
import {
  createWebCodecsEncodeSession,
  WebCodecsSequentialVideoExtractor,
  type VideoContainerFormat,
} from './webCodecsVideo';

export type { ExportProgressPhase };

export interface ExportGifOptions {
  onProgress?: (
    progress: number,
    frameIndex: number,
    totalFrames: number,
    phase?: ExportProgressPhase
  ) => void;
  scale?: number;
  signal?: AbortSignal;
  useGlobalPalette?: boolean;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Export cancelled');
    err.name = 'AbortError';
    throw err;
  }
}

function applyEasing(t: number, mode: string): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (mode) {
    case 'easeIn':
      return clamped * clamped;
    case 'easeOut':
      return 1 - (1 - clamped) * (1 - clamped);
    case 'easeInOut':
      return clamped < 0.5 ? 2 * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
    case 'pulse':
      return Math.sin(clamped * Math.PI);
    case 'step':
      return clamped < 0.5 ? 0 : 1;
    default:
      return clamped;
  }
}

// Reusable scratch buffer for separable box blur in export pass
let exportBlurScratch: Uint8ClampedArray | null = null;

/**
 * O(1)-per-pixel Sliding-Window Separable Box Blur + Denoise + Highlight pass on RGBA buffer.
 * Preserves exact boundary clamping and rounding behavior of the original implementation
 * while avoiding per-frame allocations and O(r) inner-loop overhead.
 */
export function applyExtendedAdjustments(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  blurRadius: number,
  denoiseStrength: number,
  highlightAmount: number,
  scratchBuffer?: Uint8ClampedArray | null
): void {
  // 1. Highlight adjustment (targets bright luminances smoothly)
  if (highlightAmount !== 0) {
    const hFactor = (highlightAmount / 100) * 90;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const weight = lum * lum;
      const delta = hFactor * weight;
      data[i] = Math.max(0, Math.min(255, r + delta));
      data[i + 1] = Math.max(0, Math.min(255, g + delta));
      data[i + 2] = Math.max(0, Math.min(255, b + delta));
    }
  }

  // 2. Separable Box Blur + Denoise smoothing (O(1) sliding window per pixel)
  const totalBlur = Math.round(blurRadius + (denoiseStrength / 100) * 3);
  if (totalBlur < 1 || width <= 0 || height <= 0) return;

  const rad = Math.min(20, totalBlur);
  let temp: Uint8ClampedArray;
  if (scratchBuffer && scratchBuffer.length === data.length) {
    temp = scratchBuffer;
  } else {
    if (!exportBlurScratch || exportBlurScratch.length !== data.length) {
      exportBlurScratch = new Uint8ClampedArray(data.length);
    }
    temp = exportBlurScratch;
  }
  const blend = blurRadius > 0 ? 1.0 : Math.min(0.85, denoiseStrength / 100);

  // Horizontal pass with sliding window: reads from `data`, writes into `temp`
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;

    const initX1 = Math.min(width - 1, rad);
    for (let k = 0; k <= initX1; k++) {
      const idx = rowOff + k * 4;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      count++;
    }

    for (let x = 0; x < width; x++) {
      const outIdx = rowOff + x * 4;
      temp[outIdx] = rSum / count;
      temp[outIdx + 1] = gSum / count;
      temp[outIdx + 2] = bSum / count;
      temp[outIdx + 3] = data[outIdx + 3];

      const removeX = x - rad;
      if (removeX >= 0) {
        const remIdx = rowOff + removeX * 4;
        rSum -= data[remIdx];
        gSum -= data[remIdx + 1];
        bSum -= data[remIdx + 2];
        count--;
      }
      const addX = x + rad + 1;
      if (addX < width) {
        const addIdx = rowOff + addX * 4;
        rSum += data[addIdx];
        gSum += data[addIdx + 1];
        bSum += data[addIdx + 2];
        count++;
      }
    }
  }

  // Vertical pass with sliding window: reads from `temp`, blends into `data`
  const stride = width * 4;
  const invBlend = 1 - blend;
  for (let x = 0; x < width; x++) {
    const colOff = x * 4;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;

    const initY1 = Math.min(height - 1, rad);
    for (let k = 0; k <= initY1; k++) {
      const idx = k * stride + colOff;
      rSum += temp[idx];
      gSum += temp[idx + 1];
      bSum += temp[idx + 2];
      count++;
    }

    for (let y = 0; y < height; y++) {
      const outIdx = y * stride + colOff;
      const br = rSum / count;
      const bg = gSum / count;
      const bb = bSum / count;
      data[outIdx] = data[outIdx] * invBlend + br * blend;
      data[outIdx + 1] = data[outIdx + 1] * invBlend + bg * blend;
      data[outIdx + 2] = data[outIdx + 2] * invBlend + bb * blend;

      const removeY = y - rad;
      if (removeY >= 0) {
        const remIdx = removeY * stride + colOff;
        rSum -= temp[remIdx];
        gSum -= temp[remIdx + 1];
        bSum -= temp[remIdx + 2];
        count--;
      }
      const addY = y + rad + 1;
      if (addY < height) {
        const addIdx = addY * stride + colOff;
        rSum += temp[addIdx];
        gSum += temp[addIdx + 1];
        bSum += temp[addIdx + 2];
        count++;
      }
    }
  }
}

interface AdjustmentCacheHooks {
  getCachedAdjusted: (sig: string) => Uint8ClampedArray | null;
  setCachedAdjusted: (sig: string, buf: Uint8ClampedArray) => void;
}

export interface AsciiGridOutputRef {
  grid: AsciiGridFrame | null;
}

let exportAsciiOutScratch: Uint8ClampedArray | null = null;

/**
 * Evaluates all animation tracks at timestamp `t` and renders the dithered + post-processed
 * frame into `workBuffer` / `frameImageData`.
 */
interface EvaluatedFrameConfig {
  renderMode: string;
  algorithmId: string;
  isDedicatedAscii: boolean;
  customCharsets: any[];
  effBrightness: number;
  effContrast: number;
  effSaturation: number;
  effHue: number;
  effGamma: number;
  effBlur: number;
  effDenoise: number;
  effHighlight: number;
  effDepth: number;
  effAlgoParams: Record<string, any>;
  effEffects: any[];
  effAsciiSettings: AsciiSettings;
  animatedNoiseActive: boolean;
  slicedPalette: number[][];
  resolvedFps: number;
}

function evaluateFrameConfigAtTime(storeState: any, t: number): EvaluatedFrameConfig {
  const {
    renderMode = 'dither',
    asciiSettings = DEFAULT_ASCII_SETTINGS,
    customCharsets = [],
    animationTracks = [],
    brightness = 0,
    contrast = 0,
    saturation = 0,
    hue = 0,
    gamma = 1.0,
    blur = 0,
    denoise = 0,
    highlight = 0,
    depth = 8,
    workingPalette,
    previewPaletteId,
    savedPalettes = [],
    paletteDepth,
    algorithmId = 'floyd-steinberg',
    algoParams = {},
    currentParams,
    effects = []
  } = storeState;

  const isDedicatedAscii =
    renderMode === 'ascii' ||
    (typeof algorithmId === 'string' && algorithmId.startsWith('ascii-'));

  const resolvedBaseParams =
    currentParams && Object.keys(currentParams).length > 0
      ? currentParams
      : algoParams[algorithmId] || {};

  let effBrightness = brightness;
  let effContrast = contrast;
  let effSaturation = saturation;
  let effHue = hue;
  let effGamma = gamma;
  let effBlur = blur;
  let effDenoise = denoise;
  let effHighlight = highlight;
  let effDepth = depth;
  let effPaletteDepth = paletteDepth;
  let effPaletteHueShift = 0;
  let effPaletteCycle = 0;

  const effAlgoParams: Record<string, any> = {
    ...resolvedBaseParams,
    ...(storeState.colorMatching ? { colorMatching: storeState.colorMatching } : {}),
  };
  const effEffects = effects.map((e: any) => ({ ...e, params: { ...e.params } }));
  let animatedNoiseActive = false;

  const effAsciiSettings: AsciiSettings = isDedicatedAscii
    ? {
        ...DEFAULT_ASCII_SETTINGS,
        ...asciiSettings,
        injectedChars: Array.isArray(asciiSettings?.injectedChars)
          ? asciiSettings.injectedChars.slice()
          : [],
        algoParams: asciiSettings?.algoParams ? { ...asciiSettings.algoParams } : {},
        asciiEffects: Array.isArray(asciiSettings?.asciiEffects)
          ? asciiSettings.asciiEffects.map((e: any) => ({ ...e, params: { ...e.params } }))
          : [],
      }
    : asciiSettings;

  if (storeState.appMode === 'animation' || storeState.appMode === undefined) {
    for (const track of animationTracks) {
      if (!track.category || !track.property) continue;
      if (t >= track.startTime && t <= track.endTime) {
        const span = Math.max(0.001, track.endTime - track.startTime);
        const rawProgress = (t - track.startTime) / span;
        const eased = applyEasing(rawProgress, track.easing);
        const val = track.fromValue + (track.toValue - track.fromValue) * eased;

        if (track.category === 'adjustments') {
          if (track.property === 'brightness') effBrightness = val;
          else if (track.property === 'contrast') effContrast = val;
          else if (track.property === 'saturation') effSaturation = val;
          else if (track.property === 'hue') effHue = val;
          else if (track.property === 'gamma') effGamma = val;
          else if (track.property === 'blur') effBlur = val;
          else if (track.property === 'denoise') effDenoise = val;
          else if (track.property === 'highlight') effHighlight = val;
          else if (track.property === 'depth') effDepth = Math.round(val);
        } else if (track.category === 'style') {
          if (isDedicatedAscii && track.property.startsWith('ascii.')) {
            const propKey = track.property.slice('ascii.'.length);
            if (
              propKey === 'characterDepth' ||
              propKey === 'characterOffset' ||
              propKey === 'cellWidth' ||
              propKey === 'cellHeight' ||
              propKey === 'cellSpacing'
            ) {
              (effAsciiSettings as any)[propKey] = Math.round(val);
            } else if (propKey in effAsciiSettings) {
              (effAsciiSettings as any)[propKey] = val;
            }
          } else if (track.property === 'depth') {
            effDepth = Math.round(val);
          } else {
            effAlgoParams[track.property] = val;
            if (
              track.property === 'noiseAmount' ||
              track.property === 'noise' ||
              track.property === 'randomVal'
            ) {
              effAlgoParams.noiseAmount = val;
              effAlgoParams.noise = val;
              effAlgoParams.randomVal = val;
              animatedNoiseActive = true;
            }
          }
        } else if (track.category === 'effects') {
          const [effectId, paramKey] = track.property.split('.');
          const targetEffect = effEffects.find((e: any) => e.id === effectId);
          if (targetEffect && paramKey) {
            targetEffect.enabled = true;
            targetEffect.params[paramKey] = val;
          }
        } else if (track.category === 'palette') {
          if (track.property === 'paletteDepth') effPaletteDepth = Math.max(2, Math.round(val));
          else if (track.property === 'paletteHueShift') effPaletteHueShift = val;
          else if (track.property === 'paletteCycle') effPaletteCycle = Math.round(val);
        }
      }
    }
  }

  let basePalette: number[][];
  if (previewPaletteId) {
    const previewPal = findAppPaletteById(previewPaletteId, savedPalettes);
    basePalette = previewPal ? previewPal.colors : workingPalette;
  } else {
    basePalette =
      workingPalette && workingPalette.length > 0 ? workingPalette : BUILTIN_PALETTES[0].colors;
  }

  let slicedPalette = basePalette.slice(
    0,
    Math.max(2, Math.min(effPaletteDepth || basePalette.length, basePalette.length))
  );
  if (effPaletteCycle !== 0 && slicedPalette.length > 1) {
    const shift =
      ((effPaletteCycle % slicedPalette.length) + slicedPalette.length) % slicedPalette.length;
    slicedPalette = [...slicedPalette.slice(shift), ...slicedPalette.slice(0, shift)];
  }
  if (effPaletteHueShift !== 0) {
    slicedPalette = slicedPalette.map((c: any) => {
      const [nr, ng, nb] = rotateHueHsvPixel(c[0], c[1], c[2], effPaletteHueShift);
      return [nr, ng, nb, c[3] ?? 255];
    });
  }

  return {
    renderMode,
    algorithmId,
    isDedicatedAscii,
    customCharsets,
    effBrightness,
    effContrast,
    effSaturation,
    effHue,
    effGamma,
    effBlur,
    effDenoise,
    effHighlight,
    effDepth,
    effAlgoParams,
    effEffects,
    effAsciiSettings,
    animatedNoiseActive,
    slicedPalette,
    resolvedFps: storeState.fps || 30,
  };
}

function applyPreAdjustmentsAndNoise(
  cfg: EvaluatedFrameConfig,
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  frameIdx: number,
  targetBuffer: Uint8ClampedArray,
  cacheHooks?: AdjustmentCacheHooks,
  isStaticSource = true,
  allowWorkerTweaks = false
): { tweaksAppliedOnMain: boolean } {
  const byteLen = width * height * 4;
  const adjustmentsSig = isStaticSource
    ? `${cfg.effBrightness.toFixed(3)}:${cfg.effContrast.toFixed(3)}:${cfg.effSaturation.toFixed(3)}:${cfg.effHue.toFixed(3)}:${cfg.effGamma.toFixed(3)}:${cfg.effBlur.toFixed(3)}:${cfg.effDenoise.toFixed(3)}:${cfg.effHighlight.toFixed(3)}`
    : '';

  const cachedAdjusted =
    isStaticSource && cacheHooks ? cacheHooks.getCachedAdjusted(adjustmentsSig) : null;

  const activeNoiseVal = Number(cfg.effAlgoParams.noiseAmount ?? cfg.effAlgoParams.noise ?? 0);
  const needsNoise =
    !cfg.isDedicatedAscii && (cfg.animatedNoiseActive || activeNoiseVal > 0) && activeNoiseVal > 0;
  const needsExtAdj = cfg.effBlur > 0 || cfg.effDenoise > 0 || cfg.effHighlight !== 0;

  let tweaksAppliedOnMain = true;
  if (cachedAdjusted) {
    targetBuffer.set(cachedAdjusted);
  } else {
    targetBuffer.set(basePixels);
    if (!allowWorkerTweaks || isStaticSource || needsExtAdj || needsNoise) {
      applyTweaksFast(targetBuffer, width, height, {
        brightness: cfg.effBrightness / 100,
        contrast: cfg.effContrast / 100,
        saturation: cfg.effSaturation / 100,
        gamma: cfg.effGamma,
        hue: cfg.effHue,
      });
      if (needsExtAdj) {
        applyExtendedAdjustments(
          targetBuffer,
          width,
          height,
          cfg.effBlur,
          cfg.effDenoise,
          cfg.effHighlight
        );
      }
      if (isStaticSource && cacheHooks) {
        cacheHooks.setCachedAdjusted(adjustmentsSig, targetBuffer);
      }
    } else {
      tweaksAppliedOnMain = false;
    }
  }

  if (needsNoise) {
    const seedOffset = cfg.animatedNoiseActive ? frameIdx * 1337 : 42;
    const amp = activeNoiseVal * 110;
    for (let i = 0; i < byteLen; i += 4) {
      const hash = Math.sin((i >> 2) * 12.9898 + seedOffset) * 43758.5453;
      const n = (hash - Math.floor(hash) - 0.5) * amp;
      targetBuffer[i] = Math.max(0, Math.min(255, targetBuffer[i] + n));
      targetBuffer[i + 1] = Math.max(0, Math.min(255, targetBuffer[i + 1] + n));
      targetBuffer[i + 2] = Math.max(0, Math.min(255, targetBuffer[i + 2] + n));
    }
  }

  return { tweaksAppliedOnMain };
}

export function renderDeterministicAnimationFrame(
  storeState: any,
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  t: number,
  frameIdx: number,
  workBuffer: Uint8ClampedArray,
  frameImageData: ImageData,
  cacheHooks?: AdjustmentCacheHooks,
  isStaticSource = true,
  outGridRef?: AsciiGridOutputRef
): void {
  const cfg = evaluateFrameConfigAtTime(storeState, t);
  const {
    algorithmId,
    isDedicatedAscii,
    customCharsets,
    effDepth,
    effAlgoParams,
    effEffects,
    effAsciiSettings,
    animatedNoiseActive,
    slicedPalette,
    resolvedFps,
  } = cfg;

  const byteLen = width * height * 4;
  applyPreAdjustmentsAndNoise(
    cfg,
    basePixels,
    width,
    height,
    frameIdx,
    workBuffer,
    cacheHooks,
    isStaticSource,
    false
  );

  if (isDedicatedAscii) {
    const dedicatedAtlas = buildAtlasForAsciiSettings(
      effAsciiSettings,
      width,
      height,
      customCharsets
    );
    if (!exportAsciiOutScratch || exportAsciiOutScratch.length !== byteLen) {
      exportAsciiOutScratch = new Uint8ClampedArray(byteLen);
    }
    const asciiRes = renderAsciiFrame(
      workBuffer,
      effAsciiSettings,
      {
        width,
        height,
        frameIndex: frameIdx,
        time: t,
        fps: resolvedFps,
        palette: slicedPalette,
        previewScale: 1,
        isExport: true,
        atlas: dedicatedAtlas,
        customCharsets
      },
      exportAsciiOutScratch
    );
    frameImageData.data.set(exportAsciiOutScratch);
    if (outGridRef) {
      outGridRef.grid = asciiRes.grid;
    }
  } else {
    if (outGridRef) {
      outGridRef.grid = null;
    }
    const effNoise = effAlgoParams.noiseAmount ?? effAlgoParams.noise ?? 0;
    const mappedControls = {
      ...effAlgoParams,
      bleed: effAlgoParams.bleed ?? (effAlgoParams.bleedFraction ?? 0) / 100,
      smoothing: effAlgoParams.smoothing ?? effAlgoParams.smoothingFactor ?? effAlgoParams.smoothness,
      scale: effAlgoParams.scale ?? 1.0,
      noise: effNoise,
      noiseAmount: effNoise,
      randomVal: effNoise
    };

    if (frameImageData.data !== workBuffer) {
      frameImageData.data.set(workBuffer);
    }

    if (isGlyphForgeAlgorithm(algorithmId)) {
      const gfOut = applyGlyphForgeAlgorithm(
        width,
        height,
        frameImageData.data,
        slicedPalette,
        algorithmId,
        {
          ...mappedControls,
          threshold: effAlgoParams.threshold ?? 0.5,
          scale: mappedControls.scale,
          noiseAmount: effNoise,
          temporalSeed: animatedNoiseActive ? frameIdx : 0
        }
      );
      frameImageData.data.set(gfOut);
    } else if (isCustomAlgorithm(algorithmId)) {
      const saOut = applyCustomAlgorithm(
        width,
        height,
        frameImageData.data,
        slicedPalette,
        algorithmId,
        {
          ...mappedControls,
          threshold: effAlgoParams.threshold ?? 0.5,
          scale: mappedControls.scale,
          noiseAmount: effNoise
        }
      );
      frameImageData.data.set(saOut);
    } else if (isLegacyAlgorithm(algorithmId)) {
      const legacyOut = applyLegacyAlgorithm(
        width,
        height,
        frameImageData.data,
        slicedPalette,
        algorithmId,
        {
          ...mappedControls,
          threshold: effAlgoParams.threshold ?? 0.5,
          scale: mappedControls.scale,
          diffusionStrength: effAlgoParams.diffusionStrength ?? 1.0,
          noiseAmount: effNoise,
          depth: effDepth,
          temporalSeed: animatedNoiseActive ? frameIdx : 0,
          serpentine: effAlgoParams.serpentine ?? false
        }
      );
      frameImageData.data.set(legacyOut);
    } else {
      applyDitherAlgorithm(frameImageData, {
        algorithmId,
        palette: slicedPalette,
        ...mappedControls,
        controls: mappedControls,
        threshold: effAlgoParams.threshold ?? 0.5,
        scale: mappedControls.scale,
        bleed: mappedControls.bleed,
        smoothing: mappedControls.smoothing,
        diffusionStrength: effAlgoParams.diffusionStrength ?? 1.0,
        serpentine: effAlgoParams.serpentine ?? false,
        noiseAmount: effNoise,
        noise: effNoise,
        depth: effDepth,
        temporalSeed: animatedNoiseActive ? frameIdx : 0,
        offsetX: effAlgoParams.offsetX ?? 0,
        offsetY: effAlgoParams.offsetY ?? 0
      });
    }
  }

  const asciiAtlases: Record<string, GlyphAtlasData> = {};
  const asciiEffectAtlasKeys: Record<string, string> = {};
  for (let i = 0; i < effEffects.length; i++) {
    const item = effEffects[i];
    if (!item || !item.enabled) continue;
    const effId = item.type || item.id;
    if (effId !== ASCII_RENDER_EFFECT_ID && effId !== 'asciiRender') continue;
    const effSettings = effectParamsToAsciiSettings(item.params);
    const effAtlas = buildAtlasForAsciiSettings(effSettings, width, height, customCharsets);
    asciiAtlases[effAtlas.key] = effAtlas;
    asciiEffectAtlasKeys[item.id || ASCII_RENDER_EFFECT_ID] = effAtlas.key;
  }

  applyEffectPipeline(frameImageData, effEffects, {
    frameIndex: frameIdx,
    time: t,
    fps: resolvedFps,
    palette: slicedPalette,
    asciiAtlases,
    asciiEffectAtlasKeys,
    customCharsets
  });
}

// Reusable offscreen canvas & buffers for full-resolution exports
let exportOffscreenCanvas: HTMLCanvasElement | null = null;
let exportSourceCanvas: HTMLCanvasElement | null = null;
let exportWorkBuffer: Uint8ClampedArray | null = null;
let exportFrameImageData: ImageData | null = null;

/**
 * Renders the active frame at 100% native full resolution into an offscreen canvas.
 * This ensures that regardless of viewport previewQuality ('low' or 'mid'),
 * exports, SVGs, character grids, and clipboard copies always reflect full resolution.
 */
export function renderFullResolutionExportCanvas(storeState: any): HTMLCanvasElement | null {
  const sourceImageData = storeState.sourceImageData;
  if (!sourceImageData) return null;

  const width = sourceImageData.width;
  const height = sourceImageData.height;
  const byteLen = width * height * 4;

  if (!exportOffscreenCanvas) {
    exportOffscreenCanvas = document.createElement('canvas');
  }
  if (exportOffscreenCanvas.width !== width || exportOffscreenCanvas.height !== height) {
    exportOffscreenCanvas.width = width;
    exportOffscreenCanvas.height = height;
  }
  const ctx = exportOffscreenCanvas.getContext('2d');
  if (!ctx) return null;

  if (!exportSourceCanvas) {
    exportSourceCanvas = document.createElement('canvas');
  }
  if (exportSourceCanvas.width !== width || exportSourceCanvas.height !== height) {
    exportSourceCanvas.width = width;
    exportSourceCanvas.height = height;
  }
  const srcCtx = exportSourceCanvas.getContext('2d');

  if (!exportWorkBuffer || exportWorkBuffer.length !== byteLen) {
    exportWorkBuffer = new Uint8ClampedArray(byteLen);
  }
  if (
    !exportFrameImageData ||
    exportFrameImageData.width !== width ||
    exportFrameImageData.height !== height
  ) {
    exportFrameImageData = new ImageData(exportWorkBuffer as any, width, height);
  }

  let basePixels = sourceImageData.data;
  if (srcCtx) {
    srcCtx.putImageData(sourceImageData, 0, 0);
  }
  if (storeState.sourceVideoUrl) {
    const vid = document.querySelector('video') as HTMLVideoElement | null;
    if (vid && vid.readyState >= 2) {
      if (srcCtx) {
        srcCtx.drawImage(vid, 0, 0, width, height);
      }
      ctx.drawImage(vid, 0, 0, width, height);
      basePixels = ctx.getImageData(0, 0, width, height).data;
    }
  }

  const t = storeState.currentTime || 0;
  const frameIdx = Math.round(t * (storeState.fps || 30));

  const isAscii =
    storeState.renderMode === 'ascii' ||
    (typeof storeState.algorithmId === 'string' && storeState.algorithmId.startsWith('ascii-'));
  const outGridRef: AsciiGridOutputRef = { grid: null };

  renderDeterministicAnimationFrame(
    storeState,
    basePixels,
    width,
    height,
    t,
    frameIdx,
    exportWorkBuffer,
    exportFrameImageData,
    undefined,
    !storeState.sourceVideoUrl,
    outGridRef
  );

  const exportAsciiAlgo = storeState.algorithmId?.startsWith('ascii-')
    ? storeState.algorithmId
    : (storeState.asciiSettings?.algorithmId || DEFAULT_ASCII_SETTINGS.algorithmId);
  if (isAscii && outGridRef.grid && !usesCustomAsciiRasterizer(exportAsciiAlgo)) {
    renderAsciiVectorToCanvas(
      outGridRef.grid,
      storeState.asciiSettings || DEFAULT_ASCII_SETTINGS,
      exportOffscreenCanvas,
      1,
      exportSourceCanvas,
      undefined,
      storeState.effects,
      { frameIndex: frameIdx, time: t, fps: storeState.fps || 30 }
    );
  } else {
    ctx.clearRect(0, 0, width, height);
    ctx.putImageData(exportFrameImageData, 0, 0);
  }
  return exportOffscreenCanvas;
}

const VIDEO_SEEK_TIMEOUT_MS = 5000;
const VIDEO_READY_AFTER_SEEK_TIMEOUT_MS = 1000;

async function extractVideoFramePixelsAtTime(
  sourceVideoUrl: string,
  targetTimeSec: number,
  width: number,
  height: number,
  fallbackDuration: number,
  playbackMode?: string
): Promise<Uint8ClampedArray> {
  if (typeof document === 'undefined') {
    throw new Error('Cannot extract video frame without a DOM document.');
  }

  const offscreenVid = document.createElement('video');
  offscreenVid.muted = true;
  offscreenVid.playsInline = true;
  offscreenVid.crossOrigin = 'anonymous';
  offscreenVid.preload = 'auto';

  const extractCanvas = document.createElement('canvas');
  extractCanvas.width = width;
  extractCanvas.height = height;

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        offscreenVid.removeEventListener('loadeddata', onReady);
        offscreenVid.removeEventListener('canplay', onReady);
        offscreenVid.removeEventListener('error', onError);
        clearTimeout(timer);
      };
      const onReady = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Failed to load video for ASCII text export.'));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Timed out waiting for video data during ASCII text export.'));
      }, VIDEO_SEEK_TIMEOUT_MS);

      offscreenVid.addEventListener('loadeddata', onReady);
      offscreenVid.addEventListener('canplay', onReady);
      offscreenVid.addEventListener('error', onError);
      offscreenVid.src = sourceVideoUrl;
      if (offscreenVid.readyState >= 2) {
        onReady();
      }
    });

    const rawDur =
      Number.isFinite(offscreenVid.duration) && offscreenVid.duration > 0
        ? offscreenVid.duration
        : Math.max(0.001, fallbackDuration || 1);
    const clampedT = Math.max(0, Number.isFinite(targetTimeSec) ? targetTimeSec : 0);
    const targetVidTime =
      playbackMode === 'looped'
        ? clampedT % rawDur
        : clampedT >= rawDur
        ? Math.max(0, rawDur - 0.001)
        : clampedT;

    if (Math.abs(offscreenVid.currentTime - targetVidTime) > 0.002) {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          offscreenVid.removeEventListener('seeked', onSeeked);
          offscreenVid.removeEventListener('error', onError);
          clearTimeout(timer);
        };
        const onSeeked = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        };
        const onError = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(`Failed to seek video to ${targetVidTime.toFixed(3)}s.`));
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(`Timed out seeking video to ${targetVidTime.toFixed(3)}s.`));
        }, VIDEO_SEEK_TIMEOUT_MS);

        offscreenVid.addEventListener('seeked', onSeeked);
        offscreenVid.addEventListener('error', onError);
        offscreenVid.currentTime = targetVidTime;
      });
    }

    // WebKitGTK safety: require decoded frame data (readyState >= 2) after seeked fires.
    // Never continue extraction if readiness times out without a decoded frame.
    if (offscreenVid.readyState < 2) {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          offscreenVid.removeEventListener('canplay', onReady);
          offscreenVid.removeEventListener('loadeddata', onReady);
          offscreenVid.removeEventListener('error', onError);
          clearTimeout(timer);
        };
        const onReady = () => {
          if (settled || offscreenVid.readyState < 2) return;
          settled = true;
          cleanup();
          resolve();
        };
        const onError = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(
            new Error(
              `Video error while waiting for decoded frame readiness at ${targetVidTime.toFixed(3)}s.`
            )
          );
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          if (offscreenVid.readyState >= 2) {
            resolve();
            return;
          }
          reject(
            new Error(
              `Timed out waiting for decoded video frame readiness at ${targetVidTime.toFixed(3)}s (readyState=${offscreenVid.readyState}).`
            )
          );
        }, VIDEO_READY_AFTER_SEEK_TIMEOUT_MS);

        offscreenVid.addEventListener('canplay', onReady);
        offscreenVid.addEventListener('loadeddata', onReady);
        offscreenVid.addEventListener('error', onError);
        if (offscreenVid.readyState >= 2) {
          onReady();
        }
      });
    }

    if (offscreenVid.readyState < 2) {
      throw new Error(
        `Decoded video frame is not ready for extraction at ${targetVidTime.toFixed(3)}s (readyState=${offscreenVid.readyState}).`
      );
    }

    const extractCtx = extractCanvas.getContext('2d', { willReadFrequently: true });
    if (!extractCtx) {
      throw new Error('Failed to create 2D context for video frame extraction.');
    }
    extractCtx.clearRect(0, 0, width, height);
    extractCtx.drawImage(offscreenVid, 0, 0, width, height);
    return extractCtx.getImageData(0, 0, width, height).data;
  } finally {
    offscreenVid.pause();
    offscreenVid.src = '';
    try {
      offscreenVid.load();
    } catch {}
    extractCanvas.width = 0;
    extractCanvas.height = 0;
  }
}

export async function renderFullResolutionAsciiGrid(
  storeState: any
): Promise<AsciiGridFrame | null> {
  const isAscii = storeState.renderMode === 'ascii' || (typeof storeState.algorithmId === 'string' && storeState.algorithmId.startsWith('ascii-'));
  if (!isAscii) return null;
  const sourceImageData = storeState.sourceImageData;
  if (!sourceImageData) return null;

  const width = sourceImageData.width;
  const height = sourceImageData.height;
  const byteLen = width * height * 4;
  const t = storeState.currentTime || 0;
  const frameIdx = Math.round(t * (storeState.fps || 30));

  let basePixels: Uint8ClampedArray = sourceImageData.data;
  let isStaticSource = true;
  if (storeState.sourceVideoUrl) {
    basePixels = await extractVideoFramePixelsAtTime(
      storeState.sourceVideoUrl,
      t,
      width,
      height,
      storeState.duration || 1,
      storeState.videoPlaybackMode
    );
    isStaticSource = false;
  }

  if (!exportWorkBuffer || exportWorkBuffer.length !== byteLen) {
    exportWorkBuffer = new Uint8ClampedArray(byteLen);
  }
  const frameImageData: ImageData =
    typeof ImageData !== 'undefined'
      ? new ImageData(exportWorkBuffer as any, width, height)
      : ({ width, height, data: exportWorkBuffer } as ImageData);
  const outGridRef: AsciiGridOutputRef = { grid: null };

  renderDeterministicAnimationFrame(
    storeState,
    basePixels,
    width,
    height,
    t,
    frameIdx,
    exportWorkBuffer,
    frameImageData,
    undefined,
    isStaticSource,
    outGridRef
  );

  return outGridRef.grid;
}


/**
 * Returns a canvas guaranteed to contain the full-resolution, pristine dithered frame.
 * If the visible viewport canvas is already running at 100% full quality without
 * split-view or original-view active, it can be safely reused.
 * Otherwise, it renders offscreen at native dimensions.
 */
export function getExportCanvas(): HTMLCanvasElement | null {
  const state = useAppStore.getState();
  const sourceImageData = state.sourceImageData;
  if (!sourceImageData) return null;

  const viewportCanvas =
    (document.getElementById('mainViewportCanvas') as HTMLCanvasElement) ||
    (document.querySelector('canvas.preview-canvas') as HTMLCanvasElement);

  if (
    state.previewQuality === 'full' &&
    !state.showBeforeAfter &&
    !state.isOriginalView &&
    viewportCanvas &&
    viewportCanvas.width === sourceImageData.width &&
    viewportCanvas.height === sourceImageData.height
  ) {
    return viewportCanvas;
  }

  return renderFullResolutionExportCanvas(state);
}

/**
 * Direct offscreen deterministic frame rendering and GIF89a encoding.
 * Crucial guarantee: The visible preview canvas is NEVER captured or played.
 * The user's timeline playhead is NEVER altered.
 * All frames are evaluated analytically from timeline keyframes and rendered
 * into isolated memory buffers, then passed directly into GifEncoder.
 */
interface VideoSourceExtractorHandle {
  isStatic: boolean;
  getFrame: (tSec: number, signal?: AbortSignal) => Promise<Uint8ClampedArray>;
  dispose: () => void;
}

async function openVideoSourceExtractor(
  sourceVideoUrl: string | null | undefined,
  staticData: Uint8ClampedArray,
  width: number,
  height: number,
  fallbackDuration: number,
  playbackMode: string | undefined
): Promise<VideoSourceExtractorHandle> {
  if (!sourceVideoUrl) {
    return {
      isStatic: true,
      getFrame: async () => staticData,
      dispose: () => {},
    };
  }

  // Fast path: WebCodecs VideoDecoder sequential pass (zero <video>.currentTime seek stalls)
  const webCodecsExt = await WebCodecsSequentialVideoExtractor.tryCreate(
    sourceVideoUrl,
    width,
    height
  );
  if (webCodecsExt) {
    const vidDur = webCodecsExt.videoDuration || fallbackDuration || 1;
    return {
      isStatic: false,
      getFrame: async (tSec: number, signal?: AbortSignal) => {
        const targetVidTime =
          playbackMode === 'looped'
            ? tSec % vidDur
            : tSec >= vidDur
            ? Math.max(0, vidDur - 0.001)
            : tSec;
        return webCodecsExt.extractFrameAtTime(targetVidTime, signal);
      },
      dispose: () => webCodecsExt.dispose(),
    };
  }

  // Graceful fallback: persistent offscreen <video>
  const offscreenVid = document.createElement('video');
  offscreenVid.src = sourceVideoUrl;
  offscreenVid.muted = true;
  offscreenVid.playsInline = true;
  offscreenVid.crossOrigin = 'anonymous';
  offscreenVid.preload = 'auto';
  await new Promise<void>((resolve) => {
    const onReady = () => {
      offscreenVid.removeEventListener('loadeddata', onReady);
      offscreenVid.removeEventListener('error', onReady);
      resolve();
    };
    if (offscreenVid.readyState >= 2) {
      resolve();
    } else {
      offscreenVid.addEventListener('loadeddata', onReady);
      offscreenVid.addEventListener('error', onReady);
    }
  });
  const vidExtractCanvas = document.createElement('canvas');
  vidExtractCanvas.width = width;
  vidExtractCanvas.height = height;
  const vidExtractCtx = vidExtractCanvas.getContext('2d', { willReadFrequently: true });
  if (!vidExtractCtx) {
    throw new Error('Failed to create 2D video extraction context');
  }

  return {
    isStatic: false,
    getFrame: async (tSec: number, signal?: AbortSignal) => {
      throwIfAborted(signal);
      const vidDur = offscreenVid.duration || fallbackDuration || 1;
      const targetVidTime =
        playbackMode === 'looped'
          ? tSec % vidDur
          : tSec >= vidDur
          ? Math.max(0, vidDur - 0.001)
          : tSec;
      await seekExportVideoToTime(offscreenVid, targetVidTime);
      throwIfAborted(signal);
      vidExtractCtx.clearRect(0, 0, width, height);
      vidExtractCtx.drawImage(offscreenVid, 0, 0, width, height);
      return vidExtractCtx.getImageData(0, 0, width, height).data;
    },
    dispose: () => {
      offscreenVid.pause();
      offscreenVid.src = '';
      try {
        offscreenVid.load();
      } catch {}
      vidExtractCanvas.width = 0;
      vidExtractCanvas.height = 0;
    },
  };
}

function createThrottledProgress(
  onProgress?: (
    progress: number,
    frameIndex: number,
    totalFrames: number,
    phase?: ExportProgressPhase
  ) => void
) {
  let lastEmitMs = 0;
  let maxFrameSeen = 0;
  let lockedPhase: ExportProgressPhase = 'decoding';
  let ditheringDone = false;

  const phaseRank: Record<ExportProgressPhase, number> = {
    decoding: 0,
    dithering: 1,
    encoding: 2,
  };

  return (
    phase: ExportProgressPhase,
    frameIndex: number,
    totalFrames: number,
    force = false
  ) => {
    if (!onProgress) return;

    // Never flicker phase or frame count backwards during interleaved parallel dither/encode batches.
    // Stay in 'dithering' while frames are still being dithered; advance to 'encoding' once dithering
    // reaches totalFrames (or when forced at finalization).
    if (phase === 'dithering' && frameIndex >= totalFrames) {
      ditheringDone = true;
    }

    let effectivePhase = phase;
    if (phase === 'encoding' && !ditheringDone && !(force && frameIndex >= totalFrames)) {
      effectivePhase = lockedPhase === 'decoding' ? 'dithering' : lockedPhase;
    }
    if (phaseRank[effectivePhase] < phaseRank[lockedPhase]) {
      effectivePhase = lockedPhase;
    } else {
      lockedPhase = effectivePhase;
    }

    const safeFrame = Math.min(totalFrames, Math.max(maxFrameSeen, frameIndex));
    maxFrameSeen = safeFrame;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (force || safeFrame >= totalFrames || now - lastEmitMs >= 66) {
      lastEmitMs = now;
      const pct = totalFrames > 0 ? Math.min(1, safeFrame / totalFrames) : 1;
      onProgress(pct, safeFrame, totalFrames, effectivePhase);
    }
  };
}

function createStaticCacheHooks(): AdjustmentCacheHooks {
  let cachedAdjustedBuffer: Uint8ClampedArray | null = null;
  let lastAdjustmentsSig = '';
  return {
    getCachedAdjusted: (sig: string) =>
      lastAdjustmentsSig === sig && cachedAdjustedBuffer ? cachedAdjustedBuffer : null,
    setCachedAdjusted: (sig: string, buf: Uint8ClampedArray) => {
      if (!cachedAdjustedBuffer || cachedAdjustedBuffer.length !== buf.length) {
        cachedAdjustedBuffer = new Uint8ClampedArray(buf.length);
      }
      cachedAdjustedBuffer.set(buf);
      lastAdjustmentsSig = sig;
    },
  };
}

async function processFrameIntoWorkerBuffer(
  pool: ExportWorkerPool,
  storeState: any,
  basePixels: Uint8ClampedArray,
  width: number,
  height: number,
  t: number,
  frameIdx: number,
  cacheHooks: AdjustmentCacheHooks,
  isStaticSource: boolean,
  pinToSingleWorker: boolean,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const cfg = evaluateFrameConfigAtTime(storeState, t);
  const byteLen = width * height * 4;
  const sendBuf = new Uint8ClampedArray(byteLen);

  const { tweaksAppliedOnMain } = applyPreAdjustmentsAndNoise(
    cfg,
    basePixels,
    width,
    height,
    frameIdx,
    sendBuf,
    cacheHooks,
    isStaticSource,
    true
  );

  const activeNoiseVal = Number(cfg.effAlgoParams.noiseAmount ?? cfg.effAlgoParams.noise ?? 0);
  const temporal = storeState.temporal;
  const response = await pool.processFrame(
    {
      buffer: sendBuf.buffer,
      width,
      height,
      tweaks: {
        brightness: cfg.effBrightness / 100,
        contrast: cfg.effContrast / 100,
        saturation: cfg.effSaturation / 100,
        gamma: cfg.effGamma,
        hue: cfg.effHue,
      },
      algorithmId: cfg.algorithmId,
      palette: cfg.slicedPalette,
      params: {
        ...cfg.effAlgoParams,
        depth: cfg.effDepth,
        noiseAmount: activeNoiseVal,
        noise: activeNoiseVal,
        randomVal: activeNoiseVal,
        temporalSeed: cfg.animatedNoiseActive ? frameIdx : 0,
      },
      effects: cfg.effEffects,
      temporal: temporal
        ? { ...temporal, frameIndex: frameIdx }
        : {
            patternId: 'none',
            intensity: 0,
            speed: 1,
            frameIndex: frameIdx,
            isPlaying: true,
          },
      renderMode: cfg.renderMode === 'ascii' ? 'ascii' : 'dither',
      asciiSettings: cfg.effAsciiSettings,
      customCharsets: cfg.customCharsets,
      frameIndex: frameIdx,
      time: t,
      fps: cfg.resolvedFps,
      previewScale: 1,
      isExport: true,
      skipTweaks: tweaksAppliedOnMain,
    },
    { signal, pinToSingleWorker }
  );

  return response.buffer!;
}

export async function exportAnimatedGif(
  storeState: any,
  options: ExportGifOptions = {}
): Promise<Uint8Array> {
  const {
    sourceImageData,
    sourceVideoUrl,
    videoPlaybackMode,
    duration = 5,
    fps = 30,
    playbackSpeed = 1,
    animationTracks = [],
    effects = [],
  } = storeState;

  if (!sourceImageData) {
    throw new Error('No active image loaded to export');
  }
  throwIfAborted(options.signal);

  const width = sourceImageData.width;
  const height = sourceImageData.height;
  const byteLen = width * height * 4;

  const targetFps = Math.min(30, Math.max(5, Math.round(fps || 20)));
  const delayCs = Math.max(2, Math.round(100 / targetFps));
  const delaySec = delayCs / 100;
  const delayMs = delayCs * 10;

  const speed = Math.max(0.1, Number(playbackSpeed) || 1);
  const timelineStep = delaySec * speed;
  const totalFrames = Math.max(1, Math.ceil(duration / timelineStep));

  const initCfg = evaluateFrameConfigAtTime(storeState, 0);
  const hasAnimatedPalette = Array.isArray(animationTracks)
    ? animationTracks.some(
        (tr: any) =>
          tr &&
          tr.category === 'palette' &&
          (tr.property === 'paletteHueShift' ||
            tr.property === 'paletteCycle' ||
            tr.property === 'paletteDepth')
      )
    : false;
  const hasFrameEcho = Array.isArray(effects)
    ? effects.some(
        (e: any) => e && e.enabled && (e.id === 'frame_echo' || e.type === 'frame_echo' || e.type === 'frameEcho')
      )
    : false;

  const globalPalette =
    options.useGlobalPalette !== false &&
    !hasAnimatedPalette &&
    !initCfg.isDedicatedAscii &&
    initCfg.slicedPalette.length >= 2 &&
    initCfg.slicedPalette.length <= 256
      ? initCfg.slicedPalette
      : undefined;

  const emitProgress = createThrottledProgress(options.onProgress);
  const cacheHooks = createStaticCacheHooks();
  const extractor = await openVideoSourceExtractor(
    sourceVideoUrl,
    sourceImageData.data,
    width,
    height,
    duration,
    videoPlaybackMode
  );

  if (typeof Worker !== 'undefined') {
    let pool: ExportWorkerPool | null = null;
    let gifWorker: Worker | null = null;
    try {
      gifWorker = new Worker(new URL('../workers/gifExport.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      gifWorker = null;
    }

    if (gifWorker) {
      pool = createExportWorkerPool(6, hasFrameEcho ? 1 : totalFrames);
      const signal = options.signal;

      const onAbort = () => {
        pool?.dispose();
        if (gifWorker) {
          try {
            gifWorker.postMessage({ type: 'abort' });
            gifWorker.terminate();
          } catch {}
        }
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        await new Promise<void>((resolve, reject) => {
          const onMsg = (ev: MessageEvent<any>) => {
            if (ev.data?.type === 'ready') {
              cleanup();
              resolve();
            } else if (ev.data?.type === 'error') {
              cleanup();
              reject(new Error(ev.data.error || 'GIF worker initialization failed'));
            }
          };
          const onErr = (ev: ErrorEvent) => {
            cleanup();
            reject(new Error(ev.message || 'GIF worker error'));
          };
          const cleanup = () => {
            gifWorker?.removeEventListener('message', onMsg);
            gifWorker?.removeEventListener('error', onErr);
          };
          gifWorker!.addEventListener('message', onMsg);
          gifWorker!.addEventListener('error', onErr);
          gifWorker!.postMessage({
            type: 'init',
            width,
            height,
            loopCount: 0,
            globalPalette,
          });
        });

        const gifDonePromise = new Promise<Uint8Array>((resolve, reject) => {
          const onMsg = (ev: MessageEvent<any>) => {
            const m = ev.data;
            if (!m) return;
            if (m.type === 'progress') {
              emitProgress('encoding', m.currentFrame, m.totalFrames, m.currentFrame >= m.totalFrames);
            } else if (m.type === 'done') {
              cleanup();
              resolve(new Uint8Array(m.buffer));
            } else if (m.type === 'error') {
              cleanup();
              reject(new Error(m.error || 'GIF encoding worker failed'));
            }
          };
          const onErr = (ev: ErrorEvent) => {
            cleanup();
            reject(new Error(ev.message || 'GIF worker failed'));
          };
          const onSigAbort = () => {
            cleanup();
            const err = new Error('Export cancelled');
            err.name = 'AbortError';
            reject(err);
          };
          const cleanup = () => {
            gifWorker?.removeEventListener('message', onMsg);
            gifWorker?.removeEventListener('error', onErr);
            signal?.removeEventListener('abort', onSigAbort);
          };
          gifWorker!.addEventListener('message', onMsg);
          gifWorker!.addEventListener('error', onErr);
          signal?.addEventListener('abort', onSigAbort, { once: true });
        });
        gifDonePromise.catch(() => {});

        const batchSize = hasFrameEcho ? 1 : Math.min(pool.maxConcurrency, 6);
        for (let start = 0; start < totalFrames; start += batchSize) {
          throwIfAborted(signal);
          const end = Math.min(totalFrames, start + batchSize);

          const batchPromises: Promise<ArrayBuffer>[] = [];
          for (let frameIdx = start; frameIdx < end; frameIdx++) {
            const t = Math.min(duration, frameIdx * timelineStep);
            if (!extractor.isStatic) {
              emitProgress('decoding', frameIdx + 1, totalFrames);
            }
            const basePixels = await extractor.getFrame(t, signal);
            throwIfAborted(signal);
            batchPromises.push(
              processFrameIntoWorkerBuffer(
                pool,
                storeState,
                basePixels,
                width,
                height,
                t,
                frameIdx,
                cacheHooks,
                extractor.isStatic,
                hasFrameEcho,
                signal
              )
            );
          }

          const batchBuffers = await Promise.all(batchPromises);
          throwIfAborted(signal);
          emitProgress('dithering', end, totalFrames);

          for (let b = 0; b < batchBuffers.length; b++) {
            const buf = batchBuffers[b];
            const fIdx = start + b;
            gifWorker.postMessage(
              {
                type: 'addFrame',
                frameIndex: fIdx,
                totalFrames,
                buffer: buf,
                options: {
                  delay: delayMs,
                  useGlobalPalette: Boolean(globalPalette),
                },
              },
              [buf]
            );
          }
        }

        throwIfAborted(signal);
        gifWorker.postMessage({ type: 'finish' });
        const gifBytes = await gifDonePromise;
        emitProgress('encoding', totalFrames, totalFrames, true);
        return gifBytes;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        pool?.dispose();
        extractor.dispose();
        try {
          gifWorker?.terminate();
        } catch {}
      }
    }
  }

  try {
    const encoder = new GifEncoder(width, height, 0, globalPalette);
    const workBuffer = new Uint8ClampedArray(byteLen);
    const frameImageData: any =
      typeof ImageData !== 'undefined'
        ? new ImageData(workBuffer, width, height)
        : { width, height, data: workBuffer };

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      throwIfAborted(options.signal);
      const t = Math.min(duration, frameIdx * timelineStep);
      const basePixels = await extractor.getFrame(t, options.signal);

      renderDeterministicAnimationFrame(
        storeState,
        basePixels,
        width,
        height,
        t,
        frameIdx,
        workBuffer,
        frameImageData,
        cacheHooks,
        extractor.isStatic
      );

      encoder.addFrame(workBuffer, {
        delay: delayMs,
        useGlobalPalette: Boolean(globalPalette),
      });

      emitProgress('encoding', frameIdx + 1, totalFrames, frameIdx === totalFrames - 1);

      if (frameIdx % 3 === 0 && totalFrames > 3) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    return encoder.finish();
  } finally {
    extractor.dispose();
  }
}

/**
 * Convenience helper to render offscreen and trigger browser file download.
 */
export async function downloadAnimatedGif(
  storeState: any,
  onProgress?: (
    progress: number,
    frameIndex: number,
    totalFrames: number,
    phase?: ExportProgressPhase
  ) => void,
  signalOrOptions?: AbortSignal | { signal?: AbortSignal; customFilename?: string }
): Promise<void> {
  const signal =
    signalOrOptions && 'aborted' in signalOrOptions
      ? (signalOrOptions as AbortSignal)
      : (signalOrOptions as { signal?: AbortSignal } | undefined)?.signal;
  const customName =
    signalOrOptions && !('aborted' in signalOrOptions)
      ? (signalOrOptions as { customFilename?: string }).customFilename
      : undefined;

  const bytes = await exportAnimatedGif(storeState, { onProgress, signal });
  throwIfAborted(signal);
  const rawName = customName || storeState.imageFileName || 'ditherforge_export';
  const baseName = rawName.replace(/\.[^/.]+$/, '');
  const blob = new Blob([bytes as any], { type: 'image/gif' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}_animated.gif`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}



async function seekExportVideoToTime(vid: HTMLVideoElement, targetVidTime: number): Promise<void> {
  if (Math.abs(vid.currentTime - targetVidTime) > 0.005) {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        vid.removeEventListener('seeked', onSeeked);
        vid.removeEventListener('error', onError);
        clearTimeout(timer);
      };
      const onSeeked = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Video seek failed at ${targetVidTime.toFixed(3)}s`));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Video seek timed out at ${targetVidTime.toFixed(3)}s`));
      }, VIDEO_SEEK_TIMEOUT_MS);

      vid.addEventListener('seeked', onSeeked);
      vid.addEventListener('error', onError);
      vid.currentTime = targetVidTime;
    });
  }

  if (vid.readyState < 2) {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        vid.removeEventListener('canplay', onReady);
        vid.removeEventListener('loadeddata', onReady);
        vid.removeEventListener('error', onError);
        clearTimeout(timer);
      };
      const onReady = () => {
        if (settled || vid.readyState < 2) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Video frame readiness error at ${targetVidTime.toFixed(3)}s`));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        if (vid.readyState >= 2) {
          resolve();
          return;
        }
        reject(new Error(`Timed out waiting for decoded video frame readiness at ${targetVidTime.toFixed(3)}s`));
      }, VIDEO_READY_AFTER_SEEK_TIMEOUT_MS);

      vid.addEventListener('canplay', onReady);
      vid.addEventListener('loadeddata', onReady);
      vid.addEventListener('error', onError);
    });
  }
}

/**
 * Native FFmpeg streaming video export (MP4 / WebM / MOV).
 * Streams rendered RGBA frames directly into an FFmpeg encoder process with bounded
 * single-frame memory, zero disk bloat, and full audio synchronization.
 */
export async function exportAnimatedVideoFfmpeg(
  storeState: any,
  format: 'mp4' | 'mov' | 'webm' = 'mp4',
  onProgress?: (
    progress: number,
    frameIndex: number,
    totalFrames: number,
    phase?: ExportProgressPhase
  ) => void,
  customFilename?: string,
  signal?: AbortSignal
): Promise<void> {
  const {
    sourceImageData,
    sourceVideoUrl,
    videoPlaybackMode,
    duration = 5,
    fps = 30,
    playbackSpeed = 1,
    imageFileName = 'ditherforge_export',
    effects = [],
  } = storeState;

  if (!sourceImageData) {
    throw new Error('No active image loaded to export');
  }
  throwIfAborted(signal);

  const width = sourceImageData.width;
  const height = sourceImageData.height;

  const targetFps = Math.min(60, Math.max(1, Math.round(fps || 30)));
  const frameWallSec = 1 / targetFps;
  const speed = Math.max(0.1, Number(playbackSpeed) || 1);
  const timelineStep = frameWallSec * speed;
  const totalFrames = Math.max(1, Math.ceil(duration / timelineStep));

  const ext = format.toLowerCase();
  const rawName = customFilename || imageFileName || 'ditherforge_export';
  const baseName = rawName.replace(/\.[^/.]+$/, '');
  const timestamp = Date.now();
  const tempPath = `df_export_${timestamp}.${ext}`;

  const extractor = await openVideoSourceExtractor(
    sourceVideoUrl,
    sourceImageData.data,
    width,
    height,
    duration,
    videoPlaybackMode
  );

  const sessionId = await ffmpegService.startStream(
    tempPath,
    ext,
    width,
    height,
    targetFps,
    Boolean(sourceVideoUrl)
  );

  const hasFrameEcho = Array.isArray(effects)
    ? effects.some(
        (e: any) =>
          e && e.enabled && (e.id === 'frame_echo' || e.type === 'frame_echo' || e.type === 'frameEcho')
      )
    : false;
  const pool = createExportWorkerPool(6, hasFrameEcho ? 1 : totalFrames);
  const cacheHooks = createStaticCacheHooks();
  const emitProgress = createThrottledProgress(onProgress);

  const onAbort = () => {
    pool.dispose();
    ffmpegService.cancelStream(sessionId).catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const batchSize = hasFrameEcho ? 1 : Math.min(pool.maxConcurrency, 6);
    for (let start = 0; start < totalFrames; start += batchSize) {
      throwIfAborted(signal);
      const end = Math.min(totalFrames, start + batchSize);

      const batchPromises: Promise<ArrayBuffer>[] = [];
      for (let frameIdx = start; frameIdx < end; frameIdx++) {
        const t = Math.min(duration, frameIdx * timelineStep);
        if (!extractor.isStatic) {
          emitProgress('decoding', frameIdx + 1, totalFrames);
        }
        const basePixels = await extractor.getFrame(t, signal);
        throwIfAborted(signal);
        batchPromises.push(
          processFrameIntoWorkerBuffer(
            pool,
            storeState,
            basePixels,
            width,
            height,
            t,
            frameIdx,
            cacheHooks,
            extractor.isStatic,
            hasFrameEcho,
            signal
          )
        );
      }

      const results = await Promise.all(batchPromises);
      throwIfAborted(signal);
      emitProgress('dithering', end, totalFrames);

      for (let b = 0; b < results.length; b++) {
        throwIfAborted(signal);
        const frameView = new Uint8ClampedArray(results[b]);
        await ffmpegService.writeStreamFrame(sessionId, frameView);
        const fIdx = start + b + 1;
        emitProgress('encoding', fIdx, totalFrames, fIdx === totalFrames);
      }
    }

    throwIfAborted(signal);
    const exportResult = await ffmpegService.finishStream(sessionId);
    const rawBytes = await invoke<Uint8Array>('read_binary_file', {
      path: exportResult.output_path,
    });
    throwIfAborted(signal);

    const u8Bytes = new Uint8Array(rawBytes);
    const mime =
      ext === 'mp4'
        ? 'video/mp4'
        : ext === 'mov'
        ? 'video/quicktime'
        : 'video/webm';

    const videoBlob = new Blob([u8Bytes], { type: mime });
    const url = URL.createObjectURL(videoBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}_animated.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    try {
      await ffmpegService.cancelStream(sessionId);
    } catch {}
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    pool.dispose();
    extractor.dispose();
  }
}

/**
 * Deterministic offscreen video export (WebM / MP4 / MOV) using WebCodecs + Worker Pool,
 * falling back smoothly to FFmpeg (desktop) or MediaRecorder (legacy browsers).
 */
export async function downloadAnimatedVideo(
  storeState: any,
  format: 'mp4' | 'mov' | 'webm' = 'webm',
  onProgress?: (
    progress: number,
    frameIndex: number,
    totalFrames: number,
    phase?: ExportProgressPhase
  ) => void,
  customFilename?: string,
  signal?: AbortSignal
): Promise<void> {
  throwIfAborted(signal);

  // 1. In Tauri environment with FFmpeg available, prioritize native FFmpeg export
  if (ffmpegService.isTauri()) {
    try {
      const isAvail = await ffmpegService.isAvailable();
      if (isAvail) {
        await exportAnimatedVideoFfmpeg(
          storeState,
          format,
          onProgress,
          customFilename,
          signal
        );
        return;
      }
    } catch (ffmpegErr: any) {
      if (ffmpegErr?.name === 'AbortError' || signal?.aborted) {
        throw ffmpegErr;
      }
      console.warn('[downloadAnimatedVideo] Native FFmpeg export failed, using browser fallback:', ffmpegErr);
    }
  }

  // 2. Browser fast path: WebCodecs VideoEncoder + ExportWorkerPool (+ sequential VideoDecoder)
  const {
    sourceImageData,
    sourceVideoUrl,
    videoPlaybackMode,
    duration = 5,
    fps = 30,
    playbackSpeed = 1,
    imageFileName = 'ditherforge_export',
    effects = [],
  } = storeState;

  if (!sourceImageData) {
    throw new Error('No active image loaded to export');
  }

  const width = sourceImageData.width;
  const height = sourceImageData.height;
  const targetFps = Math.min(60, Math.max(1, Math.round(fps || 30)));
  const frameWallSec = 1 / targetFps;
  const frameWallMs = Math.round(frameWallSec * 1000);
  const speed = Math.max(0.1, Number(playbackSpeed) || 1);
  const timelineStep = frameWallSec * speed;
  const totalFrames = Math.max(1, Math.ceil(duration / timelineStep));

  const ext = format.toLowerCase() as VideoContainerFormat;
  const rawName = customFilename || imageFileName || 'ditherforge_export';
  const baseName = rawName.replace(/\.[^/.]+$/, '');
  const hasFrameEcho = Array.isArray(effects)
    ? effects.some(
        (e: any) =>
          e && e.enabled && (e.id === 'frame_echo' || e.type === 'frame_echo' || e.type === 'frameEcho')
      )
    : false;

  const extractor = await openVideoSourceExtractor(
    sourceVideoUrl,
    sourceImageData.data,
    width,
    height,
    duration,
    videoPlaybackMode
  );
  const pool = createExportWorkerPool(6, hasFrameEcho ? 1 : totalFrames);
  const cacheHooks = createStaticCacheHooks();
  const emitProgress = createThrottledProgress(onProgress);

  const webCodecsSession = await createWebCodecsEncodeSession(
    ext === 'mp4' || ext === 'mov' || ext === 'webm' ? ext : 'webm',
    width,
    height,
    targetFps
  );

  if (webCodecsSession) {
    const onAbort = () => {
      pool.dispose();
      webCodecsSession.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const batchSize = hasFrameEcho ? 1 : Math.min(pool.maxConcurrency, 6);
      for (let start = 0; start < totalFrames; start += batchSize) {
        throwIfAborted(signal);
        const end = Math.min(totalFrames, start + batchSize);

        const batchPromises: Promise<ArrayBuffer>[] = [];
        for (let frameIdx = start; frameIdx < end; frameIdx++) {
          const t = Math.min(duration, frameIdx * timelineStep);
          if (!extractor.isStatic) {
            emitProgress('decoding', frameIdx + 1, totalFrames);
          }
          const basePixels = await extractor.getFrame(t, signal);
          throwIfAborted(signal);
          batchPromises.push(
            processFrameIntoWorkerBuffer(
              pool,
              storeState,
              basePixels,
              width,
              height,
              t,
              frameIdx,
              cacheHooks,
              extractor.isStatic,
              hasFrameEcho,
              signal
            )
          );
        }

        const results = await Promise.all(batchPromises);
        throwIfAborted(signal);
        emitProgress('dithering', end, totalFrames);

        for (let b = 0; b < results.length; b++) {
          throwIfAborted(signal);
          const fIdx = start + b;
          const isKey = fIdx % targetFps === 0;
          await webCodecsSession.encodeFrame(new Uint8Array(results[b]), fIdx, isKey);
          emitProgress('encoding', fIdx + 1, totalFrames, fIdx + 1 === totalFrames);
        }
      }

      throwIfAborted(signal);
      const videoBlob = await webCodecsSession.finish();
      throwIfAborted(signal);
      const url = URL.createObjectURL(videoBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}_animated.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    } catch (wcErr: any) {
      if (wcErr?.name === 'AbortError' || signal?.aborted) {
        throw wcErr;
      }
      console.warn('[downloadAnimatedVideo] WebCodecs path failed, falling back to MediaRecorder:', wcErr);
    } finally {
      signal?.removeEventListener('abort', onAbort);
      pool.dispose();
      extractor.dispose();
    }
  }

  // 3. Legacy browser fallback: MediaRecorder + Canvas captureStream (with Worker Pool + Abort)
  const fallbackPool = createExportWorkerPool(6, hasFrameEcho ? 1 : totalFrames);
  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = width;
  offscreenCanvas.height = height;
  const offCtx = offscreenCanvas.getContext('2d');
  if (!offCtx) {
    fallbackPool.dispose();
    extractor.dispose();
    throw new Error('Failed to create offscreen 2D context for video export');
  }

  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  const onAbortRecorder = () => {
    fallbackPool.dispose();
    try {
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    } catch {}
  };
  signal?.addEventListener('abort', onAbortRecorder, { once: true });

  try {
    throwIfAborted(signal);
    const captureFn = (offscreenCanvas as any).captureStream;
    if (typeof MediaRecorder === 'undefined' || typeof captureFn !== 'function') {
      throw new Error('WebCodecs and MediaRecorder are unavailable in this environment');
    }

    stream = offscreenCanvas.captureStream(targetFps);
    const videoTrack = stream.getVideoTracks()[0] as any;
    const candidateMimes =
      ext === 'webm'
        ? ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        : ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];

    let selectedMime = '';
    for (const m of candidateMimes) {
      if (MediaRecorder.isTypeSupported(m)) {
        selectedMime = m;
        break;
      }
    }

    recorder = new MediaRecorder(
      stream,
      selectedMime
        ? { mimeType: selectedMime, videoBitsPerSecond: 12_000_000 }
        : { videoBitsPerSecond: 12_000_000 }
    );

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    const stoppedPromise = new Promise<Blob>((resolve, reject) => {
      recorder!.onstop = () => {
        const finalType = recorder!.mimeType || selectedMime || 'video/webm';
        resolve(new Blob(chunks, { type: finalType }));
      };
      recorder!.onerror = (err) => reject(err);
    });
    stoppedPromise.catch(() => {});

    recorder.start();

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      throwIfAborted(signal);
      const frameStartWall = performance.now();
      const t = Math.min(duration, frameIdx * timelineStep);
      const basePixels = await extractor.getFrame(t, signal);
      const buf = await processFrameIntoWorkerBuffer(
        fallbackPool,
        storeState,
        basePixels,
        width,
        height,
        t,
        frameIdx,
        cacheHooks,
        extractor.isStatic,
        hasFrameEcho,
        signal
      );
      throwIfAborted(signal);

      const frameImg = new ImageData(new Uint8ClampedArray(buf), width, height);
      offCtx.clearRect(0, 0, width, height);
      offCtx.putImageData(frameImg, 0, 0);

      if (videoTrack && typeof videoTrack.requestFrame === 'function') {
        try {
          videoTrack.requestFrame();
        } catch {}
      }

      emitProgress('encoding', frameIdx + 1, totalFrames, frameIdx + 1 === totalFrames);

      const elapsed = performance.now() - frameStartWall;
      const waitMs = Math.max(4, frameWallMs - elapsed);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    throwIfAborted(signal);
    recorder.stop();
    const videoBlob = await stoppedPromise;
    throwIfAborted(signal);

    const finalMime = (recorder.mimeType || selectedMime || '').toLowerCase();
    const actualExt =
      finalMime.includes('mp4') || finalMime.includes('avc1')
        ? ext === 'mov'
          ? 'mov'
          : 'mp4'
        : 'webm';
    const url = URL.createObjectURL(videoBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}_animated.${actualExt}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    signal?.removeEventListener('abort', onAbortRecorder);
    fallbackPool.dispose();
    extractor.dispose();
    if (stream) {
      const tracks = stream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        try {
          tracks[i].stop();
        } catch {}
      }
    }
    offscreenCanvas.width = 0;
    offscreenCanvas.height = 0;
  }
}

/**
 * Export frame sequence as a compressed ZIP file containing sequential PNGs.
 */
export async function exportFrameSequenceZip(
  storeState: any,
  options: {
    scale?: number;
    onProgress?: (
      progress: number,
      frameIndex: number,
      totalFrames: number,
      phase?: ExportProgressPhase
    ) => void;
    customFilename?: string;
    signal?: AbortSignal;
  } = {}
): Promise<Blob> {
  throwIfAborted(options.signal);
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();

  const {
    sourceImageData,
    sourceVideoUrl,
    duration = 5,
    fps = 30,
    playbackSpeed = 1
  } = storeState;

  if (!sourceImageData) {
    throw new Error('No active image loaded to export');
  }

  const baseW = sourceImageData.width;
  const baseH = sourceImageData.height;
  const byteLen = baseW * baseH * 4;

  const targetFps = Math.min(60, Math.max(1, Math.round(fps || 30)));
  const frameWallSec = 1 / targetFps;
  const speed = Math.max(0.1, Number(playbackSpeed) || 1);
  const timelineStep = frameWallSec * speed;
  const totalFrames = Math.max(1, Math.ceil(duration / timelineStep));

  const scale = options.scale && options.scale > 1 ? Math.min(4, Math.round(options.scale)) : 1;
  const outW = baseW * scale;
  const outH = baseH * scale;

  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = baseW;
  renderCanvas.height = baseH;
  const renderCtx = renderCanvas.getContext('2d');
  if (!renderCtx) throw new Error('Failed to get 2D canvas context');

  let scaleCanvas: HTMLCanvasElement | null = null;
  let scaleCtx: CanvasRenderingContext2D | null = null;
  if (scale > 1) {
    scaleCanvas = document.createElement('canvas');
    scaleCanvas.width = outW;
    scaleCanvas.height = outH;
    scaleCtx = scaleCanvas.getContext('2d');
    if (scaleCtx) {
      scaleCtx.imageSmoothingEnabled = false; // crisp pixel-art scaling
    }
  }

  const workBuffer = new Uint8ClampedArray(byteLen);
  const frameImageData: any =
    typeof ImageData !== 'undefined'
      ? new ImageData(workBuffer, baseW, baseH)
      : { width: baseW, height: baseH, data: workBuffer };

  let cachedAdjustedBuffer: Uint8ClampedArray | null = null;
  let lastAdjustmentsSig = '';

  const cacheHooks: AdjustmentCacheHooks = {
    getCachedAdjusted: (sig: string) =>
      lastAdjustmentsSig === sig && cachedAdjustedBuffer ? cachedAdjustedBuffer : null,
    setCachedAdjusted: (sig: string, buf: Uint8ClampedArray) => {
      if (!cachedAdjustedBuffer || cachedAdjustedBuffer.length !== buf.length) {
        cachedAdjustedBuffer = new Uint8ClampedArray(buf.length);
      }
      cachedAdjustedBuffer.set(buf);
      lastAdjustmentsSig = sig;
    }
  };

  let offscreenVid: HTMLVideoElement | null = null;
  let vidExtractCanvas: HTMLCanvasElement | null = null;
  let vidExtractCtx: CanvasRenderingContext2D | null = null;

  if (sourceVideoUrl) {
    offscreenVid = document.createElement('video');
    offscreenVid.src = sourceVideoUrl;
    offscreenVid.muted = true;
    offscreenVid.playsInline = true;
    offscreenVid.crossOrigin = 'anonymous';
    offscreenVid.preload = 'auto';
    await new Promise<void>((resolve) => {
      if (!offscreenVid) return resolve();
      const onReady = () => {
        offscreenVid?.removeEventListener('loadeddata', onReady);
        offscreenVid?.removeEventListener('error', onReady);
        resolve();
      };
      if (offscreenVid.readyState >= 2) {
        resolve();
      } else {
        offscreenVid.addEventListener('loadeddata', onReady);
        offscreenVid.addEventListener('error', onReady);
      }
    });
    vidExtractCanvas = document.createElement('canvas');
    vidExtractCanvas.width = baseW;
    vidExtractCanvas.height = baseH;
    vidExtractCtx = vidExtractCanvas.getContext('2d', { willReadFrequently: true });
  }

  const isAscii =
    storeState.renderMode === 'ascii' ||
    (typeof storeState.algorithmId === 'string' && storeState.algorithmId.startsWith('ascii-'));
  const asciiSourceCanvas = isAscii ? document.createElement('canvas') : null;
  if (asciiSourceCanvas) {
    asciiSourceCanvas.width = baseW;
    asciiSourceCanvas.height = baseH;
  }
  const asciiSourceCtx = asciiSourceCanvas ? asciiSourceCanvas.getContext('2d') : null;

  try {
    const padLen = String(totalFrames).length > 4 ? String(totalFrames).length : 4;
    const emitZipProgress = createThrottledProgress(options.onProgress);

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      throwIfAborted(options.signal);
      const t = Math.min(duration, frameIdx * timelineStep);

      let frameBasePixels = sourceImageData.data;
      const isStaticSource = !(offscreenVid && vidExtractCtx);
      if (offscreenVid && vidExtractCtx) {
        const vidDur = offscreenVid.duration || duration || 1;
        const targetVidTime =
          storeState.videoPlaybackMode === 'looped'
            ? t % vidDur
            : t >= vidDur
            ? Math.max(0, vidDur - 0.001)
            : t;
        await seekExportVideoToTime(offscreenVid, targetVidTime);
        vidExtractCtx.clearRect(0, 0, baseW, baseH);
        vidExtractCtx.drawImage(offscreenVid, 0, 0, baseW, baseH);
        frameBasePixels = vidExtractCtx.getImageData(0, 0, baseW, baseH).data;
      }

      if (asciiSourceCtx) {
        if (offscreenVid) {
          asciiSourceCtx.clearRect(0, 0, baseW, baseH);
          asciiSourceCtx.drawImage(offscreenVid, 0, 0, baseW, baseH);
        } else {
          asciiSourceCtx.putImageData(sourceImageData, 0, 0);
        }
      }

      const outGridRef: AsciiGridOutputRef = { grid: null };

      renderDeterministicAnimationFrame(
        storeState,
        frameBasePixels,
        baseW,
        baseH,
        t,
        frameIdx,
        workBuffer,
        frameImageData,
        cacheHooks,
        isStaticSource,
        outGridRef
      );

      const exportAsciiAlgo = storeState.algorithmId?.startsWith('ascii-')
        ? storeState.algorithmId
        : (storeState.asciiSettings?.algorithmId || DEFAULT_ASCII_SETTINGS.algorithmId);
      if (isAscii && outGridRef.grid && !usesCustomAsciiRasterizer(exportAsciiAlgo)) {
        renderAsciiVectorToCanvas(
          outGridRef.grid,
          storeState.asciiSettings || DEFAULT_ASCII_SETTINGS,
          renderCanvas,
          1,
          asciiSourceCanvas,
          undefined,
          storeState.effects,
          { frameIndex: frameIdx, time: t, fps: targetFps }
        );
      } else {
        renderCtx.clearRect(0, 0, baseW, baseH);
        renderCtx.putImageData(frameImageData, 0, 0);
      }

      let activeCanvas = renderCanvas;
      if (scale > 1 && scaleCtx && scaleCanvas) {
        scaleCtx.clearRect(0, 0, outW, outH);
        scaleCtx.drawImage(renderCanvas, 0, 0, baseW, baseH, 0, 0, outW, outH);
        activeCanvas = scaleCanvas;
      }

      // Convert frame canvas to blob and append to zip
      const blob = await new Promise<Blob | null>((res) => activeCanvas.toBlob(res, 'image/png'));
      if (blob) {
        const frameNumberStr = String(frameIdx + 1).padStart(padLen, '0');
        zip.file(`frame_${frameNumberStr}.png`, blob);
      }

      emitZipProgress('encoding', frameIdx + 1, totalFrames, frameIdx === totalFrames - 1);
    }

    throwIfAborted(options.signal);
    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    return zipBlob;
  } finally {
    if (offscreenVid) {
      offscreenVid.pause();
      offscreenVid.src = '';
      offscreenVid.load();
    }
    if (vidExtractCanvas) {
      vidExtractCanvas.width = 0;
      vidExtractCanvas.height = 0;
    }
    renderCanvas.width = 0;
    renderCanvas.height = 0;
    if (scaleCanvas) {
      scaleCanvas.width = 0;
      scaleCanvas.height = 0;
    }
  }
}

export async function downloadFrameSequenceZip(
  storeState: any,
  options: {
    scale?: number;
    onProgress?: (
      progress: number,
      frameIndex: number,
      totalFrames: number,
      phase?: ExportProgressPhase
    ) => void;
    customFilename?: string;
    signal?: AbortSignal;
  } = {}
): Promise<void> {
  const blob = await exportFrameSequenceZip(storeState, options);
  const rawName = options.customFilename || storeState.imageFileName || 'ditherforge_export';
  const baseName = rawName.replace(/\.[^/.]+$/, '');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}_frames.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
