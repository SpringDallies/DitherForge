import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Copy, Check } from 'lucide-react';
import { Tooltip } from '../common/Tooltip';
import { Dropdown } from '../common/Dropdown';
import { TerminalWindow } from '../common/TerminalWindow';
import { exportRaster, copyCanvasToClipboard, exportCharacterGrid, exportSvgContours } from '../../dither-engine/exporters.js';
import {
  downloadAnimatedGif,
  downloadAnimatedVideo,
  downloadFrameSequenceZip,
  getExportCanvas,
  renderFullResolutionAsciiGrid,
  type ExportProgressPhase
} from '../../utils/animationExport';
import {
  copyAsciiGridText,
  downloadAsciiGridText,
  gridFrameToText
} from '../../ascii/exporters';
import type { AsciiGridFrame } from '../../ascii/types';
import { useAppStore } from '../../state/useAppStore';
import { getStoredSettings } from './SettingsDialog';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabType = 'image' | 'text' | 'vector';
type ImageFormat = 'png' | 'jpg' | 'webp' | 'gif' | 'mp4' | 'mov' | 'webm' | 'zip';
type ExportOptionId = ImageFormat | 'txt' | 'svg';
type CharSetType = 'dedicated' | 'ascii' | 'blocks' | 'braille';

const EXPORT_AS_OPTIONS: Array<{
  id: ExportOptionId;
  label: string;
  sublabel: string;
  tab: TabType;
}> = [
  { id: 'png', label: 'PNG', sublabel: 'Lossless', tab: 'image' },
  { id: 'jpg', label: 'JPG', sublabel: 'Compressed', tab: 'image' },
  { id: 'webp', label: 'WebP', sublabel: 'Modern', tab: 'image' },
  { id: 'gif', label: 'GIF', sublabel: 'Animated', tab: 'image' },
  { id: 'mp4', label: 'MP4', sublabel: 'H.264 Video', tab: 'image' },
  { id: 'mov', label: 'MOV', sublabel: 'QuickTime', tab: 'image' },
  { id: 'webm', label: 'WEBM', sublabel: 'WebM Video', tab: 'image' },
  { id: 'zip', label: 'ZIP', sublabel: 'PNG Frames', tab: 'image' },
  { id: 'txt', label: 'TXT', sublabel: 'ASCII / Text', tab: 'text' },
  { id: 'svg', label: 'SVG', sublabel: 'Vector SVG', tab: 'vector' }
];

interface DedicatedGridState {
  grid: AsciiGridFrame | null;
  seq: number;
  loading: boolean;
  error: string | null;
}

interface GridInputSnapshot {
  renderMode: string;
  asciiSettings: any;
  customCharsets: any;
  currentTime: number;
  fps: number;
  duration: number;
  appMode: string;
  animationTracks: any;
  sourceImageData: any;
  sourceVideoUrl: string | null;
  videoPlaybackMode: string;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  gamma: number;
  blur: number;
  denoise: number;
  highlight: number;
  depth: number;
  workingPalette: any;
  previewPaletteId: string | null;
  savedPalettes: any;
  paletteDepth: number;
  effects: any;
}

function captureGridInputSnapshot(state: any): GridInputSnapshot {
  return {
    renderMode: state.renderMode,
    asciiSettings: state.asciiSettings,
    customCharsets: state.customCharsets,
    currentTime: state.currentTime,
    fps: state.fps,
    duration: state.duration,
    appMode: state.appMode,
    animationTracks: state.animationTracks,
    sourceImageData: state.sourceImageData,
    sourceVideoUrl: state.sourceVideoUrl,
    videoPlaybackMode: state.videoPlaybackMode,
    brightness: state.brightness,
    contrast: state.contrast,
    saturation: state.saturation,
    hue: state.hue,
    gamma: state.gamma,
    blur: state.blur,
    denoise: state.denoise,
    highlight: state.highlight,
    depth: state.depth,
    workingPalette: state.workingPalette,
    previewPaletteId: state.previewPaletteId,
    savedPalettes: state.savedPalettes,
    paletteDepth: state.paletteDepth,
    effects: state.effects
  };
}

function isSameGridInputSnapshot(a: GridInputSnapshot | null, b: GridInputSnapshot): boolean {
  if (!a) return false;
  return (
    a.renderMode === b.renderMode &&
    a.asciiSettings === b.asciiSettings &&
    a.customCharsets === b.customCharsets &&
    a.currentTime === b.currentTime &&
    a.fps === b.fps &&
    a.duration === b.duration &&
    a.appMode === b.appMode &&
    a.animationTracks === b.animationTracks &&
    a.sourceImageData === b.sourceImageData &&
    a.sourceVideoUrl === b.sourceVideoUrl &&
    a.videoPlaybackMode === b.videoPlaybackMode &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.saturation === b.saturation &&
    a.hue === b.hue &&
    a.gamma === b.gamma &&
    a.blur === b.blur &&
    a.denoise === b.denoise &&
    a.highlight === b.highlight &&
    a.depth === b.depth &&
    a.workingPalette === b.workingPalette &&
    a.previewPaletteId === b.previewPaletteId &&
    a.savedPalettes === b.savedPalettes &&
    a.paletteDepth === b.paletteDepth &&
    a.effects === b.effects
  );
}

