import React, { useRef, useEffect, useLayoutEffect, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  useAppStore,
  AnimationCategory,
  EasingMode,
  ANIMATABLE_PROPERTIES,
  getDynamicStyleAnimatableProps
} from '../state/useAppStore';
import { Dropdown } from './common/Dropdown';
import { Tooltip } from './common/Tooltip';
import { TerminalWindow } from './common/TerminalWindow';
import { LoadingScreen } from './common/LoadingScreen';
import { getStoredSettings, areAnimationsEnabled, DitherForgeSettings } from './dialogs/SettingsDialog';
import {
  computeWheelZoom,
  clampZoomSmoothing,
  normalizeViewportZoomMode,
  normalizeViewportZoomAnchor,
  normalizeViewportPixelHandling,
  resolveViewportCanvasStyle,
  resampleViewportImageData,
  type ViewportPixelHandling,
  type ViewportZoomMode,
} from '../utils/viewportZoom';
import { downsampleAreaGamma } from '../utils/areaDownsample';
// @ts-ignore
import { applyDitherAlgorithm } from '../dither-engine/algorithms.js';
import { EngineBridge } from '../services/EngineBridge';
import { ditherWorkerClient } from '../workers/ditherWorkerClient';
import { renderAsciiVectorToCanvas } from '../ascii/vectorCanvas';
import { applyTweaksFast, rotateHueHsvPixel } from '../utils/fastTweaks';
import { importProjectFile } from '../utils/projectPersistence';
// @ts-ignore
import { BUILTIN_PALETTES } from '../dither-engine/palettes.js';
import {
  UploadCloud,
  FolderOpen,
  Sparkles,
  MoveHorizontal,
  SkipBack,
  Play,
  Pause,
  SkipForward,
  Plus,
  X,
  Trash2
} from 'lucide-react';

// Maximum memory budget for pre-rendered animation frames in "Rendered" mode: 128 MB
const MAX_RENDERED_CACHE_BYTES = 128 * 1024 * 1024;