export const ExportModal: React.FC<ExportModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<TabType>('image');

  const [format, setFormat] = useState<ImageFormat>('png');
  const [resolutionScale, setResolutionScale] = useState<number>(1);
  const [quality, setQuality] = useState<number>(0.92);
  const [filename, setFilename] = useState<string>('ditherforge_export');
  const [isExportingSequence, setIsExportingSequence] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [exportPhase, setExportPhase] = useState<ExportProgressPhase>('dithering');
  const [exportFrameCounts, setExportFrameCounts] = useState<{ current: number; total: number }>({
    current: 0,
    total: 0
  });
  const abortControllerRef = useRef<AbortController | null>(null);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [copyError, setCopyError] = useState<string | null>(null);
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

  useEffect(() => {
    if (!isExportingSequence) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<{ phase?: ExportProgressPhase; currentFrame?: number; totalFrames?: number; percent?: number }>(
          'export:progress',
          (ev) => {
            if (!active || !ev.payload) return;
            const p = ev.payload;
            if (typeof p.percent === 'number') {
              setExportProgress(Math.round(Math.max(0, Math.min(1, p.percent)) * 100));
            }
            if (typeof p.currentFrame === 'number' && typeof p.totalFrames === 'number') {
              setExportFrameCounts({ current: p.currentFrame, total: p.totalFrames });
            }
            if (p.phase) {
              setExportPhase(p.phase);
            }
          }
        )
      )
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      active = false;
      if (unlisten) {
        try {
          unlisten();
        } catch {}
      }
    };
  }, [isExportingSequence]);

  const addToast = useAppStore((state) => state.addToast);
  const renderMode = useAppStore((state) => state.renderMode);
  const algorithmId = useAppStore((state) => state.algorithmId);
  const isAsciiMode = renderMode === 'ascii' || (typeof algorithmId === 'string' && algorithmId.startsWith('ascii-'));
  const asciiSettings = useAppStore((state) => state.asciiSettings);
  const customCharsets = useAppStore((state) => state.customCharsets);
  const currentTime = useAppStore((state) => state.currentTime);
  const fps = useAppStore((state) => state.fps);
  const duration = useAppStore((state) => state.duration);
  const appMode = useAppStore((state) => state.appMode);
  const animationTracks = useAppStore((state) => state.animationTracks);
  const sourceImageData = useAppStore((state) => state.sourceImageData);
  const sourceVideoUrl = useAppStore((state) => state.sourceVideoUrl);
  const videoPlaybackMode = useAppStore((state) => state.videoPlaybackMode);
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
  const previewPaletteId = useAppStore((state) => state.previewPaletteId);
  const savedPalettes = useAppStore((state) => state.savedPalettes);
  const paletteDepth = useAppStore((state) => state.paletteDepth);
  const effects = useAppStore((state) => state.effects);

  const [charSet, setCharSet] = useState<CharSetType>('ascii');
  const [cellWidth, setCellWidth] = useState<number>(6);
  const [cellHeight, setCellHeight] = useState<number>(12);
  const [previewPopupUrl, setPreviewPopupUrl] = useState<string | null>(null);
  const [openOptMenu, setOpenOptMenu] = useState<'scale' | 'format' | null>(null);
  const [exeBgUrl, setExeBgUrl] = useState<string | null>(null);

  const [dedicatedGridState, setDedicatedGridState] = useState<DedicatedGridState>({
    grid: null,
    seq: 0,
    loading: false,
    error: null
  });
  const gridRequestSeqRef = useRef<number>(0);
  const inFlightGridRef = useRef<{
    seq: number;
    promise: Promise<AsciiGridFrame | null>;
    inputSnap: GridInputSnapshot;
  } | null>(null);
  const settledGridRef = useRef<{
    seq: number;
    grid: AsciiGridFrame | null;
    inputSnap: GridInputSnapshot | null;
  }>({ seq: 0, grid: null, inputSnap: null });
  const isOpenRef = useRef<boolean>(isOpen);
  isOpenRef.current = isOpen;

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const getSourceCanvas = (): HTMLCanvasElement | null => {
    return getExportCanvas();
  };

  useEffect(() => {
    if (isOpen) {
      setActiveTab('image');
      setIsCopied(false);
      setCopyError(null);

      const state = useAppStore.getState();
      setCharSet(isAsciiMode ? 'dedicated' : 'ascii');
      if (state.imageFileName) {
        setFilename(state.imageFileName.replace(/\.[^/.]+$/, ''));
      }

      if (state.appMode === 'animation') {
        setFormat('gif');
      } else {
        try {
          const stored = localStorage.getItem('ditherforge_settings');
          if (stored) {
            const settings = JSON.parse(stored);
            if (settings.defaultExportFormat && ['png', 'jpg', 'webp', 'gif'].includes(settings.defaultExportFormat)) {
              setFormat(settings.defaultExportFormat);
            }
          }
        } catch (e) {
        }
      }
    }
  }, [isOpen]);

  const handleCancelExport = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsExportingSequence(false);
    setExportProgress(0);
    setExportFrameCounts({ current: 0, total: 0 });
  }, []);

  const handleCloseModal = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsExportingSequence(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) {
      setPreviewPopupUrl(null);
      setOpenOptMenu(null);
      return;
    }
    if (uiSkin === 'terminal') {
      const src = getSourceCanvas();
      setExeBgUrl(src ? src.toDataURL('image/png') : null);
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openOptMenu) {
          setOpenOptMenu(null);
          return;
        }
        if (previewPopupUrl) {
          setPreviewPopupUrl(null);
          return;
        }
        handleCloseModal();
      }
    };
    const handleDocClick = () => setOpenOptMenu(null);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('click', handleDocClick);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('click', handleDocClick);
    };
  }, [isOpen, handleCloseModal, previewPopupUrl, openOptMenu, uiSkin]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'image') return;
    const sourceCanvas = getSourceCanvas();
    const previewCanvas = previewCanvasRef.current;
    if (!sourceCanvas || !previewCanvas) return;

    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;

    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    if (srcW === 0 || srcH === 0) return;

    const maxW = 580;
    const maxH = 190;
    const scale = Math.min(maxW / srcW, maxH / srcH, 1.0);

    const destW = Math.round(srcW * scale);
    const destH = Math.round(srcH * scale);

    previewCanvas.width = destW;
    previewCanvas.height = destH;

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sourceCanvas, 0, 0, destW, destH);
  }, [isOpen, activeTab]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'text' || !isAsciiMode || charSet !== 'dedicated') {
      gridRequestSeqRef.current += 1;
      inFlightGridRef.current = null;
      settledGridRef.current = { seq: 0, grid: null, inputSnap: null };
      setDedicatedGridState({ grid: null, seq: 0, loading: false, error: null });
      return;
    }

    const stateNow = useAppStore.getState();
    const inputSnap = captureGridInputSnapshot(stateNow);
    const seq = ++gridRequestSeqRef.current;
    let cancelled = false;

    setDedicatedGridState((prev) => ({
      grid: prev.grid,
      seq,
      loading: true,
      error: null
    }));

    const promise = renderFullResolutionAsciiGrid(stateNow);
    inFlightGridRef.current = { seq, promise, inputSnap };

    promise
      .then((grid) => {
        if (cancelled || seq !== gridRequestSeqRef.current) return;
        settledGridRef.current = { seq, grid, inputSnap };
        if (inFlightGridRef.current?.seq === seq) {
          inFlightGridRef.current = null;
        }
        setDedicatedGridState({ grid, seq, loading: false, error: null });
      })
      .catch((err: any) => {
        if (cancelled || seq !== gridRequestSeqRef.current) return;
        settledGridRef.current = { seq, grid: null, inputSnap: null };
        if (inFlightGridRef.current?.seq === seq) {
          inFlightGridRef.current = null;
        }
        setDedicatedGridState({
          grid: null,
          seq,
          loading: false,
          error: err?.message || 'Failed to generate ASCII text grid'
        });
      });

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    activeTab,
    renderMode,
    charSet,
    asciiSettings,
    customCharsets,
    currentTime,
    fps,
    duration,
    appMode,
    animationTracks,
    sourceImageData,
    sourceVideoUrl,
    videoPlaybackMode,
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
    effects
  ]);

  const getFreshDedicatedGrid = useCallback(async (): Promise<AsciiGridFrame | null> => {
    for (let attempt = 0; attempt < 16; attempt++) {
      if (!isOpenRef.current) return null;
      const latestState = useAppStore.getState();
      const isLatestAscii = latestState.renderMode === 'ascii' || (typeof latestState.algorithmId === 'string' && latestState.algorithmId.startsWith('ascii-'));
      if (!isLatestAscii) return null;
      const latestSnap = captureGridInputSnapshot(latestState);
      const activeSeq = gridRequestSeqRef.current;

      const inFlight = inFlightGridRef.current;
      if (
        inFlight &&
        inFlight.seq === activeSeq &&
        isSameGridInputSnapshot(inFlight.inputSnap, latestSnap)
      ) {
        const grid = await inFlight.promise;
        const postSnap = captureGridInputSnapshot(useAppStore.getState());
        if (
          gridRequestSeqRef.current === activeSeq &&
          isSameGridInputSnapshot(inFlight.inputSnap, postSnap)
        ) {
          settledGridRef.current = { seq: activeSeq, grid, inputSnap: inFlight.inputSnap };
          setDedicatedGridState({ grid, seq: activeSeq, loading: false, error: null });
          return grid;
        }
        continue;
      }

      if (
        settledGridRef.current.seq === activeSeq &&
        settledGridRef.current.grid &&
        isSameGridInputSnapshot(settledGridRef.current.inputSnap, latestSnap)
      ) {
        return settledGridRef.current.grid;
      }

      const seq = ++gridRequestSeqRef.current;
      const promise = renderFullResolutionAsciiGrid(latestState);
      inFlightGridRef.current = { seq, promise, inputSnap: latestSnap };
      const grid = await promise;
      const postSnap = captureGridInputSnapshot(useAppStore.getState());
      if (inFlightGridRef.current?.seq === seq) {
        inFlightGridRef.current = null;
      }
      if (
        gridRequestSeqRef.current === seq &&
        isSameGridInputSnapshot(latestSnap, postSnap)
      ) {
        settledGridRef.current = { seq, grid, inputSnap: latestSnap };
        setDedicatedGridState({ grid, seq, loading: false, error: null });
        return grid;
      }
    }
    throw new Error('ASCII grid state kept changing during export; please retry.');
  }, []);

  const textPreview = useMemo(() => {
    if (!isOpen || activeTab !== 'text') return '';

    if (charSet === 'dedicated' && isAsciiMode) {
      if (dedicatedGridState.loading && !dedicatedGridState.grid) {
        return '(Generating ASCII grid for selected frame...)';
      }
      if (dedicatedGridState.error) {
        return `(${dedicatedGridState.error})`;
      }
      if (!dedicatedGridState.grid) {
        return '(No active image loaded in viewport)';
      }
      const fullText = gridFrameToText(dedicatedGridState.grid, '\n');
      const lines = fullText.split('\n').slice(0, 10).map((line) => line.slice(0, 80));
      return lines.join('\n') || '(Empty output)';
    }

    const sourceCanvas = getSourceCanvas();
    if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
      return '(No active image loaded in viewport)';
    }

    try {
      const ctx = sourceCanvas.getContext('2d');
      if (!ctx) return '';
      const width = sourceCanvas.width;
      const height = sourceCanvas.height;
      const imgData = ctx.getImageData(0, 0, width, height);
      const data = imgData.data;

      const ASCII_RAMP = " .:-=+*#%@";
      const BLOCK_RAMP = " ░▒▓█";

      let resultText = "";

      if (charSet === "braille") {
        const bCols = Math.min(80, Math.floor(width / 2));
        const bRows = Math.min(10, Math.floor(height / 4));

        for (let by = 0; by < bRows; by++) {
          let line = "";
          for (let bx = 0; bx < bCols; bx++) {
            let code = 0x2800;
            const dots = [
              [0, 0, 0x01], [0, 1, 0x02], [0, 2, 0x04],
              [1, 0, 0x08], [1, 1, 0x10], [1, 2, 0x20],
              [0, 3, 0x40], [1, 3, 0x80]
            ];
            for (let d = 0; d < dots.length; d++) {
              const px = bx * 2 + dots[d][0];
              const py = by * 4 + dots[d][1];
              if (px < width && py < height) {
                const idx = (py * width + px) * 4;
                const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
                if (luma > 128) code |= dots[d][2];
              }
            }
            line += String.fromCharCode(code);
          }
          resultText += line + "\n";
        }
      } else {
        const ramp = charSet === "blocks" ? BLOCK_RAMP : ASCII_RAMP;
        const cW = Math.max(1, cellWidth);
        const cH = Math.max(1, cellHeight);
        const cols = Math.min(80, Math.floor(width / cW));
        const rows = Math.min(10, Math.floor(height / cH));

        for (let r = 0; r < rows; r++) {
          let line = "";
          for (let c = 0; c < cols; c++) {
            let lumaSum = 0;
            let count = 0;
            for (let dy = 0; dy < cH; dy++) {
              for (let dx = 0; dx < cW; dx++) {
                const px = c * cW + dx;
                const py = r * cH + dy;
                if (px < width && py < height) {
                  const idx = (py * width + px) * 4;
                  lumaSum += 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
                  count++;
                }
              }
            }
            const avgLuma = count > 0 ? lumaSum / count : 0;
            const rampIdx = Math.floor((avgLuma / 256) * ramp.length);
            line += ramp[Math.min(ramp.length - 1, Math.max(0, rampIdx))];
          }
          resultText += line + "\n";
        }
      }

      return resultText || '(Empty output)';
    } catch (e) {
      return '(Preview generation error)';
    }
  }, [isOpen, activeTab, charSet, cellWidth, cellHeight, renderMode, dedicatedGridState]);

  const vectorPreview = useMemo(() => {
    if (!isOpen || activeTab !== 'vector') return '';
    const sourceCanvas = getSourceCanvas();
    if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
      return '(No active image loaded in viewport)';
    }
    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
  <rect width="100%" height="100%" fill="#ffffff" />
  <g shape-rendering="crispEdges">
    <rect x="0" y="0" ...`;
  }, [isOpen, activeTab]);

  const handleCopy = async () => {
    if (activeTab === 'text') {
      try {
        setCopyError(null);
        if (charSet === 'dedicated' && isAsciiMode) {
          const grid = await getFreshDedicatedGrid();
          if (!grid) {
            setCopyError('No ASCII grid available to copy');
            return;
          }
          await copyAsciiGridText(grid, '\n');
        } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(textPreview);
        }
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), 1500);
      } catch (err: any) {
        setCopyError(err?.message || 'Failed to copy text to clipboard');
      }
      return;
    }

    const canvas = getSourceCanvas();
    if (!canvas) {
      setCopyError('No canvas available to copy');
      return;
    }
    try {
      setCopyError(null);
      await copyCanvasToClipboard(canvas);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 1500);
    } catch (err: any) {
      setCopyError(err?.message || 'Failed to copy to clipboard');
    }
  };

  const handleExportImage = () => {
    if (format === 'zip' || format === 'gif' || format === 'mp4' || format === 'mov' || format === 'webm') {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const ctrl = new AbortController();
      abortControllerRef.current = ctrl;
      const fmtUpper = format.toUpperCase();
      setIsExportingSequence(true);
      setExportProgress(0);
      const initPhase: ExportProgressPhase = format === 'gif' || format === 'zip' ? 'dithering' : 'decoding';
      setExportPhase(initPhase);
      setExportFrameCounts({ current: 0, total: 0 });
      useAppStore.getState().setAppActivity({ kind: initPhase, label: fmtUpper, percent: 0 });

      const baseState = useAppStore.getState();
      const stateSnapshot = {
        ...baseState,
        imageFileName: filename.trim() || baseState.imageFileName || 'ditherforge_export'
      };

      const onExportProgress = (
        p: number,
        frameIdx: number,
        total: number,
        phase?: ExportProgressPhase
      ) => {
        if (ctrl.signal.aborted) return;
        const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
        setExportProgress(pct);
        setExportFrameCounts({ current: frameIdx, total });
        if (phase) setExportPhase(phase);
        useAppStore.getState().setAppActivity({
          kind: phase || 'exporting',
          label: fmtUpper,
          percent: pct,
          current: total > 0 ? frameIdx : undefined,
          total: total > 0 ? total : undefined,
        });
      };

      const jobPromise =
        format === 'zip'
          ? downloadFrameSequenceZip(stateSnapshot, {
              scale: resolutionScale,
              customFilename: filename.trim() || undefined,
              onProgress: onExportProgress,
              signal: ctrl.signal
            })
          : format === 'gif'
          ? downloadAnimatedGif(stateSnapshot, onExportProgress, {
              signal: ctrl.signal,
              customFilename: filename.trim() || undefined
            })
          : downloadAnimatedVideo(
              stateSnapshot,
              format,
              onExportProgress,
              filename.trim() || undefined,
              ctrl.signal
            );

      jobPromise
        .then(() => {
          if (ctrl.signal.aborted) return;
          addToast(
            format === 'zip'
              ? 'Frame sequence exported to Downloads folder'
              : 'Exported to Downloads folder',
            'success'
          );
          abortControllerRef.current = null;
          setIsExportingSequence(false);
          useAppStore.getState().setAppActivity({ kind: 'idle' });
          onClose();
        })
        .catch((err) => {
          abortControllerRef.current = null;
          setIsExportingSequence(false);
          useAppStore.getState().setAppActivity({ kind: 'idle' });
          if (err?.name === 'AbortError' || ctrl.signal.aborted) {
            addToast('Export cancelled', 'info');
            return;
          }
          console.error('Export failed:', err);
          addToast(`${format.toUpperCase()} export failed`, 'error');
        });
      return;
    }

    const canvas = getSourceCanvas();
    if (!canvas) return;

    exportRaster(canvas, format, quality, filename, resolutionScale);

    try {
      const stored = localStorage.getItem('ditherforge_settings');
      const settings = stored ? JSON.parse(stored) : {};
      localStorage.setItem('ditherforge_settings', JSON.stringify({
        ...settings,
        defaultExportFormat: format
      }));
    } catch (e) {
    }

    addToast(`Exported to Downloads folder`, 'success');
    onClose();
  };

  const handleExportText = async () => {
    if (charSet === 'dedicated' && isAsciiMode) {
      try {
        setCopyError(null);
        const grid = await getFreshDedicatedGrid();
        if (!grid) return;
        downloadAsciiGridText(grid, {
          filename: filename.trim() || 'ditherforge_ascii',
          lineEnding: '\n'
        });
        addToast('Exported to Downloads folder', 'success');
        onClose();
      } catch (err: any) {
        setCopyError(err?.message || 'Failed to export ASCII text');
        addToast('ASCII text export failed', 'error');
      }
      return;
    }

    const canvas = getSourceCanvas();
    if (!canvas) return;
    exportCharacterGrid(canvas, charSet === 'dedicated' ? 'ascii' : charSet, Math.max(1, cellWidth), Math.max(1, cellHeight));
    addToast('Exported to Downloads folder', 'success');
    onClose();
  };

  const handleExportVector = () => {
    const canvas = getSourceCanvas();
    if (!canvas) return;
    exportSvgContours(canvas);
    addToast('Exported to Downloads folder', 'success');
    onClose();
  };

  if (!isOpen) return null;

  const hasSourceCanvas = Boolean(getSourceCanvas());
  const textCharsetItems = [
    ...(isAsciiMode
      ? [{ id: 'dedicated', label: 'Active ASCII Grid', hint: 'Exact engine' }]
      : []),
    { id: 'ascii', label: 'ASCII Ramp', hint: '.:-=+*#%@' },
    { id: 'blocks', label: 'Blocks', hint: '░▒▓█' },
    { id: 'braille', label: 'Braille', hint: '2×4 Matrix' }
  ];
  const disableCellInputs = charSet === 'braille' || charSet === 'dedicated';
  const activeExportId: ExportOptionId =
    activeTab === 'text' ? 'txt' : activeTab === 'vector' ? 'svg' : format;

  const phaseLabelMap: Record<ExportProgressPhase, string> = {
    decoding: 'Decoding frames…',
    dithering: 'Dithering frames…',
    encoding: format === 'gif' ? 'Encoding GIF…' : format === 'zip' ? 'Packaging ZIP…' : 'Encoding video…'
  };
  const phaseLabel = phaseLabelMap[exportPhase] || 'Exporting…';

  if (uiSkin === 'terminal') {
    const showScale = ['png', 'jpg', 'webp', 'zip'].includes(activeExportId);
    const activeLabel = EXPORT_AS_OPTIONS.find((o) => o.id === activeExportId)?.label || activeExportId.toUpperCase();

    return (
      <TerminalWindow
        title="Export.exe"
        isOpen={isOpen}
        onClose={handleCloseModal}
        defaultSize={{ w: 430, h: isExportingSequence ? 232 : 184 }}
        minSize={{ w: 320, h: isExportingSequence ? 232 : 184 }}
        disableResize={openOptMenu !== null}
        backgroundUrl={exeBgUrl}
        dataModal="export"
        ariaLabelledBy="export-dialog-title"
      >
        <div className="export-exe-row">
          <label className="export-exe-label" htmlFor="export-exe-filename">File Name:</label>
          <input
            id="export-exe-filename"
            type="text"
            className="export-exe-input"
            value={filename}
            disabled={isExportingSequence}
            onChange={(e) => setFilename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hasSourceCanvas && !isExportingSequence) {
                if (activeTab === 'image') handleExportImage();
                else if (activeTab === 'text') void handleExportText();
                else if (activeTab === 'vector') handleExportVector();
              }
            }}
          />
        </div>

        {isExportingSequence && (
          <div className="export-exe-progress-box">
            <div className="export-exe-progress-meta">
              <span>{phaseLabel}</span>
              <span>
                {exportFrameCounts.total > 0
                  ? `${exportFrameCounts.current}/${exportFrameCounts.total} · ${exportProgress}%`
                  : `${exportProgress}%`}
              </span>
            </div>
            <div className="export-exe-progress-track">
              <div
                className="export-exe-progress-fill"
                style={{ width: `${exportProgress}%` }}
              />
            </div>
          </div>
        )}

        <div
          className={`export-exe-action-bar ${!hasSourceCanvas ? 'disabled' : ''} ${isExportingSequence ? 'exporting' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => {
            if (!hasSourceCanvas || isExportingSequence) return;
            if (activeTab === 'image') handleExportImage();
            else if (activeTab === 'text') void handleExportText();
            else if (activeTab === 'vector') handleExportVector();
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && hasSourceCanvas && !isExportingSequence) {
              e.preventDefault();
              if (activeTab === 'image') handleExportImage();
              else if (activeTab === 'text') void handleExportText();
              else if (activeTab === 'vector') handleExportVector();
            }
          }}
        >
          <span className="export-exe-btn">
            {isExportingSequence ? `Exporting (${exportProgress}%)` : 'Export'}
          </span>

          <div className="export-exe-options">
            {isExportingSequence && (
              <div className="export-exe-opt-wrap" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="export-exe-opt-link export-exe-cancel-link"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCancelExport();
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
            {showScale && !isExportingSequence && (
              <div className="export-exe-opt-wrap" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="export-exe-opt-link"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenOptMenu((cur) => (cur === 'scale' ? null : 'scale'));
                  }}
                >
                  {resolutionScale}x
                </button>
                {openOptMenu === 'scale' && (
                  <div className="export-exe-opt-menu">
                    {[1, 2, 4].map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        className={`export-exe-opt-item ${resolutionScale === sc ? 'active' : ''}`}
                        onClick={() => {
                          setResolutionScale(sc);
                          setOpenOptMenu(null);
                        }}
                      >
                        <span>{sc}x</span>
                        {resolutionScale === sc && <span>*</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="export-exe-opt-wrap" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="export-exe-opt-link"
                onClick={() => setOpenOptMenu((cur) => (cur === 'format' ? null : 'format'))}
              >
                {activeLabel}
              </button>
              {openOptMenu === 'format' && (
                <div className="export-exe-opt-menu">
                  {EXPORT_AS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`export-exe-opt-item ${activeExportId === opt.id ? 'active' : ''}`}
                      onClick={() => {
                        setActiveTab(opt.tab);
                        if (opt.tab === 'image') {
                          setFormat(opt.id as ImageFormat);
                        }
                        setOpenOptMenu(null);
                      }}
                    >
                      <span>{opt.label}</span>
                      {activeExportId === opt.id && <span>*</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </TerminalWindow>
    );
  }

  return createPortal(
    <div className="modal-backdrop" onClick={handleCloseModal}>
      <div
        className="export-dialog"
        data-df-modal="export"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
      >
        {/* Modal Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Download size={16} style={{ color: 'var(--text-dim)' }} />
            <span id="export-dialog-title" style={{ fontWeight: 600, fontSize: '0.95rem' }}>
              {uiSkin === 'terminal' ? 'Export As' : 'Export'}
            </span>
          </div>
          <Tooltip text={isExportingSequence ? 'Cancel & close' : 'Close dialog'}>
            <button className="tool-icon-btn" onClick={handleCloseModal} aria-label="Close dialog">
              <X size={16} />
            </button>
          </Tooltip>
        </div>

        {uiSkin === 'terminal' ? (
          <div className="export-all-options-section">
            <div className="export-form-row" style={{ marginBottom: 0 }}>
              <label className="export-form-label" htmlFor="export-terminal-format">Format</label>
              <div className="export-form-control">
                <Dropdown
                  id="export-terminal-format"
                  value={activeExportId}
                  onChange={(val) => {
                    const opt = EXPORT_AS_OPTIONS.find((o) => o.id === val);
                    if (!opt) return;
                    setActiveTab(opt.tab);
                    if (opt.tab === 'image') {
                      setFormat(opt.id as ImageFormat);
                    }
                  }}
                  width="100%"
                  items={EXPORT_AS_OPTIONS.map((opt) => ({
                    id: opt.id,
                    label: opt.label,
                  }))}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="export-tabs">
            <button
              className={`export-tab-btn ${activeTab === 'image' ? 'active' : ''}`}
              onClick={() => setActiveTab('image')}
            >
              Image
            </button>
            <button
              className={`export-tab-btn ${activeTab === 'text' ? 'active' : ''}`}
              onClick={() => setActiveTab('text')}
            >
              Text
            </button>
            <button
              className={`export-tab-btn ${activeTab === 'vector' ? 'active' : ''}`}
              onClick={() => setActiveTab('vector')}
            >
              Vector
            </button>
          </div>
        )}

        {/* Modal Body */}
        <div className="modal-body export-modal-body" style={{ padding: '16px 20px' }}>
          {/* TAB 1: IMAGE & VIDEO / SEQUENCE */}
          {activeTab === 'image' && (
            <div>
              {uiSkin !== 'terminal' && (
                <div className="export-form-row">
                  <label className="export-form-label" htmlFor="export-image-format">Format</label>
                  <div className="export-form-control">
                    <Dropdown
                      id="export-image-format"
                      value={format}
                      onChange={(val) => setFormat(val as ImageFormat)}
                      width="100%"
                      items={[
                        { id: 'png', label: 'PNG', hint: 'Lossless 24/32-bit' },
                        { id: 'jpg', label: 'JPG', hint: 'Web Compressed' },
                        { id: 'webp', label: 'WebP', hint: 'Modern Lightweight' },
                        { id: 'gif', label: 'GIF', hint: 'Animated / Multi-Frame' },
                        { id: 'mp4', label: 'MP4', hint: 'H.264 Video' },
                        { id: 'mov', label: 'MOV', hint: 'QuickTime Video' },
                        { id: 'webm', label: 'WebM', hint: 'VP9 / VP8 Video' },
                        { id: 'zip', label: 'PNG Sequence (ZIP)', hint: 'All Animation Frames' }
                      ]}
                    />
                  </div>
                </div>
              )}

              {['png', 'jpg', 'webp', 'zip'].includes(format) && (
                <div className="export-form-row">
                  <label className="export-form-label" htmlFor="export-resolution-scale">Scale</label>
                  <div className="export-form-control">
                    <Dropdown
                      id="export-resolution-scale"
                      value={String(resolutionScale)}
                      onChange={(val) => setResolutionScale(Number(val))}
                      width="100%"
                      items={
                        uiSkin === 'terminal'
                          ? [
                              { id: '1', label: '1x' },
                              { id: '2', label: '2x' },
                              { id: '4', label: '4x' }
                            ]
                          : [
                              { id: '1', label: '1x (Original)', hint: 'Native resolution' },
                              { id: '2', label: '2x (Crisp)', hint: 'Pixel-perfect 2x upscale' },
                              { id: '4', label: '4x (Ultra HD)', hint: 'Pixel-perfect 4x upscale' }
                            ]
                      }
                    />
                  </div>
                </div>
              )}

              {format === 'jpg' && (
                <div
                  className="export-transparency-hint"
                  style={{
                    fontSize: '11px',
                    color: 'var(--text-muted, #D8D8D8)',
                    marginBottom: '12px',
                    padding: '8px 12px',
                    background: 'color-mix(in srgb, var(--status-warning) 12%, transparent)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-sm)'
                  }}
                >
                  Transparency Notice: JPEG does not support alpha channels. Transparent areas will be flattened to black. Use PNG or WebP to preserve transparency.
                </div>
              )}

              {(format === 'jpg' || format === 'webp') && (
                <div className="export-form-row">
                  <label className="export-form-label" htmlFor="export-image-quality">Quality</label>
                  <div className="export-form-control" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', height: '26px' }}>
                      <input
                        id="export-image-quality"
                        type="range"
                        className="control-slider"
                        min="0.1"
                        max="1.0"
                        step="0.01"
                        value={quality}
                        onChange={(e) => setQuality(parseFloat(e.target.value))}
                        style={{
                          flex: 1,
                          width: '100%',
                          '--slider-fill': `${Math.max(0, Math.min(100, ((quality - 0.1) / (1.0 - 0.1)) * 100)).toFixed(1)}%`
                        } as React.CSSProperties}
                      />
                    </div>
                    <div
                      className="control-num-input"
                      style={{
                        width: '56px',
                        minWidth: '56px',
                        maxWidth: '56px',
                        flex: '0 0 56px',
                        textAlign: 'center',
                        height: '28px',
                        lineHeight: '26px',
                        fontSize: '0.78rem',
                        marginTop: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      {Math.round(quality * 100)}%
                    </div>
                  </div>
                </div>
              )}

              <div className="export-form-row">
                <label className="export-form-label" htmlFor="export-image-filename">Filename</label>
                <div className="export-form-control">
                  <input
                    id="export-image-filename"
                    type="text"
                    className="export-input"
                    value={filename}
                    onChange={(e) => setFilename(e.target.value)}
                    placeholder="ditherforge_export"
                  />
                </div>
              </div>

              <div className="export-preview-container">
                <div className="export-preview-label">Preview:</div>
                {(() => {
                  const srcCanvas = getSourceCanvas();
                  const srcW = srcCanvas?.width || 0;
                  const srcH = srcCanvas?.height || 0;
                  const maxPreviewH =
                    typeof window !== 'undefined'
                      ? Math.min(200, Math.max(120, Math.round(window.innerHeight * 0.28)))
                      : 190;
                  const isTerminalDynamic = uiSkin === 'terminal' && hasSourceCanvas && srcW > 0 && srcH > 0;
                  return (
                    <div
                      className="export-preview-box"
                      title={hasSourceCanvas ? 'Click to enlarge preview' : undefined}
                      onClick={() => {
                        if (!hasSourceCanvas) return;
                        const src = previewCanvasRef.current || getSourceCanvas();
                        if (src) {
                          setPreviewPopupUrl(src.toDataURL('image/png'));
                        }
                      }}
                      style={
                        isTerminalDynamic
                          ? {
                              padding: 0,
                              minHeight: '64px',
                              maxHeight: `${maxPreviewH}px`,
                              cursor: hasSourceCanvas ? 'zoom-in' : 'default',
                            }
                          : hasSourceCanvas
                            ? { cursor: 'zoom-in' }
                            : undefined
                      }
                    >
                      {hasSourceCanvas ? (
                        <>
                          <canvas
                            ref={previewCanvasRef}
                            style={
                              isTerminalDynamic
                                ? {
                                    width: srcW >= srcH ? '100%' : 'auto',
                                    height: 'auto',
                                    maxWidth: '100%',
                                    maxHeight: `${maxPreviewH}px`,
                                    aspectRatio: `${srcW} / ${srcH}`,
                                    display: 'block',
                                    objectFit: 'contain',
                                    margin: '0 auto',
                                  }
                                : { maxWidth: '100%', maxHeight: '180px', display: 'block', objectFit: 'contain' }
                            }
                          />
                          {srcCanvas && (
                            <div className="export-preview-badge">
                              {srcW * (['png', 'jpg', 'webp', 'zip'].includes(format) ? resolutionScale : 1)} × {srcH * (['png', 'jpg', 'webp', 'zip'].includes(format) ? resolutionScale : 1)} px
                              {['png', 'jpg', 'webp', 'zip'].includes(format) && resolutionScale > 1 && ` (${resolutionScale}x)`}
                            </div>
                          )}
                        </>
                      ) : (
                        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          No active image loaded in viewport
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* TAB 2: TEXT */}
          {activeTab === 'text' && (
            <div>
              <div className="export-form-row" style={{ alignItems: uiSkin === 'terminal' ? 'flex-start' : 'center' }}>
                {uiSkin === 'terminal' ? (
                  <>
                    <span className="export-form-label" style={{ paddingTop: '6px' }}>Character Set</span>
                    <div className="export-form-control export-charset-grid">
                      {textCharsetItems.map((cs) => (
                        <button
                          key={cs.id}
                          type="button"
                          className={`export-option-btn export-charset-btn ${charSet === cs.id ? 'active' : ''}`}
                          onClick={() => setCharSet(cs.id as CharSetType)}
                        >
                          <span className="export-option-label">{cs.label}</span>
                          <span className="export-option-sublabel">{cs.hint}</span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <label className="export-form-label" htmlFor="export-text-charset">Character Set</label>
                    <div className="export-form-control">
                      <Dropdown
                        id="export-text-charset"
                        value={charSet}
                        onChange={(val) => setCharSet(val as CharSetType)}
                        width="100%"
                        items={textCharsetItems}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="export-form-row">
                <label className="export-form-label" htmlFor="export-text-cellw">Cell Width</label>
                <div className="export-form-control">
                  <input
                    id="export-text-cellw"
                    type="number"
                    min="1"
                    max="64"
                    className="export-input"
                    value={cellWidth}
                    onChange={(e) => setCellWidth(Math.max(1, parseInt(e.target.value) || 1))}
                    disabled={disableCellInputs}
                  />
                  {charSet === 'braille' && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      (Fixed 2×4 dot subgrid)
                    </span>
                  )}
                  {charSet === 'dedicated' && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      (Uses active ASCII layout)
                    </span>
                  )}
                </div>
              </div>

              <div className="export-form-row">
                <label className="export-form-label" htmlFor="export-text-cellh">Cell Height</label>
                <div className="export-form-control">
                  <input
                    id="export-text-cellh"
                    type="number"
                    min="1"
                    max="64"
                    className="export-input"
                    value={cellHeight}
                    onChange={(e) => setCellHeight(Math.max(1, parseInt(e.target.value) || 1))}
                    disabled={disableCellInputs}
                  />
                  {charSet === 'braille' && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      (Fixed 2×4 dot subgrid)
                    </span>
                  )}
                  {charSet === 'dedicated' && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      (Uses active ASCII layout)
                    </span>
                  )}
                </div>
              </div>

              <div className="export-preview-container">
                <div className="export-preview-label">Preview (first ~10 lines):</div>
                <div className="export-text-preview">
                  {textPreview}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: VECTOR */}
          {activeTab === 'vector' && (
            <div>
              <div className="export-form-row">
                <label className="export-form-label">Format</label>
                <div className="export-form-control">
                  <input
                    type="text"
                    className="export-input"
                    value="SVG Vector Contours (1px Crisp Rects)"
                    readOnly
                    style={{ opacity: 0.85, cursor: 'default' }}
                  />
                </div>
              </div>

              <div className="export-preview-container">
                <div className="export-preview-label">Preview (SVG header snippet):</div>
                <div className="export-text-preview" style={{ height: '140px' }}>
                  {vectorPreview}
                </div>
              </div>
            </div>
          )}

          {copyError && (
            <div style={{ color: 'var(--accent-red)', fontSize: '0.75rem', marginTop: '8px' }}>
              {copyError}
            </div>
          )}

          {isExportingSequence && (
            <div className="df-export-progress-panel" role="status" aria-live="polite">
              <div className="df-export-progress-header">
                <span className="df-export-progress-phase">{phaseLabel}</span>
                <span className="df-export-progress-stats">
                  {exportFrameCounts.total > 0
                    ? `${exportFrameCounts.current} / ${exportFrameCounts.total} frames · ${exportProgress}%`
                    : `${exportProgress}%`}
                </span>
              </div>
              <div className="df-export-progress-track">
                <div
                  className="df-export-progress-fill"
                  style={{ width: `${exportProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="export-footer-actions">
          {isExportingSequence && (
            <button
              type="button"
              className="action-btn df-export-cancel-btn"
              onClick={handleCancelExport}
            >
              Cancel Export
            </button>
          )}
          {(activeTab === 'image' || activeTab === 'text') && !isExportingSequence && (
            <button
              type="button"
              className="action-btn"
              onClick={handleCopy}
              disabled={!hasSourceCanvas}
              style={{ minWidth: '90px' }}
            >
              {isCopied ? (
                <>
                  <Check size={14} style={{ color: 'var(--text-dim)' }} />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy size={14} />
                  <span>Copy</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            className="action-btn primary"
            disabled={!hasSourceCanvas || isExportingSequence}
            onClick={() => {
              if (activeTab === 'image') handleExportImage();
              else if (activeTab === 'text') void handleExportText();
              else if (activeTab === 'vector') handleExportVector();
            }}
            style={{
              borderRadius: '10px',
              fontWeight: 600,
              border: 'none',
              minWidth: '120px'
            }}
          >
            <Download size={14} />
            <span>
              {isExportingSequence
                ? `Exporting (${exportProgress}%)`
                : uiSkin === 'terminal'
                  ? `Export ${activeExportId.toUpperCase()}`
                  : 'Export'}
            </span>
          </button>
        </div>
      </div>
      {previewPopupUrl && (
        <div
          className="modal-backdrop export-preview-lightbox-backdrop"
          style={{ zIndex: 10020, background: 'rgba(0, 0, 0, 0.78)' }}
          onClick={(e) => {
            e.stopPropagation();
            setPreviewPopupUrl(null);
          }}
        >
          <div
            className="export-preview-lightbox"
            data-df-modal="export-preview-lightbox"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              background: 'var(--tm-panel, var(--bg-panel, #1e1e20))',
              border: '1px solid var(--tm-border-strong, var(--border-color, #444))',
              borderRadius: '6px',
              padding: 0,
              overflow: 'hidden',
              maxWidth: '92vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              boxShadow: '0 12px 32px rgba(0, 0, 0, 0.65)',
            }}
          >
            <div className="modal-header" style={{ padding: '6px 10px' }}>
              <span style={{ fontSize: '12px', color: 'var(--tm-text, var(--text-main))' }}>
                Preview
              </span>
              <button
                type="button"
                className="tool-icon-btn"
                aria-label="Close preview"
                onClick={() => setPreviewPopupUrl(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div style={{ padding: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <img
                src={previewPopupUrl}
                alt="Export preview"
                style={{
                  display: 'block',
                  maxWidth: '84vw',
                  maxHeight: '78vh',
                  minWidth: 'min(520px, 75vw)',
                  width: 'auto',
                  height: 'auto',
                  imageRendering: 'pixelated',
                  objectFit: 'contain',
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};