function applyEasing(t: number, mode: EasingMode): number {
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

function formatTimecode(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

const getSliderFill = (val: number, min: number, max: number): React.CSSProperties => {
  const pct = Math.max(0, Math.min(100, ((val - min) / Math.max(0.0001, max - min)) * 100));
  return { '--slider-fill': `${pct.toFixed(1)}%` } as React.CSSProperties;
};

interface TrackNumInputProps {
  value: number;
  min?: number;
  step?: number;
  onChange: (val: number) => void;
}

const TrackNumInput: React.FC<TrackNumInputProps> = ({
  value,
  min,
  step,
  onChange
}) => {
  const [localText, setLocalText] = useState<string>(String(value));
  const [isFocused, setIsFocused] = useState<boolean>(false);

  useEffect(() => {
    if (!isFocused) {
      setLocalText(String(value));
    }
  }, [value, isFocused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === "" || raw === "-" || /^-?\d*\.?\d*$/.test(raw)) {
      setLocalText(raw);
      const parsed = parseFloat(raw);
      if (!isNaN(parsed) && isFinite(parsed)) {
        onChange(parsed);
      }
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const parsed = parseFloat(localText);
    if (isNaN(parsed) || !isFinite(parsed)) {
      setLocalText(String(value));
    } else {
      const finalVal = min !== undefined ? Math.max(min, parsed) : parsed;
      setLocalText(String(finalVal));
      onChange(finalVal);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      const current = parseFloat(localText);
      const base = !isNaN(current) && isFinite(current) ? current : value;
      const mult = e.shiftKey ? 10 : 1;
      const delta = (step || 1) * mult;
      const next = Math.round((base + delta) * 10000) / 10000;
      const finalVal = min !== undefined ? Math.max(min, next) : next;
      setLocalText(String(finalVal));
      onChange(finalVal);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      const current = parseFloat(localText);
      const base = !isNaN(current) && isFinite(current) ? current : value;
      const mult = e.shiftKey ? 10 : 1;
      const delta = (step || 1) * mult;
      const next = Math.round((base - delta) * 10000) / 10000;
      const finalVal = min !== undefined ? Math.max(min, next) : next;
      setLocalText(String(finalVal));
      onChange(finalVal);
    } else if (e.key === "Enter") {
      (e.target as HTMLInputElement).blur();
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      className="control-num-input"
      value={localText}
      onFocus={() => setIsFocused(true)}
      onBlur={handleBlur}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
    />
  );
};

function createScaledProxyImageData(source: ImageData, scale: number): ImageData {
  const targetW = Math.max(16, Math.round(source.width * scale));
  const targetH = Math.max(16, Math.round(source.height * scale));

  if (targetW >= source.width && targetH >= source.height) {
    return source;
  }

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = source.width;
  srcCanvas.height = source.height;
  const sCtx = srcCanvas.getContext("2d");
  if (!sCtx) return source;
  sCtx.putImageData(source, 0, 0);

  const proxyCanvas = document.createElement("canvas");
  proxyCanvas.width = targetW;
  proxyCanvas.height = targetH;
  const pCtx = proxyCanvas.getContext("2d");
  if (!pCtx) return source;
  pCtx.imageSmoothingEnabled = true;
  pCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);

  return pCtx.getImageData(0, 0, targetW, targetH);
}

function downsampleBuffer(
  src: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  if (dstW * 2 === srcW && dstH * 2 === srcH) {
    for (let dy = 0; dy < dstH; dy++) {
      const row0 = dy * 2 * srcW * 4;
      const row1 = (dy * 2 + 1) * srcW * 4;
      const dstRow = dy * dstW * 4;
      for (let dx = 0; dx < dstW; dx++) {
        const sx = dx * 2;
        const i00 = row0 + sx * 4;
        const i01 = row0 + (sx + 1) * 4;
        const i10 = row1 + sx * 4;
        const i11 = row1 + (sx + 1) * 4;
        const dIdx = dstRow + dx * 4;
        dst[dIdx] = (src[i00] + src[i01] + src[i10] + src[i11]) >> 2;
        dst[dIdx + 1] = (src[i00 + 1] + src[i01 + 1] + src[i10 + 1] + src[i11 + 1]) >> 2;
        dst[dIdx + 2] = (src[i00 + 2] + src[i01 + 2] + src[i10 + 2] + src[i11 + 2]) >> 2;
        dst[dIdx + 3] = (src[i00 + 3] + src[i01 + 3] + src[i10 + 3] + src[i11 + 3]) >> 2;
      }
    }
    return dst;
  }
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;
  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.min(srcH - 1, Math.floor(dy * yRatio));
    const srcRow = sy * srcW * 4;
    const dstRow = dy * dstW * 4;
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.min(srcW - 1, Math.floor(dx * xRatio));
      const sIdx = srcRow + sx * 4;
      const dIdx = dstRow + dx * 4;
      dst[dIdx] = src[sIdx];
      dst[dIdx + 1] = src[sIdx + 1];
      dst[dIdx + 2] = src[sIdx + 2];
      dst[dIdx + 3] = src[sIdx + 3];
    }
  }
  return dst;
}

function shiftRgbHue(r: number, g: number, b: number, deg: number): [number, number, number] {
  return rotateHueHsvPixel(r, g, b, deg);
}

// Reusable scratch buffer for viewport separable box blur to avoid per-frame allocations
let viewportBlurScratch: Uint8ClampedArray | null = null;

// Fast O(1)-per-pixel Sliding-Window Separable Box Blur + Denoise + Highlight pass on RGBA buffer
function applyExtendedAdjustments(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  blurRadius: number,
  denoiseStrength: number,
  highlightAmount: number
) {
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
  if (totalBlur >= 1 && width > 0 && height > 0) {
    const rad = Math.min(20, totalBlur);
    if (!viewportBlurScratch || viewportBlurScratch.length !== data.length) {
      viewportBlurScratch = new Uint8ClampedArray(data.length);
    }
    const temp = viewportBlurScratch;
    const blend = blurRadius > 0 ? 1.0 : Math.min(0.85, denoiseStrength / 100);

    // Horizontal pass with sliding window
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

    // Vertical pass with sliding window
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
}

export const CenterViewport: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timelineInnerRef = useRef<HTMLDivElement | null>(null);
  const timelineGroupRef = useRef<HTMLDivElement | null>(null);
  const playheadDomRef = useRef<HTMLDivElement | null>(null);
  const floatingEditorRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceImageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrubRafRef = useRef<number | null>(null);
  const scrubPendingEmitRef = useRef<number | null>(null);
  const scrubTargetPctRef = useRef<number>(0);
  const scrubVelocityPctPerSecRef = useRef<number>(0);
  const scrubCoastActiveRef = useRef<boolean>(false);
  const scrubCurrentPctRef = useRef<number>(0);
  const scrubSpeedPctPerMsRef = useRef<number>(0.25);
  const scrubLastMoveTimeRef = useRef<number>(0);
  const scrubLastFrameTimeRef = useRef<number>(0);
  const scrubLastEmitTimeRef = useRef<number>(0);
  const isScrubbingRef = useRef<boolean>(false);
  const trackDragRafRef = useRef<number | null>(null);
  const trackMomentumRafRef = useRef<number | null>(null);
  const trackMomentumFlushRef = useRef<(() => void) | null>(null);
  const coastingTrackBarIdRef = useRef<string | null>(null);
  const trackBarRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastRenderMsUpdateWallRef = useRef<number>(0);
  const lastRenderMsValueRef = useRef<number>(0);
  const [showSlowDitherAnvil, setShowSlowDitherAnvil] = useState(false);

  const hasImage = useAppStore((state) => state.hasImage);
  const sourceImageData = useAppStore((state) => state.sourceImageData);
  const sourceVideoUrl = useAppStore((state) => state.sourceVideoUrl);
  const loadImageFromData = useAppStore((state) => state.loadImageFromData);
  const loadVideoSource = useAppStore((state) => state.loadVideoSource);
  const loadSampleImage = useAppStore((state) => state.loadSampleImage);

  const algorithmId = useAppStore((state) => state.algorithmId);
  const algoParams = useAppStore((state) => state.algoParams);
  const renderMode = useAppStore((state) => state.renderMode);
  const asciiSettings = useAppStore((state) => state.asciiSettings);
  const customCharsets = useAppStore((state) => state.customCharsets);

  const brightness = useAppStore((state) => state.brightness);
  const contrast = useAppStore((state) => state.contrast);
  const saturation = useAppStore((state) => state.saturation);
  const hue = useAppStore((state) => state.hue);
  const gamma = useAppStore((state) => state.gamma);
  const blur = useAppStore((state) => state.blur);
  const denoise = useAppStore((state) => state.denoise);
  const highlight = useAppStore((state) => state.highlight);
  const depth = useAppStore((state) => state.depth);

  const workingPalette = useAppStore((state) => state.workingPalette);
  const paletteDepth = useAppStore((state) => state.paletteDepth);
  const paletteFlipped = useAppStore((state) => state.paletteFlipped);
  const paletteInverted = useAppStore((state) => state.paletteInverted);
  const effects = useAppStore((state) => state.effects);
  const previewPaletteId = useAppStore((state) => state.previewPaletteId);
  const savedPalettes = useAppStore((state) => state.savedPalettes);

  const previewQuality = useAppStore((state) => state.previewQuality);
  const viewportUpdateMode = useAppStore((state) => state.viewportUpdateMode);
  const appMode = useAppStore((state) => state.appMode);
  const setAppMode = useAppStore((state) => state.setAppMode);
  const videoPlaybackMode = useAppStore((state) => state.videoPlaybackMode);
  const [uiSkin, setUiSkin] = useState<string>(() => {
    try {
      return getStoredSettings().uiSkin || 'default';
    } catch {
      return 'default';
    }
  });

  useEffect(() => {
    const syncSkin = () => setUiSkin(getStoredSettings().uiSkin || 'default');
    window.addEventListener('ditherforge_settings_changed', syncSkin);
    return () => window.removeEventListener('ditherforge_settings_changed', syncSkin);
  }, []);

  const getMaxTimelineHeight = () =>
    typeof window !== 'undefined'
      ? Math.max(220, Math.min(520, Math.round(window.innerHeight * 0.65)))
      : 420;

  const [timelineBodyHeight, setTimelineBodyHeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('ditherforge_timeline_height'));
      if (Number.isFinite(saved) && saved >= 96) {
        return Math.min(getMaxTimelineHeight(), Math.round(saved));
      }
    } catch {}
    return 184;
  });
  const [editorSize, setEditorSize] = useState<{ width: number; height: number | null }>({ width: 280, height: null });

  const handleTimelineResizeMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startHeight = timelineBodyHeight;
    let latestHeight = startHeight;
    const maxHeight = getMaxTimelineHeight();
    document.body.style.cursor = 'ns-resize';
    timelineGroupRef.current?.setAttribute('data-resizing', 'true');

    const onMouseMove = (moveEvent: MouseEvent) => {
      const next = Math.max(96, Math.min(maxHeight, Math.round(startHeight + (startY - moveEvent.clientY))));
      latestHeight = next;
      const val = `${next}px`;
      timelineGroupRef.current?.style.setProperty('--df-timeline-body-h', val);
      containerRef.current?.style.setProperty('--df-timeline-body-h', val);
    };

    const onMouseUp = () => {
      document.body.style.cursor = '';
      timelineGroupRef.current?.removeAttribute('data-resizing');
      setTimelineBodyHeight(latestHeight);
      try {
        localStorage.setItem('ditherforge_timeline_height', String(latestHeight));
      } catch {}
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [timelineBodyHeight]);

  const handleEditorResizeMouseDown = useCallback((axis: 'x' | 'y' | 'xy', e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = floatingEditorRef.current?.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = rect ? rect.width : editorSize.width;
    const startHeight = rect ? rect.height : (editorSize.height ?? 340);
    document.body.style.cursor = axis === 'x' ? 'ew-resize' : axis === 'y' ? 'ns-resize' : 'nesw-resize';

    const onMouseMove = (moveEvent: MouseEvent) => {
      setEditorSize((prev) => ({
        width: axis === 'y' ? prev.width : Math.max(240, Math.min(520, Math.round(startWidth + (moveEvent.clientX - startX)))),
        height: axis === 'x' ? prev.height : Math.max(220, Math.min(560, Math.round(startHeight + (startY - moveEvent.clientY)))),
      }));
    };

    const onMouseUp = () => {
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [editorSize]);

  const hasConfiguredAnimation = useAppStore((state) => state.hasConfiguredAnimation);
  const setHasConfiguredAnimation = useAppStore((state) => state.setHasConfiguredAnimation);
  const isCreateAnimationPopupOpen = useAppStore((state) => state.isCreateAnimationPopupOpen);
  const setIsCreateAnimationPopupOpen = useAppStore((state) => state.setIsCreateAnimationPopupOpen);

  const isPlaying = useAppStore((state) => state.isPlaying);
  const togglePlay = useAppStore((state) => state.togglePlay);
  const playbackSpeed = useAppStore((state) => state.playbackSpeed);
  const setPlaybackSpeed = useAppStore((state) => state.setPlaybackSpeed);
  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const speedMenuRef = useRef<HTMLDivElement | null>(null);
  const currentTime = useAppStore((state) => state.currentTime);
  const setCurrentTime = useAppStore((state) => state.setCurrentTime);
  const duration = useAppStore((state) => state.duration);
  const setDuration = useAppStore((state) => state.setDuration);
  const fps = useAppStore((state) => state.fps);
  const setFps = useAppStore((state) => state.setFps);
  const stepFrame = useAppStore((state) => state.stepFrame);

  const animationTracks = useAppStore((state) => state.animationTracks);
  const selectedTrackId = useAppStore((state) => state.selectedTrackId);
  const setSelectedTrackId = useAppStore((state) => state.setSelectedTrackId);
  const addAnimationTrack = useAppStore((state) => state.addAnimationTrack);
  const duplicateAnimationTrack = useAppStore((state) => state.duplicateAnimationTrack);
  const updateAnimationTrack = useAppStore((state) => state.updateAnimationTrack);
  const removeAnimationTrack = useAppStore((state) => state.removeAnimationTrack);

  const isDraggingSlider = useAppStore((state) => state.isDraggingSlider);
  const setIsDraggingSlider = useAppStore((state) => state.setIsDraggingSlider);
  const setLastRenderMs = useAppStore((state) => state.setLastRenderMs);

  const zoom = useAppStore((state) => state.zoom);
  const setZoom = useAppStore((state) => state.setZoom);
  const panX = useAppStore((state) => state.panX);
  const panY = useAppStore((state) => state.panY);
  const setPan = useAppStore((state) => state.setPan);
  const fitToViewport = useAppStore((state) => state.fitToViewport);
  const sidebarWidth = useAppStore((state) => state.sidebarWidth);

  const showBeforeAfter = useAppStore((state) => state.showBeforeAfter);
  const isOriginalView = useAppStore((state) => state.isOriginalView);
  const splitRatio = useAppStore((state) => state.splitRatio);
  const setSplitRatio = useAppStore((state) => state.setSplitRatio);

  const [highQualityZoom, setHighQualityZoom] = useState<boolean>(() => {
    return getStoredSettings().highQualityZoom !== false;
  });
  const [viewportPixelHandling, setViewportPixelHandling] = useState<ViewportPixelHandling>(() => {
    return normalizeViewportPixelHandling(getStoredSettings().viewportZoomPixelHandling);
  });
  const [viewportZoomMode, setViewportZoomMode] = useState<ViewportZoomMode>(() => {
    return normalizeViewportZoomMode(getStoredSettings().viewportZoomMode);
  });

  useEffect(() => {
    const handleSettingsChanged = (e: Event) => {
      const customEvent = e as CustomEvent<DitherForgeSettings>;
      const detail = customEvent.detail || getStoredSettings();
      if (typeof detail.highQualityZoom === 'boolean') {
        setHighQualityZoom(detail.highQualityZoom);
      } else {
        setHighQualityZoom(getStoredSettings().highQualityZoom !== false);
      }
      setViewportPixelHandling(normalizeViewportPixelHandling(detail.viewportZoomPixelHandling));
      setViewportZoomMode(normalizeViewportZoomMode(detail.viewportZoomMode));
    };
    window.addEventListener('ditherforge_settings_changed', handleSettingsChanged);
    return () => {
      window.removeEventListener('ditherforge_settings_changed', handleSettingsChanged);
    };
  }, []);

  const isAsciiViewport = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
  const resolvedCanvasStyle = resolveViewportCanvasStyle(
    viewportPixelHandling,
    highQualityZoom,
    zoom,
    isAsciiViewport
  );
  const isSmoothDownscale = resolvedCanvasStyle.smoothDownscale;

  const [isDragOver, setIsDragOver] = useState(false);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const panRef = useRef({ x: panX, y: panY });
  const rafIdRef = useRef<number | null>(null);
  const [isWheelZooming, setIsWheelZooming] = useState(false);
  const wheelZoomTimeoutRef = useRef<number | null>(null);
  const smoothZoomRef = useRef<{
    targetZoom: number;
    targetPanX: number;
    targetPanY: number;
    curZoom: number;
    curPanX: number;
    curPanY: number;
    rafId: number | null;
    lastTime: number;
  } | null>(null);

  const getIsLinuxTauri = () => {
    if (typeof document === 'undefined') return false;
    const root = document.documentElement;
    if (root.getAttribute('data-platform') === 'linux' && root.getAttribute('data-runtime') === 'tauri') {
      return true;
    }
    const w = window as any;
    const isTauriEnv = Boolean(w.isTauri || w.__TAURI_INTERNALS__ || w.__TAURI__);
    const isLinuxEnv = /linux/i.test(navigator.platform || navigator.userAgent || '');
    return isTauriEnv && isLinuxEnv;
  };
  const cssZoomPctRef = useRef<number>(100);
  const isWheelZoomingRef = useRef(false);

  const cancelSmoothZoom = useCallback(() => {
    const s = smoothZoomRef.current;
    if (s) {
      if (s.rafId !== null) {
        cancelAnimationFrame(s.rafId);
      }
      smoothZoomRef.current = null;
      const finalZoom = Math.max(10, Math.min(3200, Math.round(s.curZoom)));
      const finalPanX = Math.round(s.curPanX);
      const finalPanY = Math.round(s.curPanY);
      panRef.current = { x: finalPanX, y: finalPanY };
      setZoom(finalZoom);
      setPan(finalPanX, finalPanY);
    }
  }, [setZoom, setPan]);
  const isRenderingFrameRef = useRef(false);
  const timecodeCurrentRef = useRef<HTMLSpanElement | null>(null);
  const lastRenderedFullImageRef = useRef<ImageData | null>(null);

  useEffect(() => {
    if (!isDraggingRef.current) {
      panRef.current = { x: panX, y: panY };
    }
  }, [panX, panY]);

  const isLinuxTauriSettledPixelated =
    !isWheelZooming &&
    zoom > 100 &&
    resolvedCanvasStyle.imageRendering === 'pixelated' &&
    Boolean(sourceImageData) &&
    getIsLinuxTauri();
  const cssZoomPct = isLinuxTauriSettledPixelated && sourceImageData
    ? Math.min(
        zoom,
        Math.max(100, Math.floor((8192 / Math.max(sourceImageData.width, sourceImageData.height, 1)) * 100))
      )
    : 100;
  cssZoomPctRef.current = cssZoomPct;
  const stageScale = zoom / cssZoomPct;

  const isElementUI = useCallback((el: Element | null): boolean => {
    if (!el) return false;
    if (el.closest(
      '.right-sidebar, ' +
      '.topbar-wrapper, ' +
      '.top-menu-bar, ' +
      '.fullscreen-peek-zone, ' +
      '.fullscreen-peek-tab, ' +
      '.df-floating-timeline-group, ' +
      '.df-floating-property-editor, ' +
      '.df-floating-editor-card, ' +
      '.df-create-anim-backdrop, ' +
      '.df-create-anim-popup, ' +
      '.split-divider-overlay, ' +
      '.modal-backdrop, ' +
      '.modal-dialog, ' +
      '.settings-modal, ' +
      '.export-modal, ' +
      '.dropdown-menu-popover, ' +
      '.dropdown-submenu-popover, ' +
      '.custom-dropdown-panel, ' +
      '.algo-listbox-panel, ' +
      '.tooltip, ' +
      '.themed-tooltip-panel, ' +
      '.unified-action-pill, ' +
      '[role="dialog"], ' +
      '[role="menu"], ' +
      'button, ' +
      'input, ' +
      'select, ' +
      'textarea'
    )) {
      return true;
    }
    if (containerRef.current && !containerRef.current.contains(el)) {
      return true;
    }
    return false;
  }, []);

  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);
  const compareLayerRef = useRef<HTMLDivElement | null>(null);
  const splitDividerRef = useRef<HTMLDivElement | null>(null);
  const splitHandleRef = useRef<HTMLButtonElement | null>(null);
  const compareBadgeLeftRef = useRef<HTMLDivElement | null>(null);
  const compareBadgeRightRef = useRef<HTMLDivElement | null>(null);
  const splitRatioLiveRef = useRef<number>(splitRatio);
  const splitRafRef = useRef<number | null>(null);
  const splitAnimRafRef = useRef<number | null>(null);
  const compareDitheredCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compareOriginalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compareDitheredVersionRef = useRef<number>(0);
  const syncedDitheredVersionRef = useRef<number>(-1);
  const syncedOriginalDataRef = useRef<ImageData | null>(null);
  splitRatioLiveRef.current = splitRatio;

  // Screen-space Compare overlay sync: keeps divider, handle & badges 1:1 pixel crisp
  // outside the CSS-scaled stage transform so zooming NEVER blurs or scales UI chrome.
  const syncCompareOverlayRect = useCallback(() => {
    const layer = compareLayerRef.current;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!layer || !container || !canvas) return;
    const cRect = container.getBoundingClientRect();
    const imgRect = canvas.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return;

    const imgLeft = imgRect.left - cRect.left;
    const imgTop = imgRect.top - cRect.top;
    const imgW = imgRect.width;
    const imgH = imgRect.height;

    layer.style.left = `${imgLeft}px`;
    layer.style.top = `${imgTop}px`;
    layer.style.width = `${imgW}px`;
    layer.style.height = `${imgH}px`;

    // Keep handle vertically centered in the VISIBLE intersection of image & viewport.
    // When zoomed out below full handle height, gently shrink/hide instead of overflowing the image.
    const visTop = Math.max(46, imgTop);
    const visBottom = Math.min(cRect.height - 12, imgTop + imgH);
    const visH = Math.max(0, visBottom - visTop);
    const handleY =
      imgH <= 56
        ? imgH * 0.5
        : visBottom > visTop
          ? (visTop + visBottom) * 0.5 - imgTop
          : imgH * 0.5;
    if (splitHandleRef.current) {
      const clampedY = imgH <= 56 ? imgH * 0.5 : Math.max(22, Math.min(imgH - 22, handleY));
      splitHandleRef.current.style.top = `${clampedY}px`;
      const showHandle = imgW >= 42 && imgH >= 36;
      const smallScale = imgH < 100 ? Math.max(0.55, imgH / 100) : 1;
      splitHandleRef.current.style.opacity = showHandle ? '1' : '0';
      splitHandleRef.current.style.pointerEvents = showHandle ? 'auto' : 'none';
      splitHandleRef.current.style.setProperty('--handle-zoom-fit', smallScale.toFixed(3));
    }

    // Hide pill badges cleanly when zoomed out too small (prevents badge/handle collision!)
    const showBadges = imgW >= 220 && imgH >= 96 && visH >= 80;
    const badgeTop = Math.max(52, imgTop + 10) - imgTop;
    const leftEdge = Math.max(12, imgLeft + 10) - imgLeft;
    const rightEdge = Math.max(10, imgLeft + imgW - cRect.width + 12);
    const r = splitRatioLiveRef.current;
    const splitPx = imgW * r;
    if (compareBadgeLeftRef.current) {
      compareBadgeLeftRef.current.style.top = `${Math.max(10, Math.min(imgH - 34, badgeTop))}px`;
      compareBadgeLeftRef.current.style.left = `${leftEdge}px`;
      const t = showBadges ? Math.max(0, Math.min(1, (splitPx - 28) / 72)) : 0;
      compareBadgeLeftRef.current.style.opacity = t.toFixed(3);
      compareBadgeLeftRef.current.style.setProperty('--badge-shift-x', `${((t - 1) * 8).toFixed(2)}px`);
    }
    if (compareBadgeRightRef.current) {
      compareBadgeRightRef.current.style.top = `${Math.max(10, Math.min(imgH - 34, badgeTop))}px`;
      compareBadgeRightRef.current.style.right = `${rightEdge}px`;
      const t = showBadges ? Math.max(0, Math.min(1, (imgW - splitPx - 28) / 72)) : 0;
      compareBadgeRightRef.current.style.opacity = t.toFixed(3);
      compareBadgeRightRef.current.style.setProperty('--badge-shift-x', `${((1 - t) * 8).toFixed(2)}px`);
    }
  }, []);

  // Keep imperative DOM transform strictly synced with React's vDOM & baked CSS canvas scale
  // (React skips overwriting style.transform when vDOM string didn't change after imperative rAF writes).
  useLayoutEffect(() => {
    if (stageRef.current && !smoothZoomRef.current && !isDraggingRef.current) {
      stageRef.current.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${stageScale})`;
    }
    if (showBeforeAfter && !isOriginalView) {
      syncCompareOverlayRect();
    }
  }, [panX, panY, stageScale, cssZoomPct, sourceImageData, showBeforeAfter, isOriginalView, zoom, appMode, hasConfiguredAnimation, sidebarWidth, syncCompareOverlayRect]);

  useEffect(() => {
    if (!showBeforeAfter || isOriginalView) return;
    const onResize = () => syncCompareOverlayRect();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [showBeforeAfter, isOriginalView, syncCompareOverlayRect]);
  const [isScrubbingTimeline, setIsScrubbingTimeline] = useState(false);
  const [draggingTrackBar, setDraggingTrackBar] = useState<{
    id: string;
    mode: 'move' | 'start' | 'end';
    startX: number;
    origStart: number;
    origEnd: number;
    wasAlreadySelected: boolean;
    didMove: boolean;
  } | null>(null);

  // Default markerZoomLevel = 3 => 16 intervals (17 markers: 5 major, 4 medium, 8 minor)
  const [markerZoomLevel, setMarkerZoomLevel] = useState<number>(3);
  const [popupFpsInput, setPopupFpsInput] = useState<string>('30');
  const [popupDurationInput, setPopupDurationInput] = useState<string>('15s');

  const lastRenderSignatureRef = useRef<string>('');
  // Pre-rendered frame cache for Video: "Rendered" mode (bounded by MAX_RENDERED_CACHE_BYTES)
  const renderedFramesCacheRef = useRef<Map<number, { imageData: ImageData; asciiGrid?: any; bytes: number }>>(new Map());
  const renderedCacheBytesRef = useRef<number>(0);
  // Cached pre-dither adjustments buffer to avoid full-resolution recomputation when only algorithm/style params animate
  const adjustedBaseBufferRef = useRef<Uint8ClampedArray | null>(null);
  const lastAdjustmentsSigRef = useRef<string>('');
  const executeRenderPipelineRef = useRef<(overrideTime?: number) => Promise<void> | void>(() => {});

  useEffect(() => {
    if (isCreateAnimationPopupOpen) {
      setPopupFpsInput(String(fps || 30));
      setPopupDurationInput(`${Math.round(duration || 15)}s`);
    }
  }, [isCreateAnimationPopupOpen, fps, duration]);

  // Invalidate pre-rendered frame cache when parameters or tracks change.
  // Note: adjustedBaseBufferRef is NOT cleared when animationTracks/algoParams/effects/palette change,
  // because adjustmentsSig inside executeRenderPipeline accurately tracks whether upstream adjustments changed!
  useEffect(() => {
    renderedFramesCacheRef.current.clear();
    renderedCacheBytesRef.current = 0;
    lastRenderSignatureRef.current = '';
  }, [
    sourceImageData,
    sourceVideoUrl,
    algorithmId,
    algoParams,
    renderMode,
    asciiSettings,
    customCharsets,
    brightness,
    contrast,
    saturation,
    hue,
    gamma,
    blur,
    denoise,
    highlight,
    depth,
    workingPalette,
    previewPaletteId,
    savedPalettes,
    paletteDepth,
    paletteFlipped,
    paletteInverted,
    effects,
    previewQuality,
    animationTracks,
    duration,
    fps
  ]);

  // Maintain an offscreen canvas containing the current sourceImageData for backgroundMode: 'original'
  useEffect(() => {
    if (!sourceImageData) {
      sourceImageCanvasRef.current = null;
      return;
    }
    const can = sourceImageCanvasRef.current || document.createElement('canvas');
    if (can.width !== sourceImageData.width || can.height !== sourceImageData.height) {
      can.width = sourceImageData.width;
      can.height = sourceImageData.height;
    }
    const cCtx = can.getContext('2d');
    if (cCtx) {
      cCtx.putImageData(sourceImageData, 0, 0);
    }
    sourceImageCanvasRef.current = can;
  }, [sourceImageData]);

  // Only clear adjustedBaseBufferRef when actual source image dimensions/pixels change
  useEffect(() => {
    lastAdjustmentsSigRef.current = '';
    adjustedBaseBufferRef.current = null;
  }, [sourceImageData, sourceVideoUrl]);

  // Sync HTMLVideoElement frame if a video file was imported
  useEffect(() => {
    if (!sourceVideoUrl) {
      videoElRef.current = null;
      return;
    }
    const vid = document.createElement('video');
    vid.src = sourceVideoUrl;
    vid.muted = true;
    vid.playsInline = true;
    vid.crossOrigin = 'anonymous';
    vid.preload = 'auto';

    // When an asynchronous video seek finishes, re-run the render pipeline so the new video frame is drawn
    const handleSeeked = () => {
      lastRenderSignatureRef.current = '';
      lastAdjustmentsSigRef.current = '';
      executeRenderPipelineRef.current();
    };
    vid.addEventListener('seeked', handleSeeked);
    videoElRef.current = vid;

    return () => {
      vid.removeEventListener('seeked', handleSeeked);
      vid.pause();
      vid.src = '';
      try { vid.load(); } catch {}
      if (videoCanvasRef.current) {
        videoCanvasRef.current.width = 0;
        videoCanvasRef.current.height = 0;
      }
    };
  }, [sourceVideoUrl]);

  const currentParams = algoParams[algorithmId] ?? {
    threshold: 0.5,
    scale: 1.0,
    diffusionStrength: 1.0,
    serpentine: false,
    noiseAmount: 0.0
  };

  // Precompute steady-state signatures so 30-60 FPS playback avoids per-frame JSON.stringify churn
  const baseAlgoParamsSig = useMemo(() => JSON.stringify(currentParams), [currentParams]);
  const baseEffectsSig = useMemo(() => JSON.stringify(effects), [effects]);
  const baseAsciiSig = useMemo(
    () => (renderMode === 'ascii' ? JSON.stringify(asciiSettings) + ':' + (customCharsets?.length || 0) : ''),
    [renderMode, asciiSettings, customCharsets]
  );

  const dynamicStyleProps = useMemo(
    () => getDynamicStyleAnimatableProps(algorithmId),
    [algorithmId]
  );

  const handleConfirmCreateAnimation = useCallback(() => {
    const parsedFps = Math.max(1, Math.min(120, parseInt(popupFpsInput, 10) || 30));
    const numericDur = parseFloat(popupDurationInput.replace(/[^0-9.]/g, ''));
    const parsedDur = Math.max(1, !isNaN(numericDur) && numericDur > 0 ? numericDur : 15);
    setFps(parsedFps);
    setDuration(parsedDur);
    setCurrentTime(0);
    setHasConfiguredAnimation(true);
    setIsCreateAnimationPopupOpen(false);
  }, [popupFpsInput, popupDurationInput, setFps, setDuration, setCurrentTime, setHasConfiguredAnimation, setIsCreateAnimationPopupOpen]);

  // On mount, ensure initial image is fitted & centered in the visible workspace between topbar and rightbar
  useEffect(() => {
    if (!containerRef.current || !hasImage || !sourceImageData) return;
    const availW = containerRef.current.clientWidth - (sidebarWidth + 14);
    const availH = containerRef.current.clientHeight - 38;
    if (availW > 100 && availH > 100) {
      fitToViewport(availW, availH);
    }
  }, []);

  // Native { passive: false } Wheel Listener on Timeline so Ctrl + Wheel adjusts marker subdivisions instead of browser zoom
  useEffect(() => {
    const el = timelineGroupRef.current;
    if (!el || appMode !== 'animation' || !hasConfiguredAnimation) return;
    const handleNativeTimelineWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.deltaY < 0 ? 1 : -1;
        setMarkerZoomLevel((prev) => Math.max(1, Math.min(5, prev + delta)));
      }
    };
    el.addEventListener('wheel', handleNativeTimelineWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleNativeTimelineWheel);
  }, [appMode, hasConfiguredAnimation]);

  // Close speed popover on outside click
  useEffect(() => {
    if (!isSpeedMenuOpen) return;
    const handleClickOutside = (e: MouseEvent | PointerEvent) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(e.target as Node)) {
        setIsSpeedMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleClickOutside, true);
    window.addEventListener('mousedown', handleClickOutside, true);
    return () => {
      window.removeEventListener('pointerdown', handleClickOutside, true);
      window.removeEventListener('mousedown', handleClickOutside, true);
    };
  }, [isSpeedMenuOpen]);

  // Playback Clock: uses continuous HTML5 video decode (requestVideoFrameCallback with rAF fallback)
  // when a video source is active, eliminating 30fps keyframe-seek stalls on i3-3240T / WebKitGTK.
  useEffect(() => {
    if (appMode !== 'animation' || !isPlaying) return;
    let lastTs = performance.now();
    let localTime = useAppStore.getState().currentTime;
    let lastStoreTime = localTime;
    let lastFrameIdx = Math.round(localTime * (useAppStore.getState().fps || 30));
    let animId: number | null = null;
    let rvfcId: number | null = null;
    let stopped = false;

    const vid = sourceVideoUrl ? videoElRef.current : null;
    const supportsRvfc = Boolean(vid && typeof (vid as any).requestVideoFrameCallback === 'function');

    if (vid) {
      const initState = useAppStore.getState();
      const vidDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : (initState.duration || 1);
      const targetStart = initState.videoPlaybackMode === 'looped'
        ? localTime % vidDur
        : Math.min(localTime, Math.max(0, vidDur - 0.001));
      vid.loop = initState.videoPlaybackMode === 'looped';
      vid.playbackRate = Math.max(0.1, initState.playbackSpeed || 1);
      if (Math.abs(vid.currentTime - targetStart) > 0.08) {
        try { vid.currentTime = targetStart; } catch {}
      }
      vid.play().catch(() => {});
    }

    const scheduleNext = () => {
      if (stopped) return;
      if (vid && supportsRvfc) {
        rvfcId = (vid as any).requestVideoFrameCallback((now: number) => {
          void tick(now);
        });
      } else {
        animId = requestAnimationFrame((now) => {
          void tick(now);
        });
      }
    };

    const tick = async (now: number) => {
      if (stopped) return;
      const state = useAppStore.getState();
      if (!state.isPlaying || state.appMode !== 'animation') return;

      // If external action (e.g., Home/End/Scrub) changed currentTime, resync local clock
      if (Math.abs(state.currentTime - lastStoreTime) > 0.0005) {
        localTime = state.currentTime;
        if (vid) {
          const vidDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : (state.duration || 1);
          const seekT = state.videoPlaybackMode === 'looped' ? localTime % vidDur : Math.min(localTime, Math.max(0, vidDur - 0.001));
          if (Math.abs(vid.currentTime - seekT) > 0.08) {
            try { vid.currentTime = seekT; } catch {}
          }
        }
      }

      // Clamp single-frame dt to 0.25s max so slow frames or background tabs don't jump wildly
      const rawDt = Math.max(0, (now - lastTs) / 1000);
      const dt = Math.min(0.25, rawDt);
      lastTs = now;

      const speed = state.playbackSpeed || 1;
      const dur = Math.max(0.1, state.duration || 15);
      const activeFps = Math.max(1, state.fps || 30);
      let nextTime: number;
      if (vid && !vid.paused && !vid.ended && Number.isFinite(vid.currentTime)) {
        if (Math.abs(vid.playbackRate - speed) > 0.01) {
          vid.playbackRate = Math.max(0.1, speed);
        }
        vid.loop = state.videoPlaybackMode === 'looped';
        nextTime = vid.currentTime;
      } else {
        nextTime = localTime + dt * speed;
      }

      if (nextTime >= dur || (vid && vid.ended && state.videoPlaybackMode !== 'looped')) {
        if (state.videoPlaybackMode === 'looped') {
          nextTime = nextTime % dur;
          localTime = nextTime;
          lastStoreTime = Number(nextTime.toFixed(4));
          lastFrameIdx = Math.round(nextTime * activeFps);
          if (playheadDomRef.current) {
            playheadDomRef.current.style.left = `${(nextTime / dur) * 100}%`;
          }
          if (timecodeCurrentRef.current) {
            timecodeCurrentRef.current.textContent = formatTimecode(nextTime);
          }
          state.setCurrentTime(lastStoreTime);
          scheduleNext();
        } else {
          if (vid) vid.pause();
          localTime = dur;
          lastStoreTime = dur;
          if (playheadDomRef.current) {
            playheadDomRef.current.style.left = '100%';
          }
          if (timecodeCurrentRef.current) {
            timecodeCurrentRef.current.textContent = formatTimecode(dur);
          }
          state.setCurrentTime(dur);
          state.setIsPlaying(false);
        }
        return;
      }

      localTime = nextTime;

      // Update playhead DOM position directly at display refresh rate (zero React overhead)
      if (playheadDomRef.current) {
        playheadDomRef.current.style.left = `${Math.max(0, Math.min(100, (nextTime / dur) * 100))}%`;
      }
      if (timecodeCurrentRef.current) {
        timecodeCurrentRef.current.textContent = formatTimecode(nextTime);
      }

      // Only execute frame dither if we crossed a discrete timeline frame boundary
      const nextFrameIdx = Math.round(nextTime * activeFps);
      if (nextFrameIdx !== lastFrameIdx) {
        lastFrameIdx = nextFrameIdx;

        // Guard against IPC/worker pileup: skip tick if previous frame is still processing
        if (!isRenderingFrameRef.current) {
          isRenderingFrameRef.current = true;
          try {
            await executeRenderPipelineRef.current(nextTime);
          } finally {
            isRenderingFrameRef.current = false;
          }
        }

        // Throttle React state updates to every 4th frame (~7-8 fps instead of 30-60 fps)
        if (nextFrameIdx % 4 === 0) {
          lastStoreTime = Number(nextTime.toFixed(4));
          state.setCurrentTime(lastStoreTime);
        }
      }

      scheduleNext();
    };

    scheduleNext();
    return () => {
      stopped = true;
      if (animId !== null) cancelAnimationFrame(animId);
      if (vid && rvfcId !== null && typeof (vid as any).cancelVideoFrameCallback === 'function') {
        (vid as any).cancelVideoFrameCallback(rvfcId);
      }
      if (vid) {
        vid.pause();
      }
      // Sync exact final time on pause
      useAppStore.getState().setCurrentTime(Number(localTime.toFixed(4)));
    };
  }, [appMode, isPlaying, videoPlaybackMode, sourceVideoUrl]);

  // Full Timeline Keyboard Controls (Space/K for Play/Pause, Arrows/J/L for Frames, Home/End, Up/Down for Tracks, T for Add Track)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (appMode !== 'animation') return;

      const target = e.target as HTMLElement | null;

      // 1. Play / Pause (Space or K)
      // Must NOT scroll right sidebar; must toggle playback even when focused/cursor in timeline property popup or right sidebar
      if ((e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar' || e.key.toLowerCase() === 'k') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const isEditingText = Boolean(
          target &&
          !target.closest('.df-floating-property-editor') &&
          (
            target.closest('.modal-dialog, .df-create-anim-dialog, .dialog-modal') ||
            (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text' && target.id === 'style-search-input') ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable
          )
        );

        if (!isEditingText) {
          e.preventDefault();
          e.stopPropagation();
          togglePlay();
          return;
        }
      }

      // For non-Space timeline controls, ignore if focused inside inputs/textareas/selects
      if (
        target &&
        (
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          target.isContentEditable ||
          target.closest('input, textarea, select, [contenteditable="true"]')
        )
      ) {
        return;
      }

      if (!hasConfiguredAnimation) return;

      // 2. Step Backward / Forward (Left/Right Arrows or J/L)
      if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (e.shiftKey) {
            const next = Math.max(0, currentTime - 1.0);
            setCurrentTime(Number(next.toFixed(4)));
          } else {
            stepFrame(-1);
          }
          return;
        }
      }
      if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (e.shiftKey) {
            const next = Math.min(duration, currentTime + 1.0);
            setCurrentTime(Number(next.toFixed(4)));
          } else {
            stepFrame(1);
          }
          return;
        }
      }

      // 3. Jump to Start / End (Home / End)
      if (e.key === 'Home') {
        e.preventDefault();
        setCurrentTime(0);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        setCurrentTime(duration);
        return;
      }

      // 4. Jump playhead to start/end of selected track ([ or ])
      if (selectedTrackId && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const curTrack = animationTracks.find((t) => t.id === selectedTrackId);
        if (curTrack) {
          if (e.key === '[') {
            e.preventDefault();
            setCurrentTime(curTrack.startTime);
            return;
          }
          if (e.key === ']') {
            e.preventDefault();
            setCurrentTime(curTrack.endTime);
            return;
          }
        }
      }

      // 5. Select Previous / Next Track (Up / Down Arrows)
      if (e.key === 'ArrowUp' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (animationTracks.length > 0) {
          e.preventDefault();
          if (!selectedTrackId) {
            setSelectedTrackId(animationTracks[animationTracks.length - 1].id);
          } else {
            const idx = animationTracks.findIndex((t) => t.id === selectedTrackId);
            if (idx > 0) {
              setSelectedTrackId(animationTracks[idx - 1].id);
            } else {
              setSelectedTrackId(animationTracks[animationTracks.length - 1].id);
            }
          }
          return;
        }
      }
      if (e.key === 'ArrowDown' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        if (animationTracks.length > 0) {
          e.preventDefault();
          if (!selectedTrackId) {
            setSelectedTrackId(animationTracks[0].id);
          } else {
            const idx = animationTracks.findIndex((t) => t.id === selectedTrackId);
            if (idx >= 0 && idx < animationTracks.length - 1) {
              setSelectedTrackId(animationTracks[idx + 1].id);
            } else {
              setSelectedTrackId(animationTracks[0].id);
            }
          }
          return;
        }
      }

      // 6. Add Animated Property Track ('t' or 'T')
      if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        addAnimationTrack();
        return;
      }

      // 7. Track Escape, Delete, Duplicate
      if (e.key === 'Escape' && selectedTrackId) {
        setSelectedTrackId(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedTrackId) {
        e.preventDefault();
        removeAnimationTrack(selectedTrackId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedTrackId) {
        e.preventDefault();
        duplicateAnimationTrack(selectedTrackId);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    selectedTrackId,
    appMode,
    hasConfiguredAnimation,
    togglePlay,
    stepFrame,
    currentTime,
    duration,
    setCurrentTime,
    animationTracks,
    setSelectedTrackId,
    removeAnimationTrack,
    duplicateAnimationTrack,
    addAnimationTrack
  ]);

  // Increment version whenever pure dithered buffer updates so compare offscreen canvas syncs once
  const syncCompareCanvases = useCallback((dithered: ImageData, original: ImageData) => {
    if (!compareDitheredCanvasRef.current) {
      compareDitheredCanvasRef.current = document.createElement('canvas');
    }
    const dc = compareDitheredCanvasRef.current;
    if (syncedDitheredVersionRef.current !== compareDitheredVersionRef.current || dc.width !== dithered.width || dc.height !== dithered.height) {
      if (dc.width !== dithered.width || dc.height !== dithered.height) {
        dc.width = dithered.width;
        dc.height = dithered.height;
      }
      const dctx = dc.getContext('2d');
      if (dctx) dctx.putImageData(dithered, 0, 0);
      syncedDitheredVersionRef.current = compareDitheredVersionRef.current;
    }

    if (!compareOriginalCanvasRef.current) {
      compareOriginalCanvasRef.current = document.createElement('canvas');
    }
    const oc = compareOriginalCanvasRef.current;
    if (syncedOriginalDataRef.current !== original || oc.width !== original.width || oc.height !== original.height) {
      if (oc.width !== original.width || oc.height !== original.height) {
        oc.width = original.width;
        oc.height = original.height;
      }
      const octx = oc.getContext('2d');
      if (octx) octx.putImageData(original, 0, 0);
      syncedOriginalDataRef.current = original;
    }
    return { dc, oc };
  }, []);

  const blitCompareSplit = useCallback((ratio: number) => {
    const canvas = canvasRef.current;
    const dithered = lastDitheredImageRef.current;
    const original = sourceImageData;
    if (!canvas || !dithered || !original) return;
    const isAsciiActive = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
    if (isAsciiActive && lastAsciiGridRef.current && !isOriginalView) {
      const fullWidth = original.width;
      const fullHeight = original.height;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const maxAsciiScale = isPlaying ? 2 : 4;
      const maxDimensionScale = Math.min(
        maxAsciiScale,
        Math.floor(16384 / Math.max(fullWidth, 1)),
        Math.floor(16384 / Math.max(fullHeight, 1))
      );
      const asciiResScale = Math.max(1, Math.min(Math.max(1, maxDimensionScale), Math.round((zoom / 100) * dpr)));
      renderAsciiVectorToCanvas(
        lastAsciiGridRef.current,
        asciiSettings,
        canvas,
        asciiResScale,
        videoCanvasRef.current || sourceImageCanvasRef.current || proxyCanvasRef.current,
        ratio,
        effects,
        { frameIndex: 0, time: 0, fps: 30 }
      );
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { dc, oc } = syncCompareCanvases(dithered, original);
    const dstW = canvas.width;
    const dstH = canvas.height;
    if (dstW <= 0 || dstH <= 0) return;
    const srcSplitX = Math.max(0, Math.min(dc.width, Math.round(dc.width * ratio)));
    const origSplitX = Math.max(0, Math.min(oc.width, Math.round(oc.width * ratio)));
    const dstSplitX = Math.max(0, Math.min(dstW, Math.round(dstW * ratio)));
    ctx.imageSmoothingEnabled = Boolean(highQualityZoom && dstW < original.width);
    if (dstSplitX > 0 && srcSplitX > 0) {
      ctx.drawImage(dc, 0, 0, srcSplitX, dc.height, 0, 0, dstSplitX, dstH);
    }
    if (dstSplitX < dstW && origSplitX < oc.width) {
      ctx.drawImage(oc, origSplitX, 0, oc.width - origSplitX, oc.height, dstSplitX, 0, dstW - dstSplitX, dstH);
    }
  }, [sourceImageData, algorithmId, renderMode, isOriginalView, isPlaying, zoom, asciiSettings, effects, highQualityZoom, syncCompareCanvases]);

  const applySplitVisuals = useCallback((ratio: number) => {
    const r = Math.max(0.02, Math.min(0.98, ratio));
    splitRatioLiveRef.current = r;
    if (splitDividerRef.current) {
      splitDividerRef.current.style.left = `${r * 100}%`;
      splitDividerRef.current.toggleAttribute('data-centered', Math.abs(r - 0.5) < 0.004);
    }
    // Edge-aware badge fade based on actual screen px distance (hidden when zoomed out tiny)
    const lr = compareLayerRef.current?.getBoundingClientRect();
    const imgW = lr?.width || 400;
    const imgH = lr?.height || 300;
    const showBadges = imgW >= 220 && imgH >= 96;
    const splitPx = imgW * r;
    if (compareBadgeLeftRef.current) {
      const t = showBadges ? Math.max(0, Math.min(1, (splitPx - 28) / 72)) : 0;
      compareBadgeLeftRef.current.style.opacity = t.toFixed(3);
      compareBadgeLeftRef.current.style.setProperty('--badge-shift-x', `${((t - 1) * 8).toFixed(2)}px`);
    }
    if (compareBadgeRightRef.current) {
      const t = showBadges ? Math.max(0, Math.min(1, (imgW - splitPx - 28) / 72)) : 0;
      compareBadgeRightRef.current.style.opacity = t.toFixed(3);
      compareBadgeRightRef.current.style.setProperty('--badge-shift-x', `${((1 - t) * 8).toFixed(2)}px`);
    }
  }, []);

  const stopSplitAnimations = useCallback(() => {
    if (splitRafRef.current !== null) {
      window.cancelAnimationFrame(splitRafRef.current);
      splitRafRef.current = null;
    }
    if (splitAnimRafRef.current !== null) {
      window.cancelAnimationFrame(splitAnimRafRef.current);
      splitAnimRafRef.current = null;
    }
  }, []);

  const animateSplitTo = useCallback((target: number) => {
    stopSplitAnimations();
    const clampedTarget = Math.max(0.02, Math.min(0.98, target));
    let pos = splitRatioLiveRef.current;
    let vel = 0;
    let lastTime = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      // Critically-damped spring (fast, zero overshoot)
      const stiffness = 260;
      const damping = 32;
      const accel = (clampedTarget - pos) * stiffness - vel * damping;
      vel += accel * dt;
      pos += vel * dt;
      if (Math.abs(clampedTarget - pos) < 0.001 && Math.abs(vel) < 0.01) {
        pos = clampedTarget;
        applySplitVisuals(pos);
        blitCompareSplit(pos);
        splitAnimRafRef.current = null;
        setSplitRatio(pos);
        return;
      }
      applySplitVisuals(pos);
      blitCompareSplit(pos);
      splitAnimRafRef.current = window.requestAnimationFrame(step);
    };
    splitAnimRafRef.current = window.requestAnimationFrame(step);
  }, [stopSplitAnimations, applySplitVisuals, blitCompareSplit, setSplitRatio]);

  // Split Divider Dragging: imperative handle + badge fade + single-rAF blit + momentum coast
  useEffect(() => {
    if (!isDraggingSplitter) return;
    stopSplitAnimations();
    let smoothedVel = 0;
    let lastMoveX = splitRatioLiveRef.current;
    let lastMoveTime = performance.now();

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (!canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      let next = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
      // Subtle magnetic center detent when moving gently near 50%
      const now = performance.now();
      const dt = Math.max(0.001, (now - lastMoveTime) / 1000);
      const rawVel = (next - lastMoveX) / dt;
      smoothedVel = smoothedVel * 0.65 + rawVel * 0.35;
      lastMoveX = next;
      lastMoveTime = now;
      if (Math.abs(next - 0.5) < 0.012 && Math.abs(smoothedVel) < 0.8) {
        next = 0.5;
      }
      applySplitVisuals(next);
      if (splitRafRef.current === null) {
        splitRafRef.current = window.requestAnimationFrame(() => {
          splitRafRef.current = null;
          blitCompareSplit(splitRatioLiveRef.current);
        });
      }
    };

    const handleWindowMouseUp = () => {
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
        splitRafRef.current = null;
      }
      setIsDraggingSplitter(false);
      // Fast-flick inertia coast (only triggers on brisk throws)
      const idleMs = performance.now() - lastMoveTime;
      const releaseVel = idleMs > 60 ? 0 : Math.max(-3.5, Math.min(3.5, smoothedVel));
      if (Math.abs(releaseVel) > 0.45) {
        let pos = splitRatioLiveRef.current;
        let vel = releaseVel;
        let prevTime = performance.now();
        const coast = (now: number) => {
          const dt = Math.min(0.032, Math.max(0.001, (now - prevTime) / 1000));
          prevTime = now;
          pos += vel * dt;
          vel *= Math.exp(-dt * 9.5);
          if (pos <= 0.02 || pos >= 0.98) {
            pos = Math.max(0.02, Math.min(0.98, pos));
            vel = 0;
          }
          applySplitVisuals(pos);
          blitCompareSplit(pos);
          if (Math.abs(vel) < 0.02) {
            splitAnimRafRef.current = null;
            setSplitRatio(pos);
            return;
          }
          splitAnimRafRef.current = window.requestAnimationFrame(coast);
        };
        splitAnimRafRef.current = window.requestAnimationFrame(coast);
      } else {
        blitCompareSplit(splitRatioLiveRef.current);
        setSplitRatio(splitRatioLiveRef.current);
      }
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
        splitRafRef.current = null;
      }
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [isDraggingSplitter, setSplitRatio, blitCompareSplit, applySplitVisuals, stopSplitAnimations]);

  useEffect(() => {
    return () => stopSplitAnimations();
  }, [stopSplitAnimations]);

  // Unified Pointer-Event Viewport Panning with Pointer Capture & RAF Compositing
  const handleViewportPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (
      selectedTrackId &&
      floatingEditorRef.current &&
      !floatingEditorRef.current.contains(e.target as Node) &&
      !timelineGroupRef.current?.contains(e.target as Node)
    ) {
      setSelectedTrackId(null);
    }
    if (e.button !== 0 && e.button !== 1) return;
    if (isDraggingSplitter) return;
    const targetEl = e.target instanceof Element ? e.target : (e.target as Node)?.parentElement;
    if (isElementUI(targetEl)) return;

    e.preventDefault();
    cancelSmoothZoom();
    isDraggingRef.current = true;
    dragStartRef.current = { x: e.clientX - panRef.current.x, y: e.clientY - panRef.current.y };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    if (containerRef.current) {
      containerRef.current.style.cursor = 'grabbing';
    }
  }, [isDraggingSplitter, selectedTrackId, setSelectedTrackId]);

  const handleViewportPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    panRef.current = {
      x: e.clientX - dragStartRef.current.x,
      y: e.clientY - dragStartRef.current.y,
    };
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(() => {
        if (stageRef.current) {
          const currentZoom = useAppStore.getState().zoom;
          const basePct = cssZoomPctRef.current || 100;
          stageRef.current.style.transform =
            `translate3d(${panRef.current.x}px, ${panRef.current.y}px, 0) scale(${currentZoom / basePct})`;
          syncCompareOverlayRect();
        }
        rafIdRef.current = null;
      });
    }
  }, []);

  const handleViewportPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (containerRef.current) {
      containerRef.current.style.cursor = '';
    }
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    // Sync final position back to store once on release
    setPan(panRef.current.x, panRef.current.y);
  }, [setPan]);

  // Pointer-Centered Wheel Zoom on Main Canvas
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const applyTargetZoom = (
      newZoom: number,
      newPanX: number,
      newPanY: number,
      eased: boolean,
      smoothing: number
    ) => {
      const state = useAppStore.getState();
      if (!isWheelZoomingRef.current) {
        isWheelZoomingRef.current = true;
        setIsWheelZooming(true);
      }
      if (wheelZoomTimeoutRef.current) {
        clearTimeout(wheelZoomTimeoutRef.current);
      }

      const applyStageTransform = (px: number, py: number, z: number) => {
        if (stageRef.current) {
          const basePct = cssZoomPctRef.current || 100;
          stageRef.current.style.transform = `translate3d(${px}px, ${py}px, 0) scale(${z / basePct})`;
          syncCompareOverlayRect();
        }
      };

      if (eased) {
        const current = smoothZoomRef.current;
        if (current) {
          current.targetZoom = newZoom;
          current.targetPanX = newPanX;
          current.targetPanY = newPanY;
        } else {
          const smoothState = {
            targetZoom: newZoom,
            targetPanX: newPanX,
            targetPanY: newPanY,
            curZoom: state.zoom,
            curPanX: state.panX,
            curPanY: state.panY,
            rafId: null as number | null,
            lastTime: performance.now(),
          };
          smoothZoomRef.current = smoothState;

          const stepSmoothZoom = (now: number) => {
            const s = smoothZoomRef.current;
            if (!s) return;
            const dt = Math.min(0.05, Math.max(0.004, (now - s.lastTime) / 1000));
            s.lastTime = now;
            const glideRate = 22 / smoothing;
            const alpha = 1 - Math.exp(-glideRate * dt);

            s.curZoom += (s.targetZoom - s.curZoom) * alpha;
            s.curPanX += (s.targetPanX - s.curPanX) * alpha;
            s.curPanY += (s.targetPanY - s.curPanY) * alpha;

            const done =
              Math.abs(s.targetZoom - s.curZoom) < 0.35 &&
              Math.abs(s.targetPanX - s.curPanX) < 0.5 &&
              Math.abs(s.targetPanY - s.curPanY) < 0.5;

            if (done) {
              applyStageTransform(s.targetPanX, s.targetPanY, s.targetZoom);
              panRef.current = { x: s.targetPanX, y: s.targetPanY };
              smoothZoomRef.current = null;
              isWheelZoomingRef.current = false;
              setZoom(s.targetZoom);
              setPan(s.targetPanX, s.targetPanY);
              setIsWheelZooming(false);
              return;
            }

            // Pure GPU transform update — zero React re-renders during smooth zoom glide
            applyStageTransform(s.curPanX, s.curPanY, s.curZoom);
            s.rafId = requestAnimationFrame(stepSmoothZoom);
          };

          smoothState.rafId = requestAnimationFrame(stepSmoothZoom);
        }

        wheelZoomTimeoutRef.current = window.setTimeout(() => {
          if (!smoothZoomRef.current) {
            isWheelZoomingRef.current = false;
            setIsWheelZooming(false);
          }
          wheelZoomTimeoutRef.current = null;
        }, 180);
      } else {
        cancelSmoothZoom();
        applyStageTransform(newPanX, newPanY, newZoom);
        wheelZoomTimeoutRef.current = window.setTimeout(() => {
          isWheelZoomingRef.current = false;
          setIsWheelZooming(false);
          wheelZoomTimeoutRef.current = null;
        }, 80);
        setZoom(newZoom);
        setPan(newPanX, newPanY);
      }
    };

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const storedSettings = getStoredSettings();
      const zoomMode = normalizeViewportZoomMode(storedSettings.viewportZoomMode);
      const anchorOverride = normalizeViewportZoomAnchor(storedSettings.viewportZoomAnchor);
      const smoothing = clampZoomSmoothing(storedSettings.viewportZoomSmoothing);
      const state = useAppStore.getState();

      const activeSmooth = zoomMode === 'smooth' ? smoothZoomRef.current : null;
      const baseZoom = activeSmooth ? activeSmooth.targetZoom : state.zoom;
      const basePanX = activeSmooth ? activeSmooth.targetPanX : state.panX;
      const basePanY = activeSmooth ? activeSmooth.targetPanY : state.panY;

      const { newZoom, anchor, eased } = computeWheelZoom(baseZoom, e.deltaY, zoomMode, {
        speed: storedSettings.viewportZoomSpeed,
        anchorOverride,
      });
      if (newZoom === baseZoom) return;

      let newPanX = basePanX;
      let newPanY = basePanY;

      if (anchor === 'cursor') {
        let unpannedStageCenterX: number;
        let unpannedStageCenterY: number;

        if (stageRef.current) {
          const stageRect = stageRef.current.getBoundingClientRect();
          const curPx = activeSmooth ? activeSmooth.curPanX : state.panX;
          const curPy = activeSmooth ? activeSmooth.curPanY : state.panY;
          unpannedStageCenterX = (stageRect.left + stageRect.width / 2) - curPx;
          unpannedStageCenterY = (stageRect.top + stageRect.height / 2) - curPy;
        } else {
          const rect = container.getBoundingClientRect();
          const padRight = state.sidebarWidth + 14;
          const padTop = 38;
          const padBottom = (state.appMode === 'animation' && state.hasConfiguredAnimation) ? 252 : 0;
          unpannedStageCenterX = rect.left + (rect.width - padRight) / 2;
          unpannedStageCenterY = rect.top + padTop + (rect.height - padTop - padBottom) / 2;
        }

        const cursorX = e.clientX - unpannedStageCenterX;
        const cursorY = e.clientY - unpannedStageCenterY;
        const zoomRatio = newZoom / baseZoom;
        newPanX = Math.round(cursorX - (cursorX - basePanX) * zoomRatio);
        newPanY = Math.round(cursorY - (cursorY - basePanY) * zoomRatio);
      }

      applyTargetZoom(newZoom, newPanX, newPanY, eased, smoothing);
    };

    container.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleNativeWheel);
      cancelSmoothZoom();
      if (wheelZoomTimeoutRef.current) {
        clearTimeout(wheelZoomTimeoutRef.current);
      }
    };
  }, [setZoom, setPan, cancelSmoothZoom]);

  // Independent listener for menu / keyboard zoom-to events (1:1, Ctrl+=, Ctrl+-)
  useEffect(() => {
    const handleZoomToEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ zoom: number; panX?: number; panY?: number }>).detail;
      if (!detail || typeof detail.zoom !== 'number') return;
      const storedSettings = getStoredSettings();
      const zoomMode = normalizeViewportZoomMode(storedSettings.viewportZoomMode);
      const smoothing = clampZoomSmoothing(storedSettings.viewportZoomSmoothing);
      const state = useAppStore.getState();
      const targetPanX = typeof detail.panX === 'number' ? detail.panX : state.panX;
      const targetPanY = typeof detail.panY === 'number' ? detail.panY : state.panY;

      if (zoomMode !== 'smooth') {
        cancelSmoothZoom();
        setZoom(detail.zoom);
        setPan(targetPanX, targetPanY);
        return;
      }

      if (!isWheelZoomingRef.current) {
        isWheelZoomingRef.current = true;
        setIsWheelZooming(true);
      }
      if (wheelZoomTimeoutRef.current) {
        clearTimeout(wheelZoomTimeoutRef.current);
      }

      const current = smoothZoomRef.current;
      if (current) {
        current.targetZoom = detail.zoom;
        current.targetPanX = targetPanX;
        current.targetPanY = targetPanY;
      } else {
        const smoothState = {
          targetZoom: detail.zoom,
          targetPanX,
          targetPanY,
          curZoom: state.zoom,
          curPanX: state.panX,
          curPanY: state.panY,
          rafId: null as number | null,
          lastTime: performance.now(),
        };
        smoothZoomRef.current = smoothState;

        const stepSmoothZoom = (now: number) => {
          const s = smoothZoomRef.current;
          if (!s) return;
          const dt = Math.min(0.05, Math.max(0.004, (now - s.lastTime) / 1000));
          s.lastTime = now;
          const glideRate = 22 / smoothing;
          const alpha = 1 - Math.exp(-glideRate * dt);

          s.curZoom += (s.targetZoom - s.curZoom) * alpha;
          s.curPanX += (s.targetPanX - s.curPanX) * alpha;
          s.curPanY += (s.targetPanY - s.curPanY) * alpha;

          const done =
            Math.abs(s.targetZoom - s.curZoom) < 0.35 &&
            Math.abs(s.targetPanX - s.curPanX) < 0.5 &&
            Math.abs(s.targetPanY - s.curPanY) < 0.5;

          if (done) {
            if (stageRef.current) {
              const basePct = cssZoomPctRef.current || 100;
              stageRef.current.style.transform = `translate3d(${s.targetPanX}px, ${s.targetPanY}px, 0) scale(${s.targetZoom / basePct})`;
              syncCompareOverlayRect();
            }
            panRef.current = { x: s.targetPanX, y: s.targetPanY };
            smoothZoomRef.current = null;
            isWheelZoomingRef.current = false;
            setZoom(s.targetZoom);
            setPan(s.targetPanX, s.targetPanY);
            setIsWheelZooming(false);
            return;
          }

          if (stageRef.current) {
            const basePct = cssZoomPctRef.current || 100;
            stageRef.current.style.transform = `translate3d(${s.curPanX}px, ${s.curPanY}px, 0) scale(${s.curZoom / basePct})`;
            syncCompareOverlayRect();
          }
          s.rafId = requestAnimationFrame(stepSmoothZoom);
        };

        smoothState.rafId = requestAnimationFrame(stepSmoothZoom);
      }

      wheelZoomTimeoutRef.current = window.setTimeout(() => {
        if (!smoothZoomRef.current) {
          isWheelZoomingRef.current = false;
          setIsWheelZooming(false);
        }
        wheelZoomTimeoutRef.current = null;
      }, 180);
    };

    window.addEventListener('ditherforge_viewport_zoom_to', handleZoomToEvent);
    return () => {
      window.removeEventListener('ditherforge_viewport_zoom_to', handleZoomToEvent);
    };
  }, [setZoom, setPan, cancelSmoothZoom]);

  // Handle Both Image, Project (.ditherforge), and MP4/Video File Drops & Imports!
  const processMediaFile = useCallback((file: File) => {
    if (file.name.endsWith('.ditherforge') || (file.type === 'application/json' && file.name.endsWith('.json'))) {
      importProjectFile(file, useAppStore).then((res) => {
        if (res.success) {
          const projName = res.name || file.name.replace(/\.[^/.]+$/, '');
          useAppStore.getState().addToast(`Loaded project: ${projName}`, 'info');
        } else {
          useAppStore.getState().addToast(res.error || 'Failed to load project', 'error');
        }
      });
      return;
    }

    if (file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      const url = URL.createObjectURL(file);
      const vid = document.createElement('video');
      vid.preload = 'auto';
      vid.muted = true;
      vid.playsInline = true;
      vid.onerror = () => {
        try { URL.revokeObjectURL(url); } catch {}
        vid.src = '';
      };
      vid.src = url;
      vid.onloadeddata = () => {
        vid.currentTime = 0;
      };
      vid.onseeked = () => {
        const w = vid.videoWidth || 640;
        const h = vid.videoHeight || 360;
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (ctx) {
          ctx.drawImage(vid, 0, 0, w, h);
          const firstFrame = ctx.getImageData(0, 0, w, h);
          loadVideoSource(url, firstFrame, vid.duration || 10, file.name);
          if (containerRef.current) {
            fitToViewport(containerRef.current.clientWidth - (sidebarWidth + 14), containerRef.current.clientHeight - 38);
          }
        }
        vid.onseeked = null;
        vid.onerror = null;
        vid.src = '';
      };
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const offscreen = document.createElement('canvas');
        offscreen.width = img.naturalWidth;
        offscreen.height = img.naturalHeight;
        const ctx = offscreen.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
        loadImageFromData(imgData, file.name);
        if (containerRef.current) {
          fitToViewport(containerRef.current.clientWidth - (sidebarWidth + 14), containerRef.current.clientHeight - 38);
        }
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  }, [loadImageFromData, loadVideoSource, fitToViewport, sidebarWidth]);

  const workBufferRef = useRef<Uint8ClampedArray | null>(null);
  const compositeBufferRef = useRef<Uint8ClampedArray | null>(null);
  const proxyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const proxyCacheRef = useRef<{ source: ImageData; low: ImageData; mid: ImageData } | null>(null);
  const lastDitheredImageRef = useRef<ImageData | null>(null);
  const crossfadeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const crossfadeRafRef = useRef<number | null>(null);
  const crossfadeTimerRef = useRef<number | null>(null);
  const lastCrossfadeSourceRef = useRef<ImageData | null>(null);
  const lastCrossfadeKeyRef = useRef<string>('');
  const triggerCanvasCrossfade = useCallback((sourceCanvas: HTMLCanvasElement) => {
    const overlay = crossfadeCanvasRef.current;
    if (!overlay || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;
    if (crossfadeRafRef.current !== null) {
      window.cancelAnimationFrame(crossfadeRafRef.current);
      crossfadeRafRef.current = null;
    }
    if (crossfadeTimerRef.current !== null) {
      window.clearTimeout(crossfadeTimerRef.current);
      crossfadeTimerRef.current = null;
    }
    if (overlay.width !== sourceCanvas.width || overlay.height !== sourceCanvas.height) {
      overlay.width = sourceCanvas.width;
      overlay.height = sourceCanvas.height;
    }
    const octx = overlay.getContext('2d');
    if (!octx) return;
    octx.clearRect(0, 0, overlay.width, overlay.height);
    octx.drawImage(sourceCanvas, 0, 0);
    overlay.style.transition = 'none';
    overlay.style.opacity = '1';
    overlay.style.display = 'block';
    crossfadeRafRef.current = window.requestAnimationFrame(() => {
      crossfadeRafRef.current = window.requestAnimationFrame(() => {
        crossfadeRafRef.current = null;
        if (!crossfadeCanvasRef.current) return;
        crossfadeCanvasRef.current.style.transition = 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        crossfadeCanvasRef.current.style.opacity = '0';
      });
    });
    crossfadeTimerRef.current = window.setTimeout(() => {
      crossfadeTimerRef.current = null;
      if (crossfadeCanvasRef.current) {
        crossfadeCanvasRef.current.style.display = 'none';
      }
    }, 260);
  }, []);
  useEffect(() => {
    return () => {
      if (crossfadeRafRef.current !== null) window.cancelAnimationFrame(crossfadeRafRef.current);
      if (crossfadeTimerRef.current !== null) window.clearTimeout(crossfadeTimerRef.current);
    };
  }, []);
  const lastAsciiGridRef = useRef<any>(null);
  const renderNonceRef = useRef<number>(0);
  const isRenderingRef = useRef<boolean>(false);
  const pendingRenderRef = useRef<boolean>(false);
  const renderLogTimeRef = useRef<number>(0);
  // Dither fallback loader timing constants:
  // - SLOW_DITHER_SHOW_DELAY_MS: delay before showing logo so fast renders never flash
  // - MIN_ANVIL_VISIBLE_MS: minimum dwell duration once shown to prevent split-second flashes
  const SLOW_DITHER_SHOW_DELAY_MS = 300;
  const MIN_ANVIL_VISIBLE_MS = 450;

  const slowDitherTimerRef = useRef<number | null>(null);
  const anvilHideTimerRef = useRef<number | null>(null);
  const anvilShownAtRef = useRef<number>(0);
  const showSlowDitherAnvilRef = useRef<boolean>(false);
  const activeDitherCountRef = useRef<number>(0);
  const queuedRenderScheduledRef = useRef<boolean>(false);
  const firstRenderRef = useRef<boolean>(true);

  const appModeRef = useRef(appMode);
  appModeRef.current = appMode;

  const hideAnvilImmediate = useCallback(() => {
    if (slowDitherTimerRef.current !== null) {
      window.clearTimeout(slowDitherTimerRef.current);
      slowDitherTimerRef.current = null;
    }
    if (anvilHideTimerRef.current !== null) {
      window.clearTimeout(anvilHideTimerRef.current);
      anvilHideTimerRef.current = null;
    }
    if (showSlowDitherAnvilRef.current) {
      showSlowDitherAnvilRef.current = false;
      setShowSlowDitherAnvil(false);
      if (useAppStore.getState().appActivity.kind === 'dithering') {
        useAppStore.getState().setAppActivity({ kind: 'idle' });
      }
    }
  }, []);

  const isRenderActiveOrQueued = useCallback(() => {
    return (
      activeDitherCountRef.current > 0 ||
      isRenderingRef.current ||
      pendingRenderRef.current ||
      queuedRenderScheduledRef.current
    );
  }, []);

  const revealAnvil = useCallback(() => {
    // Never show the fallback logo in Animation mode
    if (appModeRef.current === 'animation') {
      hideAnvilImmediate();
      return;
    }
    if (anvilHideTimerRef.current !== null) {
      window.clearTimeout(anvilHideTimerRef.current);
      anvilHideTimerRef.current = null;
    }
    if (!showSlowDitherAnvilRef.current) {
      showSlowDitherAnvilRef.current = true;
      anvilShownAtRef.current = performance.now();
      setShowSlowDitherAnvil(true);
      useAppStore.getState().setAppActivity({ kind: 'dithering', label: 'Dithering…' });
    }
  }, [hideAnvilImmediate]);

  const scheduleHideAnvil = useCallback(() => {
    if (appModeRef.current === 'animation') {
      hideAnvilImmediate();
      return;
    }

    // Only wait while a render is actively running or queued—never block on mouse hold
    if (isRenderActiveOrQueued()) {
      return;
    }

    if (slowDitherTimerRef.current !== null) {
      window.clearTimeout(slowDitherTimerRef.current);
      slowDitherTimerRef.current = null;
    }

    if (!showSlowDitherAnvilRef.current) {
      return;
    }

    const elapsedVisible = performance.now() - anvilShownAtRef.current;
    const remainingDwell = Math.max(0, MIN_ANVIL_VISIBLE_MS - elapsedVisible);

    if (remainingDwell === 0) {
      if (anvilHideTimerRef.current !== null) {
        window.clearTimeout(anvilHideTimerRef.current);
        anvilHideTimerRef.current = null;
      }
      showSlowDitherAnvilRef.current = false;
      setShowSlowDitherAnvil(false);
      if (useAppStore.getState().appActivity.kind === 'dithering') {
        useAppStore.getState().setAppActivity({ kind: 'idle' });
      }
    } else if (anvilHideTimerRef.current === null) {
      anvilHideTimerRef.current = window.setTimeout(() => {
        anvilHideTimerRef.current = null;
        showSlowDitherAnvilRef.current = false;
        setShowSlowDitherAnvil(false);
        if (useAppStore.getState().appActivity.kind === 'dithering') {
          useAppStore.getState().setAppActivity({ kind: 'idle' });
        }
      }, remainingDwell);
    }
  }, [hideAnvilImmediate, isRenderActiveOrQueued]);

  const startDitherTimer = useCallback(() => {
    if (appModeRef.current === 'animation') {
      return;
    }

    if (anvilHideTimerRef.current !== null) {
      window.clearTimeout(anvilHideTimerRef.current);
      anvilHideTimerRef.current = null;
    }

    // Always start a fresh 300ms countdown for this specific render
    if (slowDitherTimerRef.current !== null) {
      window.clearTimeout(slowDitherTimerRef.current);
      slowDitherTimerRef.current = null;
    }

    activeDitherCountRef.current += 1;

    // Skip the fallback timer on the very first render after app boot so the
    // anvil logo never flashes while the initial image is still loading
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }

    if (showSlowDitherAnvilRef.current) {
      return;
    }

    slowDitherTimerRef.current = window.setTimeout(() => {
      slowDitherTimerRef.current = null;
      if (appModeRef.current !== 'animation' && activeDitherCountRef.current > 0) {
        revealAnvil();
      }
    }, SLOW_DITHER_SHOW_DELAY_MS);
  }, [revealAnvil]);

  const finishDitherTimer = useCallback((hasQueuedRender = false) => {
    activeDitherCountRef.current = Math.max(0, activeDitherCountRef.current - 1);

    // Always cancel this render's 300ms timer when it completes; any queued render starts its own fresh 300ms timer
    if (slowDitherTimerRef.current !== null) {
      window.clearTimeout(slowDitherTimerRef.current);
      slowDitherTimerRef.current = null;
    }

    if (activeDitherCountRef.current === 0 && !hasQueuedRender) {
      scheduleHideAnvil();
    }
  }, [scheduleHideAnvil]);

  const executeRenderPipeline = useCallback(async (overrideTime?: number, preRender = false) => {
    const addDevLog = useAppStore.getState().addDevLog;
    const canvas = canvasRef.current;
    if (!canvas || !sourceImageData) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (isRenderingRef.current) {
      if (!preRender) {
        pendingRenderRef.current = true;
      }
      return;
    }
    isRenderingRef.current = true;
    queuedRenderScheduledRef.current = false;

    // Throttled render log — max once per 500ms during active rendering
    const now = performance.now();
    const lastRenderLog = renderLogTimeRef.current ?? 0;
    if (preRender || now - lastRenderLog > 500) {
      renderLogTimeRef.current = now;
      const w = sourceImageData.width;
      const h = sourceImageData.height;
      addDevLog('info', 'render', `Execute render pipeline ${w}x${h} preRender=${preRender} mode=${appMode} quality=${previewQuality}`);
    }

    const currentNonce = ++renderNonceRef.current;
    let didStartTimer = false;
    try {

    const fullWidth = sourceImageData.width;
    const fullHeight = sourceImageData.height;

    const liveZoom = useAppStore.getState().zoom;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const isAsciiActiveEarly = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
    // Cap vector ASCII backing scale during active playback to keep HD 2500 fill-rate fast and RAM bounded
    const maxAsciiScale = isPlaying ? 2 : 4;
    // Cap canvas dimensions so huge zoom levels (up to 3200%) never exceed GPU/browser canvas limits (16384px) or cause memory allocation failure
    const maxDimensionScale = Math.min(
      maxAsciiScale,
      Math.floor(16384 / Math.max(fullWidth, 1)),
      Math.floor(16384 / Math.max(fullHeight, 1))
    );
    const asciiResolutionScale = isAsciiActiveEarly
      ? Math.max(1, Math.min(Math.max(1, maxDimensionScale), Math.round((liveZoom / 100) * dpr)))
      : 1;
    const targetCanvasW = isAsciiActiveEarly ? Math.round(fullWidth * asciiResolutionScale) : fullWidth;
    const targetCanvasH = isAsciiActiveEarly ? Math.round(fullHeight * asciiResolutionScale) : fullHeight;

    const activeTime = typeof overrideTime === 'number' ? overrideTime : useAppStore.getState().currentTime;

    // Video: frames are cached on-demand at full resolution with LRU byte eviction
    // First render of a frame is stored; subsequent loops/scrubs hit the cache instantly
    const frameIndex = appMode === 'animation' ? Math.round(activeTime * fps) : 0;
    if (appMode === 'animation' && !showBeforeAfter && !isOriginalView) {
      const cache = renderedFramesCacheRef.current;
      const cachedFrame = cache.get(frameIndex);
      if (
        cachedFrame &&
        cachedFrame.imageData.width === fullWidth &&
        cachedFrame.imageData.height === fullHeight
      ) {
        // Refresh LRU order
        cache.delete(frameIndex);
        cache.set(frameIndex, cachedFrame);
        if (isAsciiActiveEarly && cachedFrame.asciiGrid) {
          lastAsciiGridRef.current = cachedFrame.asciiGrid;
          if (canvas.width !== targetCanvasW || canvas.height !== targetCanvasH) {
            canvas.width = targetCanvasW;
            canvas.height = targetCanvasH;
          }
          renderAsciiVectorToCanvas(
            cachedFrame.asciiGrid,
            asciiSettings,
            canvas,
            asciiResolutionScale,
            videoCanvasRef.current || sourceImageCanvasRef.current || proxyCanvasRef.current,
            undefined,
            effects,
            { frameIndex, time: activeTime, fps }
          );
        } else {
          if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
            canvas.width = fullWidth;
            canvas.height = fullHeight;
          }
          ctx.putImageData(cachedFrame.imageData, 0, 0);
        }
        lastRenderedFullImageRef.current = cachedFrame.imageData;
        return;
      }
    }

    let effectiveQuality = previewQuality;

    // If a video source is active, grab current video frame if ready
    let activeBaseImage = sourceImageData;
    if (sourceVideoUrl && videoElRef.current && videoElRef.current.readyState >= 2) {
      const vid = videoElRef.current;
      const targetVidTime = activeTime % (vid.duration || duration || 1);
      // Only issue a seek when paused/scrubbing; active playback decodes sequentially via vid.play()
      if (!isPlaying && !vid.seeking && Math.abs(vid.currentTime - targetVidTime) > 0.04) {
        vid.currentTime = targetVidTime;
      }
      if (!videoCanvasRef.current) {
        videoCanvasRef.current = document.createElement('canvas');
      }
      const vCan = videoCanvasRef.current;
      let targetW = fullWidth;
      let targetH = fullHeight;
      if (effectiveQuality === 'low') {
        const s = Math.min(0.25, 640 / Math.max(fullWidth, fullHeight));
        targetW = Math.max(16, Math.round(fullWidth * s));
        targetH = Math.max(16, Math.round(fullHeight * s));
      } else if (effectiveQuality === 'mid') {
        const s = Math.min(0.50, 1280 / Math.max(fullWidth, fullHeight));
        targetW = Math.max(16, Math.round(fullWidth * s));
        targetH = Math.max(16, Math.round(fullHeight * s));
      }
      if (vCan.width !== targetW || vCan.height !== targetH) {
        vCan.width = targetW;
        vCan.height = targetH;
      }
      const vCtx = vCan.getContext('2d', { willReadFrequently: true });
      if (vCtx) {
        vCtx.clearRect(0, 0, targetW, targetH);
        vCtx.drawImage(vid, 0, 0, targetW, targetH);
        activeBaseImage = vCtx.getImageData(0, 0, targetW, targetH);
      }
    }

    let renderSource = activeBaseImage;
    // Quick mode renders at full resolution, just-in-time — no downsampling, no quality loss
    // Rendered mode uses full resolution (effectiveQuality = 'full')
    // Proxy quality reduction only applies to still-image preview (low/mid), not animation playback
    const isAsciiActive = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
    const isQuickPlayback = (appMode === 'animation' && isPlaying) || isAsciiActive;
    if (isAsciiActive) {
      effectiveQuality = 'full';
    }
    if (!sourceVideoUrl && !isQuickPlayback) {
      if (!proxyCacheRef.current || proxyCacheRef.current.source !== activeBaseImage) {
        const lowScale = Math.min(0.25, 640 / Math.max(fullWidth, fullHeight));
        const midScale = Math.min(0.50, 1280 / Math.max(fullWidth, fullHeight));
        proxyCacheRef.current = {
          source: activeBaseImage,
          low: createScaledProxyImageData(activeBaseImage, lowScale),
          mid: createScaledProxyImageData(activeBaseImage, midScale)
        };
      }
      if (effectiveQuality === 'low' && proxyCacheRef.current) {
        renderSource = proxyCacheRef.current.low;
      } else if (effectiveQuality === 'mid' && proxyCacheRef.current) {
        renderSource = proxyCacheRef.current.mid;
      }
    }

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

    const effAlgoParams: Record<string, any> = { ...currentParams };
    const effEffects = effects.map((e) => ({ ...e, params: { ...e.params } }));
    let animatedNoiseActive = false;

    const effAsciiSettings =
      renderMode === 'ascii'
        ? {
            ...asciiSettings,
            injectedChars: asciiSettings.injectedChars.slice(),
            algoParams: { ...asciiSettings.algoParams },
            asciiEffects: asciiSettings.asciiEffects.map((e) => ({
              ...e,
              params: { ...e.params }
            }))
          }
        : asciiSettings;

    if (appMode === 'animation') {
      for (const track of animationTracks) {
        if (!track.category || !track.property) continue;
        if (activeTime >= track.startTime && activeTime <= track.endTime) {
          const span = Math.max(0.001, track.endTime - track.startTime);
          const rawProgress = (activeTime - track.startTime) / span;
          const eased = applyEasing(rawProgress, track.easing);
          const val = track.fromValue + (track.toValue - track.fromValue) * eased;

          if (track.category === 'style' && track.property.startsWith('ascii.') && renderMode === 'ascii') {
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
          } else if (track.category === 'adjustments') {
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
            if (track.property === 'depth') {
              effDepth = Math.round(val);
            } else {
              effAlgoParams[track.property] = val;
              if (track.property === 'noiseAmount' || track.property === 'noise' || track.property === 'randomVal') {
                effAlgoParams.noiseAmount = val;
                effAlgoParams.noise = val;
                effAlgoParams.randomVal = val;
                animatedNoiseActive = true;
              }
            }
          } else if (track.category === 'effects') {
            const [effectId, paramKey] = track.property.split('.');
            const targetEffect = effEffects.find((e) => e.id === effectId);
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

    const paletteSig =
      (previewPaletteId || '') +
      ':' +
      (workingPalette?.length || 0) +
      ':' +
      (effPaletteDepth || 0) +
      ':' +
      effPaletteHueShift.toFixed(2) +
      ':' +
      effPaletteCycle +
      ':' +
      paletteFlipped +
      ':' +
      paletteInverted;

    const renderSig = [
      sourceImageData.width,
      sourceImageData.height,
      sourceImageData.data[0],
      algorithmId,
      effectiveQuality,
      effBrightness.toFixed(2),
      effContrast.toFixed(2),
      effSaturation.toFixed(2),
      effHue.toFixed(2),
      effGamma.toFixed(2),
      effBlur.toFixed(2),
      effDenoise.toFixed(2),
      effHighlight.toFixed(2),
      effDepth,
      paletteSig,
      appMode === 'animation' && animationTracks.length > 0 ? JSON.stringify(effAlgoParams) : baseAlgoParamsSig,
      appMode === 'animation' && animationTracks.length > 0 ? JSON.stringify(effEffects) : baseEffectsSig,
      sourceVideoUrl ? frameIndex : '',
      appMode === 'animation'
        ? frameIndex
        : '',
      (algorithmId.startsWith('ascii-') || renderMode === 'ascii') ? 'ascii' : 'dither',
      renderMode === 'ascii'
        ? (appMode === 'animation' && animationTracks.length > 0
            ? JSON.stringify(effAsciiSettings) + ':' + (customCharsets?.length || 0)
            : baseAsciiSig)
        : ''
    ].join('::');

    if (renderSig === lastRenderSignatureRef.current) {
      return;
    }
    lastRenderSignatureRef.current = renderSig;

    // Start wall-clock timer BEFORE proxy generation & heavy buffer work
    const t0 = performance.now();
    startDitherTimer();
    didStartTimer = true;

    // Skip 4-15ms setTimeout(0) stall during animation playback/scrubbing
    if (appMode !== 'animation' && !isPlaying && !isScrubbingTimeline) {
      await new Promise((r) => setTimeout(r, 0));
      if (currentNonce !== renderNonceRef.current) {
        return;
      }
    }

    const width = renderSource.width;
    const height = renderSource.height;
    const len = renderSource.data.length;

    if (!workBufferRef.current || workBufferRef.current.length !== len) {
      workBufferRef.current = new Uint8ClampedArray(len);
    }

    const effNoise = effAlgoParams.noiseAmount ?? effAlgoParams.noise ?? 0;

    // Avoid unnecessary full-resolution recomputation:
    // If only Threshold or algorithm/style/effect params are changing, reuse the pre-dither adjusted buffer!
    const adjustmentsSig = [
      width,
      height,
      sourceVideoUrl
        ? activeTime.toFixed(2)
        : (sourceImageData as any).__cacheId ??
          `${sourceImageData.data[0]}_${sourceImageData.data[Math.min(100, len - 1)]}_${sourceImageData.width}x${sourceImageData.height}`,
      effBrightness.toFixed(3),
      effContrast.toFixed(3),
      effSaturation.toFixed(3),
      effHue.toFixed(3),
      effGamma.toFixed(3),
      effBlur.toFixed(3),
      effDenoise.toFixed(3),
      effHighlight.toFixed(3),
      effNoise.toFixed(3)
    ].join('::');

    if (
      adjustedBaseBufferRef.current &&
      adjustedBaseBufferRef.current.length === len &&
      lastAdjustmentsSigRef.current === adjustmentsSig
    ) {
      // Unaffected intermediate processing result reused!
      workBufferRef.current.set(adjustedBaseBufferRef.current);
    } else {
      if (!adjustedBaseBufferRef.current || adjustedBaseBufferRef.current.length !== len) {
        adjustedBaseBufferRef.current = new Uint8ClampedArray(len);
      }
      adjustedBaseBufferRef.current.set(renderSource.data);

      applyTweaksFast(adjustedBaseBufferRef.current, width, height, {
        brightness: effBrightness / 100,
        contrast: effContrast / 100,
        saturation: effSaturation / 100,
        gamma: effGamma,
        hue: effHue
      });

      if (effBlur > 0 || effDenoise > 0 || effHighlight !== 0) {
        applyExtendedAdjustments(
          adjustedBaseBufferRef.current,
          width,
          height,
          effBlur,
          effDenoise,
          effHighlight
        );
      }

      if (effNoise > 0) {
        const seedOffset = animatedNoiseActive && appMode === 'animation' ? frameIndex * 1337 : 42;
        const amp = effNoise * 110;
        const buf = adjustedBaseBufferRef.current;
        for (let i = 0; i < len; i += 4) {
          const hash = Math.sin((i >> 2) * 12.9898 + seedOffset) * 43758.5453;
          const n = (hash - Math.floor(hash) - 0.5) * amp;
          buf[i] = Math.max(0, Math.min(255, buf[i] + n));
          buf[i + 1] = Math.max(0, Math.min(255, buf[i + 1] + n));
          buf[i + 2] = Math.max(0, Math.min(255, buf[i + 2] + n));
        }
      }

      lastAdjustmentsSigRef.current = adjustmentsSig;
      workBufferRef.current.set(adjustedBaseBufferRef.current);
    }

    const workingData = workBufferRef.current;

    const getEffectivePalette = (): number[][] => {
      let base: number[][];
      if (previewPaletteId) {
        const previewPal =
          BUILTIN_PALETTES.find((p: any) => p.id === previewPaletteId) ||
          savedPalettes.find((p) => p.id === previewPaletteId);
        base = previewPal ? previewPal.colors : workingPalette;
      } else {
        base =
          workingPalette && workingPalette.length > 0 ? workingPalette : BUILTIN_PALETTES[0].colors;
      }
      let sliced = base.slice(
        0,
        Math.max(2, Math.min(effPaletteDepth || base.length, base.length))
      );
      if (effPaletteCycle !== 0 && sliced.length > 1) {
        const shift = ((effPaletteCycle % sliced.length) + sliced.length) % sliced.length;
        sliced = [...sliced.slice(shift), ...sliced.slice(0, shift)];
      }
      if (effPaletteHueShift !== 0) {
        sliced = sliced.map((c) => {
          const [nr, ng, nb] = shiftRgbHue(c[0], c[1], c[2], effPaletteHueShift);
          return [nr, ng, nb, c[3] ?? 255];
        });
      }
      return sliced;
    };

    const palette = getEffectivePalette();
    const ditherImageData = new ImageData(workingData as any, width, height);
    const mappedControls = {
      ...effAlgoParams,
      bleed: (effAlgoParams.bleedFraction ?? 0) / 100,
      smoothing: effAlgoParams.smoothing ?? effAlgoParams.smoothingFactor ?? effAlgoParams.smoothness,
      scale: effAlgoParams.scale ?? 1.0,
      noise: effNoise,
      noiseAmount: effNoise,
      randomVal: effNoise
    };

    // Route through Web Worker (browser mode) or Rust IPC (Tauri) so heavy
    // algorithms like camo/voronoi-cellular/riemersma never block the main UI thread.
    // Clone buffer so workingData is not detached by transferable postMessage
    const workerResponse = await ditherWorkerClient.execute({
      buffer: ditherImageData.data.slice().buffer,
      width,
      height,
      algorithmId,
      palette,
      params: mappedControls,
      tweaks: {
        brightness: effAlgoParams.brightness ?? 0,
        contrast: effAlgoParams.contrast ?? 0,
        saturation: effAlgoParams.saturation ?? 0,
        gamma: effAlgoParams.gamma ?? 1
      },
      effects: effEffects,
      // Note: pre-adjustments and noise were already applied to workingData above;
      // pass frameIndex via params.temporalSeed so effects in worker/Rust stay deterministic
      // without double-applying temporal grain.
      temporal: undefined,
      renderMode,
      asciiSettings: (algorithmId.startsWith('ascii-') || renderMode === 'ascii') ? effAsciiSettings : undefined,
      customCharsets,
      frameIndex,
      time: activeTime,
      fps,
      previewScale: fullWidth > 0 ? width / fullWidth : 1,
      isExport: false,
      coalesce: isPlaying || isScrubbingTimeline || isDraggingSlider
    });

    if (workerResponse.dropped) {
      return;
    }

    let finalImageData = ditherImageData;
    if (workerResponse.success && workerResponse.buffer) {
      // Zero-copy adoption of returned worker ArrayBuffer (avoids 8.3 MB memcpy per 1080p frame)
      finalImageData = new ImageData(new Uint8ClampedArray(workerResponse.buffer), width, height);
      if (workerResponse.asciiGrid) {
        lastAsciiGridRef.current = workerResponse.asciiGrid;
      } else if (!isAsciiActive) {
        lastAsciiGridRef.current = null;
      }
    }

    const bridgeResult = {
      backend: 'js',
      elapsedMs: workerResponse.elapsedMs ?? 0
    };

    if (currentNonce !== renderNonceRef.current) {
      return;
    }

    // Fallback paint yield: if synchronous main-thread work exceeded the show delay
    // without yielding, force the logo to paint before continuing.
    if (performance.now() - t0 >= SLOW_DITHER_SHOW_DELAY_MS && !showSlowDitherAnvilRef.current) {
      revealAnvil();
      await new Promise((r) => setTimeout(r, 0));
      if (currentNonce !== renderNonceRef.current) {
        return;
      }
    }

    // Effects are already executed once inside dither.worker.ts (browser) or Rust / fallback
    // inside ditherWorkerClient.runRustPipeline (Tauri). Do not re-apply on main thread.

    const elapsedMs = performance.now() - t0;
    lastRenderMsValueRef.current = elapsedMs;
    const nowWall = performance.now();
    // Throttle Zustand store updates of lastRenderMs during active playback/scrubbing/slider dragging
    // to prevent TopMenuBar & sibling re-render storms while dragging sliders.
    const shouldUpdateStats =
      (!isPlaying && !isScrubbingTimeline && !isDraggingSlider) ||
      nowWall - lastRenderMsUpdateWallRef.current >= (isDraggingSlider ? 250 : 200);
    if (shouldUpdateStats) {
      lastRenderMsUpdateWallRef.current = nowWall;
      setLastRenderMs(elapsedMs);
      const st = useAppStore.getState();
      const nextBackend = EngineBridge.getLastBackend() as 'rust' | 'js' | 'js-fallback';
      if (st.activeBackend !== nextBackend) st.setActiveBackend(nextBackend);
      if (st.backendError !== EngineBridge.lastError) st.setBackendError(EngineBridge.lastError);
    }

    // Store in Rendered frame cache (strictly bounded to 128 MB)
    if (
      appMode === 'animation' &&
      width === fullWidth &&
      height === fullHeight
    ) {
      const frameBytes = len;
      if (frameBytes <= MAX_RENDERED_CACHE_BYTES) {
        const cache = renderedFramesCacheRef.current;
        if (cache.has(frameIndex)) {
          const old = cache.get(frameIndex);
          cache.delete(frameIndex);
          renderedCacheBytesRef.current = Math.max(0, renderedCacheBytesRef.current - (old?.bytes ?? frameBytes));
        }
        while (
          cache.size > 0 &&
          (renderedCacheBytesRef.current + frameBytes > MAX_RENDERED_CACHE_BYTES || cache.size >= 360)
        ) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey === undefined) break;
          const evicted = cache.get(oldestKey);
          cache.delete(oldestKey);
          if (evicted) {
            renderedCacheBytesRef.current = Math.max(
              0,
              renderedCacheBytesRef.current - evicted.bytes
            );
          }
        }
        cache.set(
          frameIndex,
          {
            imageData: new ImageData(new Uint8ClampedArray(finalImageData.data), fullWidth, fullHeight),
            asciiGrid: isAsciiActive ? lastAsciiGridRef.current : undefined,
            bytes: frameBytes
          }
        );
        renderedCacheBytesRef.current += frameBytes;
      }
    }

    lastDitheredImageRef.current = finalImageData;
    compareDitheredVersionRef.current += 1;
    lastRenderSignatureRef.current = renderSig;

    const drawToCanvas = (imgData: ImageData) => {
      if (width === fullWidth && height === fullHeight) {
        if (!showBeforeAfter && !isOriginalView) {
          lastRenderedFullImageRef.current = imgData;
        }
        if (isAsciiActive && lastAsciiGridRef.current && !isOriginalView) {
          if (canvas.width !== targetCanvasW || canvas.height !== targetCanvasH) {
            canvas.width = targetCanvasW;
            canvas.height = targetCanvasH;
          }
          renderAsciiVectorToCanvas(
            lastAsciiGridRef.current,
            effAsciiSettings,
            canvas,
            asciiResolutionScale,
            videoCanvasRef.current || sourceImageCanvasRef.current || proxyCanvasRef.current,
            showBeforeAfter ? splitRatio : undefined,
            effEffects,
            { frameIndex, time: activeTime, fps, palette }
          );
        } else {
          const resampled = isWheelZooming
            ? { data: imgData.data, width: fullWidth, height: fullHeight }
            : resampleViewportImageData(
                imgData.data,
                fullWidth,
                fullHeight,
                liveZoom,
                dpr,
                viewportPixelHandling,
                highQualityZoom
              );
          try {
            if (resampled.width === fullWidth && resampled.height === fullHeight) {
              if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
                canvas.width = fullWidth;
                canvas.height = fullHeight;
              }
              ctx.putImageData(imgData, 0, 0);
            } else {
              const outImg = new ImageData(
                new Uint8ClampedArray(resampled.data),
                resampled.width,
                resampled.height
              );
              if (canvas.width !== resampled.width || canvas.height !== resampled.height) {
                canvas.width = resampled.width;
                canvas.height = resampled.height;
              }
              ctx.putImageData(outImg, 0, 0);
            }
          } catch {
            if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
              canvas.width = fullWidth;
              canvas.height = fullHeight;
            }
            ctx.putImageData(imgData, 0, 0);
          }
        }
      } else {
        if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
          canvas.width = fullWidth;
          canvas.height = fullHeight;
        }
        if (!proxyCanvasRef.current) {
          proxyCanvasRef.current = document.createElement('canvas');
        }
        const offscreen = proxyCanvasRef.current;
        if (offscreen.width !== width || offscreen.height !== height) {
          offscreen.width = width;
          offscreen.height = height;
        }
        const offCtx = offscreen.getContext('2d');
        if (offCtx) {
          offCtx.putImageData(imgData, 0, 0);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(offscreen, 0, 0, fullWidth, fullHeight);
        }
      }
    };

    if (!preRender) {
      const firstPal = workingPalette?.[0]?.join(',') || '';
      const lastPal = workingPalette?.[workingPalette.length - 1]?.join(',') || '';
      const crossfadeKey = `${algorithmId}|${renderMode}|${previewPaletteId || ''}|${paletteInverted ? 1 : 0}|${paletteFlipped ? 1 : 0}|${paletteDepth}|${workingPalette?.length || 0}:${firstPal}:${lastPal}`;
      const isMeaningfulChange =
        lastCrossfadeSourceRef.current !== null &&
        (lastCrossfadeSourceRef.current !== sourceImageData || lastCrossfadeKeyRef.current !== crossfadeKey);
      lastCrossfadeSourceRef.current = sourceImageData;
      lastCrossfadeKeyRef.current = crossfadeKey;
      if (
        isMeaningfulChange &&
        !isDraggingSlider &&
        !isDraggingSplitter &&
        !isWheelZoomingRef.current &&
        !isPlaying &&
        !isScrubbingTimeline &&
        areAnimationsEnabled()
      ) {
        triggerCanvasCrossfade(canvas);
      }

      if (width === fullWidth && height === fullHeight) {
        lastRenderedFullImageRef.current = finalImageData;
      }
      if (isOriginalView) {
        drawToCanvas(renderSource);
      } else if (showBeforeAfter) {
        if (!isAsciiActive && renderSource === sourceImageData && width === fullWidth && height === fullHeight && canvas.width > 0 && canvas.height > 0) {
          if (canvas.width !== fullWidth && liveZoom >= 100) {
            canvas.width = fullWidth;
            canvas.height = fullHeight;
          }
          const { dc, oc } = syncCompareCanvases(finalImageData, renderSource);
          const ctx2 = canvas.getContext('2d');
          if (ctx2) {
            const ratio = splitRatioLiveRef.current;
            const dstW = canvas.width;
            const dstH = canvas.height;
            const srcSplitX = Math.max(0, Math.min(dc.width, Math.round(dc.width * ratio)));
            const dstSplitX = Math.max(0, Math.min(dstW, Math.round(dstW * ratio)));
            ctx2.imageSmoothingEnabled = Boolean(highQualityZoom && dstW < fullWidth);
            if (dstSplitX > 0 && srcSplitX > 0) {
              ctx2.drawImage(dc, 0, 0, srcSplitX, dc.height, 0, 0, dstSplitX, dstH);
            }
            if (dstSplitX < dstW && srcSplitX < oc.width) {
              ctx2.drawImage(oc, srcSplitX, 0, oc.width - srcSplitX, oc.height, dstSplitX, 0, dstW - dstSplitX, dstH);
            }
          }
        } else {
          if (!compositeBufferRef.current || compositeBufferRef.current.length !== len) {
            compositeBufferRef.current = new Uint8ClampedArray(len);
          }
          compositeBufferRef.current.set(finalImageData.data);
          const comp = compositeBufferRef.current;
          const splitX = Math.round(width * splitRatioLiveRef.current);
          const originalData = renderSource.data;
          for (let y = 0; y < height; y++) {
            const rowOffset = y * width;
            for (let x = splitX; x < width; x++) {
              const idx = (rowOffset + x) * 4;
              comp[idx] = originalData[idx];
              comp[idx + 1] = originalData[idx + 1];
              comp[idx + 2] = originalData[idx + 2];
              comp[idx + 3] = originalData[idx + 3];
            }
          }
          drawToCanvas(new ImageData(comp as any, width, height));
        }
      } else {
        drawToCanvas(finalImageData);
      }

      // First real image render completed: dismiss the initial 3D anvil boot-loader overlay
      const dismissBoot = (window as any).__dismissBootAnvil;
      if (typeof dismissBoot === 'function') {
        const bootState = (window as any).__DF_BOOT_STATE__;
        if (bootState && bootState.status === 'pending') {
          console.warn('[BootAnvil] Dismissing without verified first frame (status: pending)');
        }
        dismissBoot();
        (window as any).__dismissBootAnvil = null;
      }
    }
  } finally {
    isRenderingRef.current = false;
    const hasQueuedRender = pendingRenderRef.current;
    if (hasQueuedRender) {
      queuedRenderScheduledRef.current = true;
      pendingRenderRef.current = false;
    } else {
      queuedRenderScheduledRef.current = false;
    }

    if (didStartTimer) {
      finishDitherTimer(hasQueuedRender);
    } else if (!hasQueuedRender) {
      scheduleHideAnvil();
    }

    if (hasQueuedRender) {
      requestAnimationFrame(() => {
        executeRenderPipelineRef.current();
      });
    }
  }
  }, [
    sourceImageData,
    sourceVideoUrl,
    previewQuality,
    appMode,
    isPlaying,
    isScrubbingTimeline,
    duration,
    fps,
    animationTracks,
    brightness,
    contrast,
    saturation,
    hue,
    gamma,
    blur,
    denoise,
    highlight,
    depth,
    workingPalette,
    previewPaletteId,
    savedPalettes,
    paletteDepth,
    algorithmId,
    currentParams,
    effects,
    renderMode,
    asciiSettings,
    customCharsets,
    baseAlgoParamsSig,
    baseEffectsSig,
    baseAsciiSig,
    paletteFlipped,
    paletteInverted,
    isDraggingSlider,
    setLastRenderMs,
    startDitherTimer,
    finishDitherTimer,
    scheduleHideAnvil,
    triggerCanvasCrossfade
  ]);

  executeRenderPipelineRef.current = executeRenderPipeline;

  // Lightweight split-screen composite update: when splitRatio, showBeforeAfter, or isOriginalView change
  // composite directly from cached dithered result without re-executing full dithering pipeline.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceImageData || isRenderingRef.current) return;
    const isAsciiActive = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
    // During active wheel/smooth zoom, avoid expensive CPU resampling on every frame,
    // EXCEPT if the canvas is currently holding a downsampled buffer and we zoomed back >= 100%
    // (immediately restore full-res so zooming in never stretches a tiny buffer).
    if (isWheelZooming) {
      if (!isAsciiActive || isOriginalView) {
        const fullW = sourceImageData.width;
        const fullH = sourceImageData.height;
        const fullImg = lastRenderedFullImageRef.current;
        if (zoom >= 100 && fullImg && (canvas.width !== fullW || canvas.height !== fullH)) {
          const ctxImmediate = canvas.getContext('2d');
          if (ctxImmediate) {
            canvas.width = fullW;
            canvas.height = fullH;
            ctxImmediate.putImageData(fullImg, 0, 0);
          }
        }
      }
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dithered = lastDitheredImageRef.current;
    if (!dithered) return;

    const fullWidth = sourceImageData.width;
    const fullHeight = sourceImageData.height;
    const width = dithered.width;
    const height = dithered.height;
    const len = width * height * 4;

    const drawToCanvas = (imgData: ImageData) => {
      if (width === fullWidth && height === fullHeight) {
        if (!showBeforeAfter && !isOriginalView) {
          lastRenderedFullImageRef.current = imgData;
        }
        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const maxAsciiScale = isPlaying ? 2 : 4;
        const maxDimensionScale = Math.min(
          maxAsciiScale,
          Math.floor(16384 / Math.max(fullWidth, 1)),
          Math.floor(16384 / Math.max(fullHeight, 1))
        );
        const asciiResScale = isAsciiActive
          ? Math.max(1, Math.min(Math.max(1, maxDimensionScale), Math.round((zoom / 100) * dpr)))
          : 1;
        if (isAsciiActive && lastAsciiGridRef.current && !isOriginalView) {
          const targetW = Math.round(fullWidth * asciiResScale);
          const targetH = Math.round(fullHeight * asciiResScale);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          renderAsciiVectorToCanvas(
            lastAsciiGridRef.current,
            asciiSettings,
            canvas,
            asciiResScale,
            videoCanvasRef.current || sourceImageCanvasRef.current || proxyCanvasRef.current,
            showBeforeAfter ? splitRatio : undefined,
            effects,
            { frameIndex: 0, time: 0, fps: 30 }
          );
        } else {
          const resampled = isWheelZooming
            ? { data: imgData.data, width: fullWidth, height: fullHeight }
            : resampleViewportImageData(
                imgData.data,
                fullWidth,
                fullHeight,
                zoom,
                dpr,
                viewportPixelHandling,
                highQualityZoom
              );
          try {
            if (resampled.width === fullWidth && resampled.height === fullHeight) {
              if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
                canvas.width = fullWidth;
                canvas.height = fullHeight;
              }
              ctx.putImageData(imgData, 0, 0);
            } else {
              const outImg = new ImageData(
                new Uint8ClampedArray(resampled.data),
                resampled.width,
                resampled.height
              );
              if (canvas.width !== resampled.width || canvas.height !== resampled.height) {
                canvas.width = resampled.width;
                canvas.height = resampled.height;
              }
              ctx.putImageData(outImg, 0, 0);
            }
          } catch {
            if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
              canvas.width = fullWidth;
              canvas.height = fullHeight;
            }
            ctx.putImageData(imgData, 0, 0);
          }
        }
      } else {
        if (canvas.width !== fullWidth || canvas.height !== fullHeight) {
          canvas.width = fullWidth;
          canvas.height = fullHeight;
        }
        if (!proxyCanvasRef.current) {
          proxyCanvasRef.current = document.createElement('canvas');
        }
        const offscreen = proxyCanvasRef.current;
        if (offscreen.width !== width || offscreen.height !== height) {
          offscreen.width = width;
          offscreen.height = height;
        }
        const offCtx = offscreen.getContext('2d');
        if (offCtx) {
          offCtx.putImageData(imgData, 0, 0);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(offscreen, 0, 0, fullWidth, fullHeight);
        }
      }
    };

    if (isOriginalView) {
      drawToCanvas(new ImageData(new Uint8ClampedArray(sourceImageData.data), fullWidth, fullHeight));
    } else if (showBeforeAfter) {
      if (canvas.width !== fullWidth && zoom >= 100) {
        canvas.width = fullWidth;
        canvas.height = fullHeight;
      }
      blitCompareSplit(splitRatio);
    } else {
      drawToCanvas(dithered);
    }
  }, [showBeforeAfter, splitRatio, isOriginalView, sourceImageData, zoom, algorithmId, renderMode, asciiSettings, viewportPixelHandling, highQualityZoom, isWheelZooming, blitCompareSplit]);

  // Clean up slow dither & dwell timers on unmount
  useEffect(() => {
    return () => {
      if (slowDitherTimerRef.current !== null) {
        window.clearTimeout(slowDitherTimerRef.current);
        slowDitherTimerRef.current = null;
      }
      if (anvilHideTimerRef.current !== null) {
        window.clearTimeout(anvilHideTimerRef.current);
        anvilHideTimerRef.current = null;
      }
    };
  }, []);

  // Immediately clear any fallback logo when entering Animation mode
  useEffect(() => {
    appModeRef.current = appMode;
    if (appMode === 'animation') {
      hideAnvilImmediate();
    }
  }, [appMode, hideAnvilImmediate]);

  useEffect(() => {
    if (!sourceImageData) return;
    if (isPlaying) return; // Dedicated animation loop drives playback ticks directly

    if (viewportUpdateMode === 'debounce' && !isScrubbingTimeline) {
      if (isDraggingSlider) {
        return;
      }
      const timer = window.setTimeout(() => {
        executeRenderPipeline();
      }, 140);
      return () => clearTimeout(timer);
    }

    if (isDraggingSlider) {
      // Give the main thread adaptive breathing room scaled to recent render time so
      // RightSidebar slider dragging stays silky at 60/120fps even on heavy algorithms.
      const delayMs = Math.max(0, Math.min(180, Math.round(lastRenderMsValueRef.current * 0.75)));
      if (delayMs === 0) {
        const rafId = requestAnimationFrame(() => {
          executeRenderPipeline();
        });
        return () => cancelAnimationFrame(rafId);
      }
      const timerId = window.setTimeout(() => {
        executeRenderPipeline();
      }, delayMs);
      return () => clearTimeout(timerId);
    }

    executeRenderPipeline();
  }, [
    sourceImageData,
    currentTime,
    viewportUpdateMode,
    isDraggingSlider,
    isPlaying,
    isScrubbingTimeline,
    executeRenderPipeline
  ]);

  // Default markerZoomLevel = 3 => 16 subdivisions (17 ticks total: 5 major, 4 medium, 8 minor)
  const subdivisions = useMemo(() => 4 * Math.pow(2, markerZoomLevel - 1), [markerZoomLevel]);

  const rulerTicks = useMemo(() => {
    const count = subdivisions + 1;
    return Array.from({ length: count }, (_, idx) => {
      const pct = (idx / subdivisions) * 100;
      const timeVal = (idx / subdivisions) * duration;
      const isMajor = idx % Math.max(1, subdivisions / 4) === 0;
      const isMedium = !isMajor && idx % Math.max(1, subdivisions / 8) === 0;
      return { idx, pct, timeVal, isMajor, isMedium };
    });
  }, [subdivisions, duration]);

  // Smooth 60/120fps Playhead Scrubbing & Click-to-Seek
  // Cancels stale queued emits and keeps the glide alive across mouseup on single clicks.
  const startScrubSweep = useCallback((restart = false) => {
    if (restart && scrubRafRef.current !== null) {
      cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    } else if (scrubRafRef.current !== null) {
      return;
    }
    scrubLastFrameTimeRef.current = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.max(0.001, Math.min(0.05, (now - scrubLastFrameTimeRef.current) / 1000));
      scrubLastFrameTimeRef.current = now;

      // Apply quick-flick release momentum only when coasting (zero bounce, clamped to [0, 100])
      if (scrubCoastActiveRef.current) {
        const vel = scrubVelocityPctPerSecRef.current;
        const nextDest = Math.max(0, Math.min(100, scrubTargetPctRef.current + vel * dtSec));
        scrubTargetPctRef.current = nextDest;
        scrubVelocityPctPerSecRef.current = vel * Math.exp(-dtSec * 7.5);
        if (Math.abs(scrubVelocityPctPerSecRef.current) < 2.5 || nextDest === 0 || nextDest === 100) {
          scrubVelocityPctPerSecRef.current = 0;
          scrubCoastActiveRef.current = false;
        }
      }

      const destPct = scrubTargetPctRef.current;
      const cur = scrubCurrentPctRef.current;
      const diff = destPct - cur;

      if (!scrubCoastActiveRef.current && Math.abs(diff) < 0.04) {
        scrubCurrentPctRef.current = destPct;
        if (playheadDomRef.current) {
          playheadDomRef.current.style.left = `${destPct.toFixed(3)}%`;
        }
        if (timecodeCurrentRef.current) {
          timecodeCurrentRef.current.textContent = formatTimecode((destPct / 100) * duration);
        }
        if (scrubPendingEmitRef.current !== null) {
          window.clearTimeout(scrubPendingEmitRef.current);
          scrubPendingEmitRef.current = null;
        }
        const finalTime = (destPct / 100) * duration;
        scrubRafRef.current = null;
        setCurrentTime(finalTime);
        return;
      }

      const k = 1 - Math.exp(-dtSec * 22);
      const next = cur + diff * k;
      scrubCurrentPctRef.current = next;

      if (playheadDomRef.current) {
        playheadDomRef.current.style.left = `${next.toFixed(3)}%`;
      }
      if (timecodeCurrentRef.current) {
        timecodeCurrentRef.current.textContent = formatTimecode((next / 100) * duration);
      }

      // Only emit live store updates while actively dragging (keeps click-to-seek glides zero-lag)
      if (isScrubbingRef.current && now - scrubLastEmitTimeRef.current >= 80) {
        scrubLastEmitTimeRef.current = now;
        const nextTime = (next / 100) * duration;
        if (scrubPendingEmitRef.current !== null) {
          window.clearTimeout(scrubPendingEmitRef.current);
        }
        scrubPendingEmitRef.current = window.setTimeout(() => {
          scrubPendingEmitRef.current = null;
          setCurrentTime(nextTime);
        }, 0);
      }

      scrubRafRef.current = requestAnimationFrame(tick);
    };

    scrubRafRef.current = requestAnimationFrame(tick);
  }, [duration, setCurrentTime]);

  const updateScrubFromClientX = useCallback((clientX: number, disableClip = false, flushImmediate = false) => {
    const el = timelineInnerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const usableW = Math.max(1, rect.width);
    let ratio = Math.max(0, Math.min(1, (clientX - rect.left) / usableW));

    // Subtle magnetic clip onto ruler markers (within 0.78% of any marker)
    if (!disableClip) {
      const nearestTickIdx = Math.round(ratio * subdivisions);
      const tickRatio = nearestTickIdx / subdivisions;
      if (Math.abs(ratio - tickRatio) < 0.0078) {
        ratio = tickRatio;
      }
    }

    const nextPct = ratio * 100;
    const now = performance.now();
    // Seed start position only when no glide animation is currently in flight
    if (scrubRafRef.current === null) {
      const curTime = useAppStore.getState().currentTime;
      const curRatio = duration > 0 ? Math.max(0, Math.min(1, curTime / duration)) : 0;
      scrubCurrentPctRef.current = curRatio * 100;
      scrubVelocityPctPerSecRef.current = 0;
    } else if (!flushImmediate && scrubLastMoveTimeRef.current > 0) {
      const moveDtMs = Math.max(4, now - scrubLastMoveTimeRef.current);
      const instantVel = ((nextPct - scrubTargetPctRef.current) / moveDtMs) * 1000;
      const clampedVel = Math.max(-240, Math.min(240, instantVel));
      scrubVelocityPctPerSecRef.current =
        scrubVelocityPctPerSecRef.current * 0.45 + clampedVel * 0.55;
    }

    scrubCoastActiveRef.current = false;
    if (!flushImmediate) {
      scrubLastMoveTimeRef.current = now;
    }
    scrubTargetPctRef.current = nextPct;

    if (flushImmediate) {
      // Cancel any stale mid-drag emit
      if (scrubPendingEmitRef.current !== null) {
        window.clearTimeout(scrubPendingEmitRef.current);
        scrubPendingEmitRef.current = null;
      }
      // Engage momentum ONLY on a quick flick (fresh velocity above threshold)
      const isFreshFlick =
        now - scrubLastMoveTimeRef.current <= 90 &&
        Math.abs(scrubVelocityPctPerSecRef.current) >= 48;
      if (isFreshFlick) {
        scrubCoastActiveRef.current = true;
        startScrubSweep(false);
      } else {
        scrubVelocityPctPerSecRef.current = 0;
        if (Math.abs(nextPct - scrubCurrentPctRef.current) >= 0.04) {
          startScrubSweep(false);
        } else {
          scrubCurrentPctRef.current = nextPct;
          if (playheadDomRef.current) {
            playheadDomRef.current.style.left = `${nextPct.toFixed(3)}%`;
          }
          setCurrentTime(ratio * duration);
        }
      }
    } else {
      startScrubSweep(false);
    }
  }, [duration, subdivisions, setCurrentTime, startScrubSweep]);

  useEffect(() => {
    isScrubbingRef.current = isScrubbingTimeline;
    if (!isScrubbingTimeline) return;
    const onMove = (e: MouseEvent) => updateScrubFromClientX(e.clientX, e.shiftKey, false);
    const onUp = (e: MouseEvent) => {
      isScrubbingRef.current = false;
      updateScrubFromClientX(e.clientX, e.shiftKey, true);
      setIsScrubbingTimeline(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isScrubbingTimeline, updateScrubFromClientX]);

  // Clean up playhead glide & track momentum animations on unmount only
  useEffect(() => {
    return () => {
      if (scrubRafRef.current !== null) {
        cancelAnimationFrame(scrubRafRef.current);
        scrubRafRef.current = null;
      }
      if (scrubPendingEmitRef.current !== null) {
        window.clearTimeout(scrubPendingEmitRef.current);
        scrubPendingEmitRef.current = null;
      }
      if (trackMomentumRafRef.current !== null) {
        cancelAnimationFrame(trackMomentumRafRef.current);
        trackMomentumRafRef.current = null;
      }
      trackMomentumFlushRef.current = null;
    };
  }, []);

  // Soft Magnetic Snapping: blends smoothly into snap targets (no hard teleport/frame skips)
  // while locking exact on close proximity or release.
  const snapTimeValue = useCallback((val: number, ignoreTrackId: string, disableSnap: boolean, hardSnap = false) => {
    const clamped = Math.max(0, Math.min(duration, val));
    if (disableSnap) return Number(clamped.toFixed(3));
    const stepTime = duration / Math.max(1, subdivisions);
    const threshold = Math.min(duration * 0.0108, stepTime * 0.168);

    const targets: number[] = [currentTime];
    for (const tick of rulerTicks) {
      targets.push(tick.timeVal);
    }
    for (const tr of animationTracks) {
      if (tr.id === ignoreTrackId) continue;
      targets.push(tr.startTime, tr.endTime);
    }

    let best = clamped;
    let bestDist = threshold;
    let found = false;
    for (const target of targets) {
      const dist = Math.abs(clamped - target);
      if (dist <= bestDist) {
        bestDist = dist;
        best = target;
        found = true;
      }
    }
    if (!found) return Number(clamped.toFixed(3));

    if (hardSnap || bestDist <= threshold * 0.35) {
      return Number(best.toFixed(3));
    }

    // Smooth cubic magnetic handshake between 35%..100% of threshold radius (zero hard step)
    const t = 1 - (bestDist - threshold * 0.35) / Math.max(1e-6, threshold * 0.65);
    const pull = t * t * (3 - 2 * t) * 0.864;
    return Number((clamped + (best - clamped) * pull).toFixed(3));
  }, [duration, subdivisions, currentTime, rulerTicks, animationTracks]);

  const snapTimeValueRef = useRef(snapTimeValue);
  snapTimeValueRef.current = snapTimeValue;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const updateAnimationTrackRef = useRef(updateAnimationTrack);
  updateAnimationTrackRef.current = updateAnimationTrack;
  const setSelectedTrackIdRef = useRef(setSelectedTrackId);
  setSelectedTrackIdRef.current = setSelectedTrackId;
  const setIsDraggingSliderRef = useRef(setIsDraggingSlider);
  setIsDraggingSliderRef.current = setIsDraggingSlider;

  // Track Bar Dragging & Resizing — direct-DOM smooth interpolation (like SmoothSlider / playhead).
  // Uses refs so store commits during drag NEVER tear down/reset the active drag animation.
  useLayoutEffect(() => {
    if (!draggingTrackBar) return;
    // If a previous track flick-coast is still running, finish/commit it immediately before starting new drag
    if (trackMomentumRafRef.current !== null) {
      cancelAnimationFrame(trackMomentumRafRef.current);
      trackMomentumRafRef.current = null;
      trackMomentumFlushRef.current?.();
      trackMomentumFlushRef.current = null;
    }
    setIsDraggingSliderRef.current(true);

    const barId = draggingTrackBar.id;
    let didMove = draggingTrackBar.didMove;
    let targetStart = draggingTrackBar.origStart;
    let targetEnd = draggingTrackBar.origEnd;
    let displayStart = draggingTrackBar.origStart;
    let displayEnd = draggingTrackBar.origEnd;
    let lastFrameTime = 0;
    let lastStoreCommit = 0;
    let lastMoveTime = 0;
    let lastMoveStart = draggingTrackBar.origStart;
    let velSecPerSec = 0;

    const writeBarDOM = (start: number, end: number) => {
      const barEl = trackBarRefs.current.get(barId);
      const dur = durationRef.current;
      if (!barEl || dur <= 0) return;
      const leftPct = Math.max(0, Math.min(100, (start / dur) * 100));
      const widthPct = Math.max(2, Math.min(100 - leftPct, ((end - start) / dur) * 100));
      barEl.style.left = `${leftPct.toFixed(3)}%`;
      barEl.style.width = `${widthPct.toFixed(3)}%`;
    };
    writeBarDOM(displayStart, displayEnd);

    const commitToStore = (start: number, end: number, force = false) => {
      const now = performance.now();
      if (!force && now - lastStoreCommit < 110) return;
      lastStoreCommit = now;
      if (draggingTrackBar.mode === 'move') {
        updateAnimationTrackRef.current(barId, {
          startTime: Number(start.toFixed(2)),
          endTime: Number(end.toFixed(2))
        });
      } else if (draggingTrackBar.mode === 'start') {
        updateAnimationTrackRef.current(barId, { startTime: Number(start.toFixed(2)) });
      } else if (draggingTrackBar.mode === 'end') {
        updateAnimationTrackRef.current(barId, { endTime: Number(end.toFixed(2)) });
      }
    };

    const stepAnim = (now: number) => {
      const dt = lastFrameTime
        ? Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000))
        : 1 / 60;
      lastFrameTime = now;
      const k = 1 - Math.exp(-dt * 28);

      displayStart += (targetStart - displayStart) * k;
      displayEnd += (targetEnd - displayEnd) * k;

      const settled =
        Math.abs(targetStart - displayStart) < 0.002 &&
        Math.abs(targetEnd - displayEnd) < 0.002;
      if (settled) {
        displayStart = targetStart;
        displayEnd = targetEnd;
      }

      writeBarDOM(displayStart, displayEnd);
      commitToStore(targetStart, targetEnd, false);

      if (!settled) {
        trackDragRafRef.current = requestAnimationFrame(stepAnim);
      } else {
        trackDragRafRef.current = null;
        lastFrameTime = 0;
      }
    };

    const kickAnim = () => {
      if (trackDragRafRef.current === null) {
        lastFrameTime = 0;
        trackDragRafRef.current = requestAnimationFrame(stepAnim);
      }
    };

    const updateTargetFromClientX = (clientX: number, shiftKey: boolean, hardSnap = false) => {
      const el = timelineInnerRef.current;
      const dur = durationRef.current;
      if (!el || dur <= 0) return;
      const dx = clientX - draggingTrackBar.startX;
      if (Math.abs(dx) > 3 && !didMove) {
        didMove = true;
      }
      const rect = el.getBoundingClientRect();
      const usableW = Math.max(1, rect.width);
      const dt = (dx / usableW) * dur;
      const minSpan = Math.max(0.1, Number((dur * 0.03).toFixed(2)));
      const snap = snapTimeValueRef.current;

      if (draggingTrackBar.mode === 'move') {
        const len = draggingTrackBar.origEnd - draggingTrackBar.origStart;
        const rawStart = Math.max(0, Math.min(dur - len, draggingTrackBar.origStart + dt));
        const rawEnd = rawStart + len;
        // Let either start edge or end edge shake hands with the closest snap target
        const snappedStart = snap(rawStart, barId, shiftKey, hardSnap);
        const snappedEnd = snap(rawEnd, barId, shiftKey, hardSnap);
        const dStart = Math.abs(snappedStart - rawStart);
        const dEnd = Math.abs(snappedEnd - rawEnd);
        let nextStart = rawStart;
        if (dStart > 0 && (dEnd === 0 || dStart <= dEnd)) {
          nextStart = snappedStart;
        } else if (dEnd > 0) {
          nextStart = snappedEnd - len;
        }
        nextStart = Math.max(0, Math.min(dur - len, nextStart));
        targetStart = Number(nextStart.toFixed(3));
        targetEnd = Number((nextStart + len).toFixed(3));
      } else if (draggingTrackBar.mode === 'start') {
        const rawStart = Math.max(0, Math.min(draggingTrackBar.origEnd - minSpan, draggingTrackBar.origStart + dt));
        targetStart = Math.max(0, Math.min(draggingTrackBar.origEnd - minSpan, snap(rawStart, barId, shiftKey, hardSnap)));
        targetEnd = draggingTrackBar.origEnd;
      } else if (draggingTrackBar.mode === 'end') {
        const rawEnd = Math.min(dur, Math.max(draggingTrackBar.origStart + minSpan, draggingTrackBar.origEnd + dt));
        targetStart = draggingTrackBar.origStart;
        targetEnd = Math.min(dur, Math.max(draggingTrackBar.origStart + minSpan, snap(rawEnd, barId, shiftKey, hardSnap)));
      }
      kickAnim();
    };

    const onMove = (e: MouseEvent) => {
      const prevStart = targetStart;
      updateTargetFromClientX(e.clientX, e.shiftKey, false);
      const now = performance.now();
      if (draggingTrackBar.mode === 'move' && lastMoveTime > 0) {
        const dtMs = Math.max(4, now - lastMoveTime);
        const instantVel = ((targetStart - lastMoveStart) / dtMs) * 1000;
        const dur = durationRef.current || 1;
        const clampedVel = Math.max(-dur * 2.2, Math.min(dur * 2.2, instantVel));
        velSecPerSec = velSecPerSec * 0.45 + clampedVel * 0.55;
      } else {
        velSecPerSec = 0;
      }
      lastMoveTime = now;
      lastMoveStart = targetStart;
      void prevStart;
    };

    const onUp = (e: MouseEvent) => {
      if (trackDragRafRef.current !== null) {
        cancelAnimationFrame(trackDragRafRef.current);
        trackDragRafRef.current = null;
      }
      const now = performance.now();
      const dur = durationRef.current;
      const len = draggingTrackBar.origEnd - draggingTrackBar.origStart;
      const isQuickFlick =
        draggingTrackBar.mode === 'move' &&
        dur > 0 &&
        now - lastMoveTime <= 90 &&
        Math.abs(velSecPerSec) >= dur * 0.28;

      if (isQuickFlick) {
        let coastStart = displayStart;
        let coastVel = velSecPerSec;
        let lastCoastTime = 0;
        const maxStart = Math.max(0, dur - len);
        coastingTrackBarIdRef.current = barId;
        const finalizeCoast = (snapAtEnd: boolean) => {
          let finalStart = Math.max(0, Math.min(maxStart, coastStart));
          if (snapAtEnd) {
            const snap = snapTimeValueRef.current;
            const sStart = snap(finalStart, barId, e.shiftKey, true);
            const sEnd = snap(finalStart + len, barId, e.shiftKey, true);
            const dStart = Math.abs(sStart - finalStart);
            const dEnd = Math.abs(sEnd - (finalStart + len));
            if (dStart > 0 && (dEnd === 0 || dStart <= dEnd)) finalStart = sStart;
            else if (dEnd > 0) finalStart = sEnd - len;
            finalStart = Math.max(0, Math.min(maxStart, finalStart));
          }
          const finalEnd = finalStart + len;
          coastingTrackBarIdRef.current = null;
          writeBarDOM(finalStart, finalEnd);
          updateAnimationTrackRef.current(barId, {
            startTime: Number(finalStart.toFixed(2)),
            endTime: Number(finalEnd.toFixed(2))
          });
          trackMomentumFlushRef.current = null;
        };
        trackMomentumFlushRef.current = () => finalizeCoast(false);

        const coastTick = (tNow: number) => {
          const dtSec = lastCoastTime
            ? Math.min(0.05, Math.max(0.001, (tNow - lastCoastTime) / 1000))
            : 1 / 60;
          lastCoastTime = tNow;
          coastStart += coastVel * dtSec;
          coastVel *= Math.exp(-dtSec * 7.5);
          if (coastStart <= 0 || coastStart >= maxStart) {
            coastStart = Math.max(0, Math.min(maxStart, coastStart));
            coastVel = 0;
          }
          writeBarDOM(coastStart, coastStart + len);
          if (Math.abs(coastVel) < dur * 0.015) {
            trackMomentumRafRef.current = null;
            finalizeCoast(true);
            return;
          }
          trackMomentumRafRef.current = requestAnimationFrame(coastTick);
        };
        trackMomentumRafRef.current = requestAnimationFrame(coastTick);
      } else {
        updateTargetFromClientX(e.clientX, e.shiftKey, true);
        if (trackDragRafRef.current !== null) {
          cancelAnimationFrame(trackDragRafRef.current);
          trackDragRafRef.current = null;
        }
        writeBarDOM(targetStart, targetEnd);
        const moved = Math.abs(e.clientX - draggingTrackBar.startX) > 3 || didMove;
        if (moved) {
          commitToStore(targetStart, targetEnd, true);
        } else if (draggingTrackBar.mode === 'move' && draggingTrackBar.wasAlreadySelected) {
          setSelectedTrackIdRef.current(null);
        }
      }
      setDraggingTrackBar(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      setIsDraggingSliderRef.current(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (trackDragRafRef.current !== null) {
        cancelAnimationFrame(trackDragRafRef.current);
        trackDragRafRef.current = null;
      }
    };
  }, [draggingTrackBar]);

  const selectedTrack = animationTracks.find((t) => t.id === selectedTrackId) || null;
  const playheadPercent = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;

  const activeCat: AnimationCategory = selectedTrack?.category || 'style';
  const selectedPropList = useMemo(() => {
    if (activeCat === 'style') return dynamicStyleProps;
    return ANIMATABLE_PROPERTIES[activeCat] || ANIMATABLE_PROPERTIES.adjustments;
  }, [activeCat, dynamicStyleProps]);

  const selectedPropMeta = selectedTrack?.property
    ? selectedPropList.find((p) => p.id === selectedTrack.property) || { min: 0, max: 1, step: 0.05 }
    : { min: 0, max: 1, step: 0.05 };

  const effectiveMax = selectedTrack
    ? Math.max(selectedPropMeta.max, selectedTrack.fromValue, selectedTrack.toValue)
    : selectedPropMeta.max;
  const effectiveMin = selectedTrack && selectedPropMeta.min !== undefined
    ? Math.min(selectedPropMeta.min, selectedTrack.fromValue, selectedTrack.toValue)
    : (selectedPropMeta.min ?? 0);

  return (
    <main
      className="center-viewport"
      data-df-region="viewport"
      onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files?.[0]) processMediaFile(e.dataTransfer.files[0]);
      }}
    >
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*,video/mp4,video/webm,video/quicktime,video/*,.ditherforge"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.[0]) processMediaFile(e.target.files[0]);
          e.target.value = '';
        }}
      />

      {/* 1. Full-Bleed Workspace Image Area */}
      <div
        ref={containerRef}
        className={`canvas-area ${appMode === 'animation' && hasConfiguredAnimation ? 'animation-active' : ''}`}
        data-df-panel="canvas-area"
        style={{
          cursor: isDraggingSplitter ? 'ew-resize' : 'default',
          '--df-timeline-body-h': `${timelineBodyHeight}px`
        } as React.CSSProperties}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onDragStart={(e) => e.preventDefault()}
      >
        {!hasImage || !sourceImageData ? (
          <div className={`viewport-dropzone-card ${isDragOver ? 'drag-active' : ''}`} data-df-panel="empty-dropzone">
            <div className="viewport-dropzone-icon-ring">
              <UploadCloud size={28} strokeWidth={2.2} />
            </div>
            <div className="viewport-dropzone-heading">Drop Image or Video Here</div>
            <div className="viewport-dropzone-sub">
              Drag and drop any media to begin dithering, or select a source below
            </div>
            <div className="viewport-dropzone-actions">
              <button className="viewport-dropzone-btn primary" onClick={() => fileInputRef.current?.click()}>
                <FolderOpen size={14} /> Open Media
              </button>
              <button className="viewport-dropzone-btn secondary" onClick={loadSampleImage}>
                <Sparkles size={14} /> Calibration Pattern
              </button>
            </div>
            <div className="viewport-dropzone-formats">
              <span className="format-tag">PNG</span>
              <span className="format-tag">JPG</span>
              <span className="format-tag">WebP</span>
              <span className="format-tag">GIF</span>
              <span className="format-tag">MP4</span>
              <span className="format-tag">WebM</span>
            </div>
          </div>
        ) : (() => {
          const dispW = sourceImageData ? Math.round((sourceImageData.width * cssZoomPct) / 100) : undefined;
          const dispH = sourceImageData ? Math.round((sourceImageData.height * cssZoomPct) / 100) : undefined;
          const isLinuxTauriNow = getIsLinuxTauri();
          return (
          <div
            ref={stageRef}
            className={`canvas-unframed-stage ${isSmoothDownscale ? 'smooth-downscale' : ''}`}
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            style={{
              position: 'relative',
              display: 'inline-block',
              transform: `translate3d(${panX}px, ${panY}px, 0) scale(${stageScale})`,
              transformOrigin: 'center center',
              transition: isWheelZooming && viewportZoomMode !== 'smooth' ? 'transform 0.05s ease-out' : 'none',
              willChange: isWheelZooming || !isLinuxTauriNow ? 'transform' : 'auto',
              userSelect: 'none'
            }}
          >
            <canvas
              ref={canvasRef}
              id="mainViewportCanvas"
              className="preview-canvas"
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              style={{
                display: 'block',
                width: dispW !== undefined ? `${dispW}px` : undefined,
                height: dispH !== undefined ? `${dispH}px` : undefined,
                imageRendering: resolvedCanvasStyle.imageRendering,
              }}
            />
            <canvas
              ref={crossfadeCanvasRef}
              className="canvas-crossfade-overlay"
              aria-hidden="true"
              style={{
                display: 'none',
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                imageRendering: resolvedCanvasStyle.imageRendering,
                opacity: 0,
              }}
            />
            {showSlowDitherAnvil && !sourceImageData && (
              <LoadingScreen
                imageReplace
                size={260}
              />
            )}
          </div>
          );
        })()}
        {/* Unscaled 1:1 screen-space Compare UI layer — NEVER blurred or scaled by canvas zoom */}
        {hasImage && sourceImageData && !isOriginalView && showBeforeAfter && (() => {
          const leftOpacity = 1;
          const rightOpacity = 1;
          return (
            <div ref={compareLayerRef} className="df-compare-layer" data-dragging={isDraggingSplitter ? 'true' : undefined}>
              <div
                ref={compareBadgeLeftRef}
                className="compare-badge dithered before"
                style={{ opacity: leftOpacity }}
              >
                <span className="compare-badge-dot dithered" aria-hidden="true" />
                <span>Dithered</span>
              </div>
              <div
                ref={compareBadgeRightRef}
                className="compare-badge original after"
                style={{ opacity: rightOpacity }}
              >
                <span className="compare-badge-dot original" aria-hidden="true" />
                <span>Original</span>
              </div>
              <div
                ref={splitDividerRef}
                className={`split-divider-overlay ${isDraggingSplitter ? 'dragging' : ''}`}
                data-centered={Math.abs(splitRatio - 0.5) < 0.004 ? 'true' : undefined}
                style={{ left: `${splitRatio * 100}%` }}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  stopSplitAnimations();
                  setIsDraggingSplitter(true);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  animateSplitTo(0.5);
                }}
              >
                <button
                  ref={splitHandleRef}
                  type="button"
                  className="split-handle"
                  data-df-control="compare-splitter"
                  aria-label="Drag to compare before and after (double-click to center, arrow keys to nudge)"
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      animateSplitTo(splitRatioLiveRef.current - (e.shiftKey ? 0.05 : 0.015));
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      animateSplitTo(splitRatioLiveRef.current + (e.shiftKey ? 0.05 : 0.015));
                    } else if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      animateSplitTo(0.5);
                    }
                  }}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="split-handle-svg"
                    aria-hidden="true"
                  >
                    <path
                      d="M7 5.25L3.5 9L7 12.75"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="split-chevron-left"
                    />
                    <path
                      d="M11 5.25L14.5 9L11 12.75"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="split-chevron-right"
                    />
                  </svg>
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* 2. Create Animation Popup — Shown FIRST on switching to Animation mode BEFORE the timeline appears */}
      {appMode === 'animation' && isCreateAnimationPopupOpen && uiSkin === 'terminal' && (
        <TerminalWindow
          title={hasConfiguredAnimation ? 'Animation.exe' : 'Create_Animation.exe'}
          isOpen={isCreateAnimationPopupOpen}
          onClose={() => {
            setIsCreateAnimationPopupOpen(false);
            if (!hasConfiguredAnimation) {
              setAppMode('still');
            }
          }}
          defaultSize={{ w: 340, h: 190 }}
          minSize={{ w: 280, h: 168 }}
          className="df-tw-scroll df-settings-exe"
          dataModal="create-animation"
        >
          <div className="batch-exe-wrap" style={{ paddingTop: '6px' }}>
            <div className="settings-exe-row" style={{ marginBottom: '4px' }}>
              <span className="settings-exe-label">FPS</span>
              <span className="settings-exe-dots" />
              <input
                type="text"
                className="settings-exe-num"
                style={{ width: '64px' }}
                value={popupFpsInput}
                onChange={(e) => setPopupFpsInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirmCreateAnimation();
                }}
                aria-label="FPS"
              />
            </div>
            <div className="settings-exe-row" style={{ marginBottom: '4px' }}>
              <span className="settings-exe-label">Duration</span>
              <span className="settings-exe-dots" />
              <input
                type="text"
                className="settings-exe-num"
                style={{ width: '64px' }}
                value={popupDurationInput}
                onChange={(e) => setPopupDurationInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirmCreateAnimation();
                }}
                aria-label="Duration"
              />
            </div>
            <div
              className="export-exe-action-bar"
              style={{ marginTop: 'auto' }}
              role="button"
              tabIndex={0}
              onClick={handleConfirmCreateAnimation}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleConfirmCreateAnimation();
                }
              }}
            >
              <span className="export-exe-btn">
                {hasConfiguredAnimation ? 'Apply' : 'Create'}
              </span>
            </div>
          </div>
        </TerminalWindow>
      )}
      {appMode === 'animation' && isCreateAnimationPopupOpen && uiSkin !== 'terminal' &&
        createPortal(
          <div
            className="df-create-anim-backdrop"
            onClick={() => {
              setIsCreateAnimationPopupOpen(false);
              if (!hasConfiguredAnimation) {
                setAppMode('still');
              }
            }}
          >
            <div
              className="df-create-anim-popup"
              data-df-modal="create-animation"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="df-create-anim-body">
                <div className="df-create-anim-top-row">
                  <div className="df-create-anim-field">
                    <span className="df-create-anim-label">FPS</span>
                    <input
                      type="text"
                      className="df-create-anim-pill-input"
                      value={popupFpsInput}
                      onChange={(e) => setPopupFpsInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleConfirmCreateAnimation();
                      }}
                    />
                  </div>
                  <div className="df-create-anim-field">
                    <span className="df-create-anim-label">Duration</span>
                    <input
                      type="text"
                      className="df-create-anim-pill-input"
                      value={popupDurationInput}
                      onChange={(e) => setPopupDurationInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleConfirmCreateAnimation();
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  className="df-create-anim-submit-btn"
                  onClick={handleConfirmCreateAnimation}
                >
                  Create
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 3. Floating Playback Controls, Circular + Button & Timeline Card */}
      {appMode === 'animation' && hasConfiguredAnimation && (
        <>
          <div
            ref={timelineGroupRef}
            className="df-floating-timeline-group"
            style={{
              '--df-sidebar-offset': `${sidebarWidth + 28}px`,
              '--df-timeline-body-h': `${timelineBodyHeight}px`
            } as React.CSSProperties}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Property Editor Popup - In-line directly above play buttons & + */}
            {selectedTrack && (
              <aside
                ref={floatingEditorRef}
                className="df-floating-property-editor"
                style={
                  uiSkin === 'terminal'
                    ? {
                        width: `${editorSize.width}px`,
                        ...(editorSize.height !== null ? { height: `${editorSize.height}px` } : {}),
                      }
                    : undefined
                }
                onClick={(e) => e.stopPropagation()}
                onContextMenu={() => {
                  setSelectedTrackId(selectedTrack.id);
                }}
              >
                {uiSkin === 'terminal' && (
                  <>
                    <div
                      className="df-editor-resize-top"
                      onMouseDown={(e) => handleEditorResizeMouseDown('y', e)}
                      title="Drag to resize height"
                    />
                    <div
                      className="df-editor-resize-right"
                      onMouseDown={(e) => handleEditorResizeMouseDown('x', e)}
                      title="Drag to resize width"
                    />
                    <div
                      className="df-editor-resize-top-right"
                      onMouseDown={(e) => handleEditorResizeMouseDown('xy', e)}
                      title="Drag to resize"
                    />
                  </>
                )}
                {uiSkin === 'terminal' && (
                  <div className="df-editor-header">
                    <span className="df-editor-header-title">Track</span>
                    <span className="df-editor-header-span">
                      {formatTimecode(selectedTrack.startTime)}–{formatTimecode(selectedTrack.endTime)}
                    </span>
                    <div className="df-editor-header-actions">
                      <Tooltip text="Delete track (Del)" side="bottom">
                      <button
                        type="button"
                        className="df-editor-header-btn df-editor-delete-icon-btn"
                        aria-label="Delete track"
                        onClick={() => removeAnimationTrack(selectedTrack.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                      </Tooltip>
                      <Tooltip text="Close" side="bottom">
                      <button
                        type="button"
                        className="df-editor-header-btn tool-icon-btn"
                        aria-label="Close track editor"
                        onClick={() => setSelectedTrackId(null)}
                      >
                        <X size={14} />
                      </button>
                      </Tooltip>
                    </div>
                  </div>
                )}
                <div className="df-editor-body">
                <div className="df-editor-field-group">
                  <label className="df-editor-label">Category</label>
                  <Dropdown
                    id="anim-track-category-dropdown"
                    className="df-editor-dropdown"
                    width="100%"
                    placeholder="Select category..."
                    value={selectedTrack.category || ''}
                    onChange={(val) => {
                      const nextCat = val as AnimationCategory;
                      const list = nextCat === 'style' ? dynamicStyleProps : ANIMATABLE_PROPERTIES[nextCat];
                      const firstProp = list[0];
                      if (!firstProp) return;
                      updateAnimationTrack(selectedTrack.id, {
                        category: nextCat,
                        property: firstProp.id,
                        label: firstProp.label,
                        fromValue: firstProp.defaultFrom,
                        toValue: firstProp.defaultTo
                      });
                    }}
                    items={[
                      { id: 'style', label: 'Styles' },
                      { id: 'adjustments', label: 'Adjustments' },
                      { id: 'palette', label: 'Colour Palette' },
                      { id: 'effects', label: 'Effects Stack' }
                    ]}
                  />
                </div>

                <div className="df-editor-field-group">
                  <label className="df-editor-label">Property</label>
                  <Dropdown
                    id="anim-track-property-dropdown"
                    className="df-editor-dropdown"
                    width="100%"
                    placeholder="No effect"
                    value={selectedTrack.property || ''}
                    onChange={(propId) => {
                      const cat: AnimationCategory = selectedTrack.category || 'style';
                      const list = cat === 'style' ? dynamicStyleProps : ANIMATABLE_PROPERTIES[cat];
                      const meta = list.find((p) => p.id === propId);
                      if (!meta) return;
                      updateAnimationTrack(selectedTrack.id, {
                        category: cat,
                        property: meta.id,
                        label: meta.label,
                        fromValue: meta.defaultFrom,
                        toValue: meta.defaultTo
                      });
                    }}
                    items={selectedPropList.map((p) => ({
                      id: p.id,
                      label: p.label
                    }))}
                  />
                </div>

                <div className="slider-control-block">
                  <div className="slider-label-above">
                    <span className="df-editor-label">From</span>
                  </div>
                  <div className="slider-track-input-row">
                    <input
                      type="range"
                      className="control-slider"
                      min={effectiveMin}
                      max={effectiveMax}
                      step={selectedPropMeta.step}
                      value={selectedTrack.fromValue}
                      style={getSliderFill(selectedTrack.fromValue, effectiveMin, effectiveMax)}
                      onPointerDown={() => setIsDraggingSlider(true)}
                      onPointerUp={() => setIsDraggingSlider(false)}
                      onChange={(e) => updateAnimationTrack(selectedTrack.id, { fromValue: parseFloat(e.target.value) })}
                    />
                    <TrackNumInput
                      key={`${selectedTrack.id}-${selectedTrack.property}-from`}
                      value={selectedTrack.fromValue}
                      min={selectedPropMeta.min}
                      step={selectedPropMeta.step}
                      onChange={(val) => updateAnimationTrack(selectedTrack.id, { fromValue: val })}
                    />
                  </div>
                </div>

                <div className="slider-control-block">
                  <div className="slider-label-above">
                    <span className="df-editor-label">To</span>
                  </div>
                  <div className="slider-track-input-row">
                    <input
                      type="range"
                      className="control-slider"
                      min={effectiveMin}
                      max={effectiveMax}
                      step={selectedPropMeta.step}
                      value={selectedTrack.toValue}
                      style={getSliderFill(selectedTrack.toValue, effectiveMin, effectiveMax)}
                      onPointerDown={() => setIsDraggingSlider(true)}
                      onPointerUp={() => setIsDraggingSlider(false)}
                      onChange={(e) => updateAnimationTrack(selectedTrack.id, { toValue: parseFloat(e.target.value) })}
                    />
                    <TrackNumInput
                      key={`${selectedTrack.id}-${selectedTrack.property}-to`}
                      value={selectedTrack.toValue}
                      min={selectedPropMeta.min}
                      step={selectedPropMeta.step}
                      onChange={(val) => updateAnimationTrack(selectedTrack.id, { toValue: val })}
                    />
                  </div>
                </div>

                <div className="df-editor-field-group">
                  <label className="df-editor-label">Easing</label>
                  <Dropdown
                    id="anim-track-easing-dropdown"
                    className="df-editor-dropdown"
                    width="100%"
                    direction="up"
                    value={selectedTrack.easing}
                    onChange={(val) => updateAnimationTrack(selectedTrack.id, { easing: val as EasingMode })}
                    items={[
                      { id: 'linear', label: 'Linear' },
                      { id: 'easeIn', label: 'Ease In' },
                      { id: 'easeOut', label: 'Ease Out' },
                      { id: 'easeInOut', label: 'Ease In Out' },
                      { id: 'pulse', label: 'Pulse' },
                      { id: 'step', label: 'Hold (Step)' }
                    ]}
                  />
                </div>
                </div>
              </aside>
            )}

            {uiSkin === 'terminal' && (
              <div
                className="df-timeline-resize-handle"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Drag to resize timeline"
                onMouseDown={handleTimelineResizeMouseDown}
              />
            )}

            <div className="df-timeline-top-row">
              <div className="df-playback-left-cluster">
                <div className="df-playback-pill">
                  <Tooltip text="Click to configure FPS & Duration" side="top">
                  <span
                    className="df-timecode-readout"
                    onClick={() => setIsCreateAnimationPopupOpen(true)}
                    style={{ cursor: 'pointer' }}
                  >
                    <span ref={timecodeCurrentRef} className="df-timecode-current">{formatTimecode(currentTime)}</span>
                    <span className="df-timecode-max"> / {formatTimecode(duration)}</span>
                    {uiSkin === 'terminal' && <span className="df-timecode-fps">{fps}fps</span>}
                  </span>
                  </Tooltip>
                  <div className="df-transport-cluster">
                    <Tooltip text="Previous Frame (Left Arrow / J, Shift+Left: -1s)" side="top">
                    <button
                      type="button"
                      className="df-transport-btn"
                      onClick={() => stepFrame(-1)}
                      aria-label="Previous Frame"
                    >
                      <SkipBack size={16} fill="currentColor" />
                    </button>
                    </Tooltip>
                    <Tooltip text={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'} side="top">
                    <button
                      type="button"
                      className="df-transport-btn play-btn"
                      onClick={togglePlay}
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                    >
                      {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                    </button>
                    </Tooltip>
                    <Tooltip text="Next Frame (Right Arrow / L, Shift+Right: +1s)" side="top">
                    <button
                      type="button"
                      className="df-transport-btn"
                      onClick={() => stepFrame(1)}
                      aria-label="Next Frame"
                    >
                      <SkipForward size={16} fill="currentColor" />
                    </button>
                    </Tooltip>
                    <div className="df-speed-control-wrap" ref={speedMenuRef}>
                      <Tooltip text="Playback Speed" side="top">
                      <button
                        type="button"
                        className={`df-transport-btn df-speed-btn ${playbackSpeed !== 1 ? 'speed-active' : ''}`}
                        onClick={() => setIsSpeedMenuOpen((prev) => !prev)}
                        aria-label={`Playback Speed: ${playbackSpeed}x`}
                      >
                        <span className="df-speed-val-text">{playbackSpeed}x</span>
                      </button>
                      </Tooltip>
                      {isSpeedMenuOpen && (
                        <div className="df-speed-popover" role="menu">
                          {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((spd) => (
                            <button
                              key={spd}
                              type="button"
                              className={`df-speed-popover-item ${playbackSpeed === spd ? 'active' : ''}`}
                              onClick={() => {
                                setPlaybackSpeed(spd);
                                setIsSpeedMenuOpen(false);
                              }}
                            >
                              <span>{spd}x</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <Tooltip text="Add animated property track (T)" side="top">
                <button
                  type="button"
                  className="df-playback-plus-btn"
                  onClick={() => addAnimationTrack()}
                  aria-label="Add animated property track"
                >
                  <Plus size={18} strokeWidth={2.4} />
                </button>
                </Tooltip>
              </div>
            </div>

            {/* Dedicated Floating Timeline Card */}
            <div
              className="df-timeline-body-card"
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('.df-timeline-body-resize-handle')) return;
                if (!(e.target as HTMLElement).closest('.df-track-bar')) {
                  isScrubbingRef.current = true;
                  setIsScrubbingTimeline(true);
                  updateScrubFromClientX(e.clientX, e.shiftKey, false);
                }
              }}
            >
              {uiSkin !== 'terminal' && (
                <div
                  className="df-timeline-body-resize-handle"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Drag to resize timeline"
                  onMouseDown={handleTimelineResizeMouseDown}
                  onDoubleClick={() => {
                    setTimelineBodyHeight(184);
                    try { localStorage.setItem('ditherforge_timeline_height', '184'); } catch {}
                  }}
                />
              )}
              <div className="df-timeline-fullspan-row">
                <span className="df-ruler-time-edge start">{formatTimecode(0)}</span>

                {/* Unified 0% to 100% Coordinate Stage */}
                <div
                  ref={timelineInnerRef}
                  className="df-timeline-coord-stage"
                >
                  {/* Ruler Ticks: Positioned by exact percentage so 0% and 100% align dead-center with playhead */}
                  <div className="df-ruler-ticks">
                    {rulerTicks.map((t) => (
                      <span
                        key={t.idx}
                        className={`df-ruler-tick ${t.isMajor ? 'major' : t.isMedium ? 'medium' : 'minor'}`}
                        style={{ left: `${t.pct}%` }}
                      />
                    ))}
                  </div>

                  {/* Playhead with Circular Cap — 0% is exact center of first marker, 100% is exact center of last marker */}
                  <div
                    ref={playheadDomRef}
                    className="df-playhead-line"
                    style={
                      isScrubbingTimeline || scrubRafRef.current !== null
                        ? undefined
                        : { left: `${playheadPercent}%` }
                    }
                  >
                    <div className="df-playhead-cap" />
                  </div>

                  {/* Vertically Scrollable Track Lanes */}
                  <div className="df-tracks-lanes" data-lenis-prevent>
                    {uiSkin === 'terminal' && animationTracks.length === 0 && (
                      <div className="df-timeline-empty-hint">
                        No animation tracks — click + Track or press T
                      </div>
                    )}
                    {animationTracks.map((track) => {
                      const leftPct = Math.max(0, Math.min(100, (track.startTime / duration) * 100));
                      const widthPct = Math.max(2, Math.min(100 - leftPct, ((track.endTime - track.startTime) / duration) * 100));
                      const isSelected = track.id === selectedTrackId;
                      return (
                        <div key={track.id} className="df-track-lane">
                          <div
                            ref={(el) => {
                              if (el) trackBarRefs.current.set(track.id, el);
                              else trackBarRefs.current.delete(track.id);
                            }}
                            className={`df-track-bar ${isSelected ? 'selected' : ''}${draggingTrackBar?.id === track.id ? ' is-dragging' : ''}`}
                            style={
                              draggingTrackBar?.id === track.id || coastingTrackBarIdRef.current === track.id
                                ? { willChange: 'left, width' }
                                : { left: `${leftPct}%`, width: `${widthPct}%` }
                            }
                            onContextMenu={(e) => {
                              if (e.button === 0 && !e.ctrlKey) {
                                e.preventDefault();
                                e.stopPropagation();
                                return;
                              }
                              setSelectedTrackId(track.id);
                            }}
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const wasAlreadySelected = selectedTrackId === track.id;
                              if (!wasAlreadySelected) {
                                setSelectedTrackId(track.id);
                              }
                              setDraggingTrackBar({
                                id: track.id,
                                mode: 'move',
                                startX: e.clientX,
                                origStart: track.startTime,
                                origEnd: track.endTime,
                                wasAlreadySelected,
                                didMove: false
                              });
                            }}
                          >
                            <span
                              className={`df-track-handle left ${draggingTrackBar?.id === track.id && draggingTrackBar.mode === 'start' ? 'active' : ''}`}
                              onMouseDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                setSelectedTrackId(track.id);
                                setDraggingTrackBar({
                                  id: track.id,
                                  mode: 'start',
                                  startX: e.clientX,
                                  origStart: track.startTime,
                                  origEnd: track.endTime,
                                  wasAlreadySelected: false,
                                  didMove: true
                                });
                              }}
                            >
                              <span className="df-track-handle-grip" />
                            </span>
                            <span className="df-track-bar-label">{track.label}</span>
                            {uiSkin === 'terminal' && widthPct >= 14 && (
                              <span className="df-track-bar-range">{track.fromValue} → {track.toValue}</span>
                            )}
                            <span
                              className={`df-track-handle right ${draggingTrackBar?.id === track.id && draggingTrackBar.mode === 'end' ? 'active' : ''}`}
                              onMouseDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                setSelectedTrackId(track.id);
                                setDraggingTrackBar({
                                  id: track.id,
                                  mode: 'end',
                                  startX: e.clientX,
                                  origStart: track.startTime,
                                  origEnd: track.endTime,
                                  wasAlreadySelected: false,
                                  didMove: true
                                });
                              }}
                            >
                              <span className="df-track-handle-grip" />
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <span className="df-ruler-time-edge end">{formatTimecode(duration)}</span>
              </div>
            </div>
          </div>
        </>
      )}
    </main>
  );
};