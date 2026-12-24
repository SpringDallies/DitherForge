import { Logo } from '../common/Logo';
import { AnvilLogo3D } from '../common/AnvilLogo3D';
import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { Dropdown } from '../common/Dropdown';
import { SmoothSlider } from '../common/SmoothSlider';
import { RollingNumberInput } from '../common/RollingNumber';
import { SidebarSectionScrollbar } from './SidebarSectionScrollbar';
import { Tooltip } from '../common/Tooltip';
import { ColorPicker } from '../common/ColorPicker';
import { useAppStore } from '../../state/useAppStore';
import { historyManager } from '../../state/historyManager';
import { useLenis } from '../../hooks/useLenis';
import { applyPerformanceSettings, areAnimationsEnabled, getStoredSettings, saveStoredSettings, type DitherForgeSettings, type LogoMode } from '../dialogs/SettingsDialog';
// Import frozen registries UNCHANGED
// @ts-ignore
import { ALGORITHM_REGISTRY } from '../../dither-engine/algorithms.js';
import { LEGACY_ALGORITHM_REGISTRY } from '../../algorithms/legacy';
import { GLYPHFORGE_ALGORITHM_REGISTRY } from '../../algorithms/glyphforge';
import { CUSTOM_ALGORITHM_REGISTRY } from '../../algorithms/custom';
import { ASCII_ALGORITHM_REGISTRY, isAsciiAlgorithmId, DEFAULT_ASCII_SETTINGS, downloadAsciiGridText, type AsciiAlgorithmId } from '../../ascii';
import { ShapeShifterPanel } from '../algorithms/ShapeShifterPanel';

const ALL_ALGORITHMS: any[] = [...ALGORITHM_REGISTRY, ...LEGACY_ALGORITHM_REGISTRY, ...GLYPHFORGE_ALGORITHM_REGISTRY, ...CUSTOM_ALGORITHM_REGISTRY, ...ASCII_ALGORITHM_REGISTRY];

// @ts-ignore
import { BUILTIN_PALETTES, extractPaletteMedianCut, extractPaletteKMeans, hexToRgba, rgbaToHex } from '../../dither-engine/palettes.js';
import { ALL_APP_PALETTES, findAppPaletteById } from '../../utils/customPalettes';
import { ColourForgeModal } from '../dialogs/ColourForgeModal';
// @ts-ignore
import { AVAILABLE_EFFECT_TYPES } from '../../dither-engine/effect-stack.js';
// @ts-ignore
import { exportRaster } from '../../dither-engine/exporters.js';
import {
  downloadAnimatedGif,
  downloadAnimatedVideo,
  getExportCanvas,
  renderFullResolutionAsciiGrid,
  type ExportProgressPhase
} from '../../utils/animationExport';
import { parseColorFromClipboard } from '../../utils/colorPaste';
import { loadUserPresets, saveUserPresets } from '../../ui/presets.js';
import { getEffectDescriptor, getEffectParamsMeta, getAllEffects, mergePresetEffects, BlendMode, EffectCategory } from '../../effects';
import { loadUserPresetsV2, saveUserPresetsV2, type PresetV2 } from '../../effects/presets';
import {
  AsciiBaseControls,
  AsciiTypographyGridControls,
  AsciiToneSamplingControls,
  AsciiColorBackgroundControls,
  AsciiEffectsControls
} from '../ascii/AsciiControlsPanel';
import { 
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  RotateCcw,
  Layers,
  Sun,
  Moon,
  Plus,
  Search,
  Palette
} from 'lucide-react';

const CATEGORY_KEYS = [
  'all',
  'ascii',
  'basic',
  'error_diffusion',
  'glitch_effects',
  'medieval_woodcut',
  'ordered',
  'patterned',
  'polygon',
  'shape_shifter',
  'special_effects'
];

const getSliderFill = (val: number, min: number, max: number): React.CSSProperties => {
  const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
  return { '--slider-fill': `${pct.toFixed(1)}%` } as React.CSSProperties;
};

// Pure RGB <-> HSL helpers for zero-lag custom HSL color picker
const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
};

const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  h = ((h % 360) + 360) % 360;
  const sNorm = Math.max(0, Math.min(100, s)) / 100;
  const lNorm = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lNorm - c / 2;
  let rPrime = 0;
  let gPrime = 0;
  let bPrime = 0;

  if (h >= 0 && h < 60) {
    rPrime = c; gPrime = x; bPrime = 0;
  } else if (h >= 60 && h < 120) {
    rPrime = x; gPrime = c; bPrime = 0;
  } else if (h >= 120 && h < 180) {
    rPrime = 0; gPrime = c; bPrime = x;
  } else if (h >= 180 && h < 240) {
    rPrime = 0; gPrime = x; bPrime = c;
  } else if (h >= 240 && h < 300) {
    rPrime = x; gPrime = 0; bPrime = c;
  } else {
    rPrime = c; gPrime = 0; bPrime = x;
  }

  return [
    Math.max(0, Math.min(255, Math.round((rPrime + m) * 255))),
    Math.max(0, Math.min(255, Math.round((gPrime + m) * 255))),
    Math.max(0, Math.min(255, Math.round((bPrime + m) * 255)))
  ];
};

interface SwatchColorPickerPopoverProps {
  activeSwatchIndex: number;
  workingPalette: number[][];
  popoverLeftOffset: number;
  arrowLeftOffset: number;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  isClosing?: boolean;
  isOpening?: boolean;
  onUpdateColor: (idx: number, rgba: number[]) => void;
  onAddLighter: () => void;
  onAddDarker: () => void;
  onDelete: () => void;
  sliderPointerProps: {
    onPointerDown: (e: React.PointerEvent<HTMLInputElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLInputElement>) => void;
  };
}

const SwatchColorPickerPopover: React.FC<SwatchColorPickerPopoverProps> = ({
  activeSwatchIndex,
  workingPalette,
  popoverLeftOffset,
  arrowLeftOffset,
  popoverRef,
  isClosing = false,
  isOpening = false,
  onUpdateColor,
  onAddLighter,
  onAddDarker,
  onDelete,
  sliderPointerProps
}) => {
  const currentSwatch = workingPalette[activeSwatchIndex] || [255, 255, 255, 255];
  const initialHsl = useMemo(() => {
    return rgbToHsl(currentSwatch[0] ?? 255, currentSwatch[1] ?? 255, currentSwatch[2] ?? 255);
  }, [activeSwatchIndex]);

  const [localHsl, setLocalHsl] = useState<[number, number, number]>(initialHsl);
  const [copiedHex, setCopiedHex] = useState<'copied' | 'pasted' | false>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const animRef = useRef<number | null>(null);
  const prevIndexRef = useRef<number>(activeSwatchIndex);
  const currentHslRef = useRef<[number, number, number]>(initialHsl);
  const isDraggingLocalRef = useRef<boolean>(false);
  const lastEmittedRgbRef = useRef<[number, number, number]>([
    currentSwatch[0] ?? 255,
    currentSwatch[1] ?? 255,
    currentSwatch[2] ?? 255
  ]);

  useEffect(() => {
    const sw = workingPalette[activeSwatchIndex];
    if (!sw) return;

    // Check if store update is an echo of our own emitted RGB
    const isOurOwnUpdate =
      lastEmittedRgbRef.current[0] === sw[0] &&
      lastEmittedRgbRef.current[1] === sw[1] &&
      lastEmittedRgbRef.current[2] === sw[2];

    if (prevIndexRef.current === activeSwatchIndex) {
      if (isOurOwnUpdate || isDraggingLocalRef.current) {
        return;
      }
    }

    let targetHsl = rgbToHsl(sw[0] ?? 0, sw[1] ?? 0, sw[2] ?? 0);

    // If target color is achromatic (white, black, gray with S=0, L=0, or L=100),
    // Hue has no visual effect. Preserve existing Hue so H slider doesn't jump to 0!
    const isTargetAchromatic = targetHsl[1] === 0 || targetHsl[2] === 0 || targetHsl[2] === 100;
    if (isTargetAchromatic) {
      targetHsl = [currentHslRef.current[0], targetHsl[1], targetHsl[2]];
    }

    if (prevIndexRef.current !== activeSwatchIndex) {
      prevIndexRef.current = activeSwatchIndex;

      if (animRef.current !== null) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }

      if (!areAnimationsEnabled()) {
        currentHslRef.current = targetHsl;
        setLocalHsl(targetHsl);
        return;
      }

      // Snappy swatch switch animation (160ms matching popover slide)
      const startHsl = [...currentHslRef.current] as [number, number, number];
      const startTime = performance.now();
      const duration = 160;

      // Linear distance along the slider track (no wrapping/teleportation across 0/360)
      const dH = targetHsl[0] - startHsl[0];
      const dS = targetHsl[1] - startHsl[1];
      const dL = targetHsl[2] - startHsl[2];

      const easeOutSnappy = (t: number) => 1 - Math.pow(1 - t, 3.5);

      const step = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        const factor = easeOutSnappy(progress);

        if (progress >= 1) {
          animRef.current = null;
          currentHslRef.current = targetHsl;
          setLocalHsl(targetHsl);
        } else {
          const curH = Math.max(0, Math.min(360, Math.round(startHsl[0] + dH * factor)));
          const curS = Math.max(0, Math.min(100, Math.round(startHsl[1] + dS * factor)));
          const curL = Math.max(0, Math.min(100, Math.round(startHsl[2] + dL * factor)));
          const nextHsl: [number, number, number] = [curH, curS, curL];
          currentHslRef.current = nextHsl;
          setLocalHsl(nextHsl);
          animRef.current = requestAnimationFrame(step);
        }
      };

      animRef.current = requestAnimationFrame(step);
    } else {
      if (animRef.current === null) {
        currentHslRef.current = targetHsl;
        setLocalHsl(targetHsl);
      }
    }
  }, [activeSwatchIndex, workingPalette]);

  useEffect(() => {
    return () => {
      if (animRef.current !== null) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (isClosing) return;
    const handlePasteColor = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) &&
        !(popoverRef.current && popoverRef.current.contains(target))
      ) {
        return;
      }
      const text = e.clipboardData?.getData('text/plain') || '';
      const parsed = parseColorFromClipboard(text);
      if (!parsed) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      if (animRef.current !== null) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
      let targetHsl = rgbToHsl(parsed.r, parsed.g, parsed.b);
      if (targetHsl[1] === 0 || targetHsl[2] === 0 || targetHsl[2] === 100) {
        targetHsl = [currentHslRef.current[0], targetHsl[1], targetHsl[2]];
      }
      currentHslRef.current = targetHsl;
      setLocalHsl(targetHsl);
      lastEmittedRgbRef.current = [parsed.r, parsed.g, parsed.b];
      onUpdateColor(activeSwatchIndex, [parsed.r, parsed.g, parsed.b, 255]);
      setCopiedHex('pasted');
      setTimeout(() => setCopiedHex(false), 1200);
    };
    window.addEventListener('paste', handlePasteColor, true);
    return () => window.removeEventListener('paste', handlePasteColor, true);
  }, [isClosing, activeSwatchIndex, onUpdateColor, popoverRef]);

  const handleSliderChange = (type: 'h' | 's' | 'l', val: number) => {
    if (animRef.current !== null) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
    let [h, s, l] = currentHslRef.current;
    if (type === 'h') h = Math.max(0, Math.min(360, isNaN(val) ? 0 : val));
    if (type === 's') s = Math.max(0, Math.min(100, isNaN(val) ? 0 : val));
    if (type === 'l') l = Math.max(0, Math.min(100, isNaN(val) ? 0 : val));

    const nextHsl: [number, number, number] = [h, s, l];
    currentHslRef.current = nextHsl;
    setLocalHsl(nextHsl);

    const [r, g, b] = hslToRgb(h, s, l);
    lastEmittedRgbRef.current = [r, g, b];
    onUpdateColor(activeSwatchIndex, [r, g, b, 255]);
  };

  const handlePointerDownWithFlag = (e: React.PointerEvent<HTMLInputElement>) => {
    isDraggingLocalRef.current = true;
    setIsDragging(true);
    sliderPointerProps.onPointerDown(e);
  };

  const handlePointerUpWithFlag = (e: React.PointerEvent<HTMLInputElement>) => {
    isDraggingLocalRef.current = false;
    setIsDragging(false);
    sliderPointerProps.onPointerUp(e);
  };

  const safeHsl = localHsl || [0, 0, 100];
  const [pr, pg, pb] = hslToRgb(safeHsl[0] ?? 0, safeHsl[1] ?? 0, safeHsl[2] ?? 100);
  const localHex = rgbaToHex(pr, pg, pb).toUpperCase();
  const hexLum = (0.2126 * pr + 0.7152 * pg + 0.0722 * pb) / 255;
  const hexTextColor = hexLum > 0.48 ? '#333339' : '#DEDEDE';

  const popoverClassName = [
    'replica-callout-popover',
    isOpening ? 'opening' : '',
    isClosing ? 'closing' : ''
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={popoverRef}
      className={popoverClassName}
      style={{
        left: `${popoverLeftOffset}px`
      }}
    >
      {/* Callout Arrow pointing to active swatch */}
      <svg
        className="replica-callout-arrow"
        viewBox="0 0 16 9"
        style={{ left: `${arrowLeftOffset}px` }}
      >
        <path d="M0,9 L8,1 L16,9" fill="var(--bg-secondary)" stroke="var(--border-color)" strokeWidth="1.5" strokeLinejoin="round" />
        <rect x="0.5" y="8" width="15" height="2" fill="var(--bg-secondary)" stroke="none" />
      </svg>

      {/* Top Rectangular Color Preview Block */}
      <div
        className={`replica-swatch-preview-box ${isDragging ? 'is-dragging' : ''}`}
        style={{
          backgroundColor: `hsl(${safeHsl[0]}, ${safeHsl[1]}%, ${safeHsl[2]}%)`,
          borderRadius: '12px',
          border: 'none',
          boxShadow: 'none',
          cursor: 'pointer'
        }}
        onClick={(e) => {
          e.stopPropagation();
          try {
            navigator.clipboard.writeText(localHex);
          } catch {}
          setCopiedHex('copied');
          setTimeout(() => setCopiedHex(false), 1200);
        }}
        aria-label="Click color to copy hex, or press Ctrl+V to paste Hex/HCL"
      >
        <span className="replica-swatch-hex-text" style={{ color: hexTextColor }}>
          {copiedHex === 'pasted' ? 'PASTED!' : copiedHex === 'copied' ? 'COPIED!' : (localHex || '').replace('#', '')}
        </span>
      </div>

      {/* HSL Sliders */}
      <div className="replica-hsl-container">
        {/* H */}
        <div className="replica-hsl-row">
          <span className="replica-hsl-label">H</span>
          <input
            type="range"
            className="replica-hsl-slider hue-slider"
            min={0}
            max={360}
            step={1}
            value={safeHsl[0]}
            onPointerDown={handlePointerDownWithFlag}
            onPointerUp={handlePointerUpWithFlag}
            onDoubleClick={() => handleSliderChange('h', 0)}
            onChange={(e) => handleSliderChange('h', parseInt(e.target.value, 10))}
          />
          <span className="replica-hsl-val">{safeHsl[0]}°</span>
        </div>

        {/* S */}
        <div className="replica-hsl-row">
          <span className="replica-hsl-label">S</span>
          <input
            type="range"
            className="replica-hsl-slider sat-slider"
            min={0}
            max={100}
            step={1}
            value={safeHsl[1]}
            style={{
              background: `linear-gradient(to right, hsl(${safeHsl[0]}, 0%, 50%), hsl(${safeHsl[0]}, 100%, 50%))`
            }}
            onPointerDown={handlePointerDownWithFlag}
            onPointerUp={handlePointerUpWithFlag}
            onDoubleClick={() => handleSliderChange('s', 100)}
            onChange={(e) => handleSliderChange('s', parseInt(e.target.value, 10))}
          />
          <span className="replica-hsl-val">{safeHsl[1]}%</span>
        </div>

        {/* L */}
        <div className="replica-hsl-row">
          <span className="replica-hsl-label">L</span>
          <input
            type="range"
            className="replica-hsl-slider light-slider"
            min={0}
            max={100}
            step={1}
            value={safeHsl[2]}
            style={{
              background: `linear-gradient(to right, #000000, hsl(${safeHsl[0]}, ${safeHsl[1]}%, 50%), #ffffff)`
            }}
            onPointerDown={handlePointerDownWithFlag}
            onPointerUp={handlePointerUpWithFlag}
            onDoubleClick={() => handleSliderChange('l', 50)}
            onChange={(e) => handleSliderChange('l', parseInt(e.target.value, 10))}
          />
          <span className="replica-hsl-val">{safeHsl[2]}%</span>
        </div>
      </div>

      {/* Segmented 3-Button Toolbar Pill: Sun | Moon | Clear */}
      <div className="replica-popover-toolbar">
        <button
          type="button"
          className="replica-popover-tool-btn"
          disabled={workingPalette.length >= 32}
          onClick={onAddLighter}
          aria-label="Add lighter swatch"
        >
          <Sun size={15} strokeWidth={2.2} />
        </button>
        <div className="replica-popover-tool-divider" />
        <button
          type="button"
          className="replica-popover-tool-btn"
          disabled={workingPalette.length >= 32}
          onClick={onAddDarker}
          aria-label="Add darker swatch"
        >
          <Moon size={15} strokeWidth={2.2} />
        </button>
        <div className="replica-popover-tool-divider" />
        <button
          type="button"
          className="replica-popover-tool-btn"
          disabled={workingPalette.length <= 2}
          onClick={onDelete}
          aria-label="Delete swatch"
        >
          <X size={16} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
};

export const RightSidebar: React.FC = () => {
  const [isColourForgeOpen, setIsColourForgeOpen] = useState<boolean>(false);
  const paletteResetTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (paletteResetTimerRef.current !== null) {
        window.clearTimeout(paletteResetTimerRef.current);
      }
    };
  }, []);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [collapsedSections, setCollapsedSections] = useState<{ [key: string]: boolean }>(() => {
    if (typeof window !== 'undefined') {
      const sec = new URLSearchParams(window.location.search).get('section');
      if (sec === 'adjustments') {
        return { style: false, adjustments: false, ascii: false, palette: true, effects: true, presets: true };
      }
      if (sec === 'palette') {
        return { style: true, adjustments: true, ascii: false, palette: false, effects: true, presets: true };
      }
      try {
        const saved = localStorage.getItem('ditherforge_collapsed_sections');
        if (saved) return JSON.parse(saved);
      } catch {}
    }
    return {
      style: false,
      adjustments: false,
      ascii: false,
      asciiTypographyGrid: false,
      asciiToneSampling: false,
      asciiColorBackground: false,
      asciiEffectsSection: false,
      palette: false,
      effects: false,
      presets: false
    };
  });

  const [userPresets, setUserPresets] = useState<PresetV2[]>(() => loadUserPresetsV2());
  const [newPresetName, setNewPresetName] = useState('');
  const [isCreatePresetModalOpen, setIsCreatePresetModalOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const scrollWrapperRef = useRef<HTMLDivElement>(null);
  const scrollContentRef = useRef<HTMLDivElement>(null);
  const lenisRef = useLenis({ wrapper: scrollWrapperRef, content: scrollContentRef });

  // App store selectors
  const algorithmId = useAppStore((state) => state.algorithmId);
  const setAlgorithmId = useAppStore((state) => state.setAlgorithmId);
  const renderMode = useAppStore((state) => state.renderMode);
  const setRenderMode = useAppStore((state) => state.setRenderMode);
  const asciiSettings = useAppStore((state) => state.asciiSettings);
  const patchAsciiSettings = useAppStore((state) => state.patchAsciiSettings);
  const setAsciiSetting = useAppStore((state) => state.setAsciiSetting);
  const algoParams = useAppStore((state) => state.algoParams);
  const updateCurrentAlgoParam = useAppStore((state) => state.updateCurrentAlgoParam);
  const resetCurrentAlgoParams = useAppStore((state) => state.resetCurrentAlgoParams);
  const resetAsciiSettings = useAppStore((state) => state.resetAsciiSettings);
  const resetAlgoParamToDefault = useAppStore((state) => state.resetAlgoParamToDefault);

  const setIsDraggingSlider = useAppStore((state) => state.setIsDraggingSlider);

  // Adjustments & Locks
  const brightness = useAppStore((state) => state.brightness);
  const contrast = useAppStore((state) => state.contrast);
  const saturation = useAppStore((state) => state.saturation);
  const hue = useAppStore((state) => state.hue);
  const gamma = useAppStore((state) => state.gamma);
  const blur = useAppStore((state) => state.blur);
  const denoise = useAppStore((state) => state.denoise);
  const highlight = useAppStore((state) => state.highlight);
  const depth = useAppStore((state) => state.depth);
  const setBrightness = useAppStore((state) => state.setBrightness);
  const setContrast = useAppStore((state) => state.setContrast);
  const setSaturation = useAppStore((state) => state.setSaturation);
  const setHue = useAppStore((state) => state.setHue);
  const setGamma = useAppStore((state) => state.setGamma);
  const setBlur = useAppStore((state) => state.setBlur);
  const setDenoise = useAppStore((state) => state.setDenoise);
  const setHighlight = useAppStore((state) => state.setHighlight);
  const setDepth = useAppStore((state) => state.setDepth);

  const resetAdjustmentParam = useAppStore((state) => state.resetAdjustmentParam);
  const resetAllAdjustments = useAppStore((state) => state.resetAllAdjustments);
  const resetEffects = useAppStore((state) => state.resetEffects);

  // Palette & Effects & Reset
  const activePaletteId = useAppStore((state) => state.activePaletteId);
  const setActivePaletteId = useAppStore((state) => state.setActivePaletteId);
  const workingPalette = useAppStore((state) => state.workingPalette);
  const paletteDepth = useAppStore((state) => state.paletteDepth);
  const updateSwatchColor = useAppStore((state) => state.updateSwatchColor);
  const addSwatch = useAppStore((state) => state.addSwatch);
  const removeSwatch = useAppStore((state) => state.removeSwatch);
  const setPaletteDepth = useAppStore((state) => state.setPaletteDepth);
  const resetToBuiltin = useAppStore((state) => state.resetToBuiltin);
  const savedPalettes = useAppStore((state) => state.savedPalettes);
  const saveCurrentPaletteLocally = useAppStore((state) => state.saveCurrentPaletteLocally);
  const deleteCustomPalette = useAppStore((state) => state.deleteCustomPalette);
  const addAdjustedSwatch = useAppStore((state) => state.addAdjustedSwatch);
  const invertPalette = useAppStore((state) => state.invertPalette);
  const flipPalette = useAppStore((state) => state.flipPalette);
  const imageFileName = useAppStore((state) => state.imageFileName);
  const sourceImageData = useAppStore((state) => state.sourceImageData);
  const hasImage = useAppStore((state) => state.hasImage);
  const appMode = useAppStore((state) => state.appMode);
  const animationTracks = useAppStore((state) => state.animationTracks);
  const loadVideoSource = useAppStore((state) => state.loadVideoSource);

  const effects = useAppStore((state) => state.effects);
  const toggleEffectEnabled = useAppStore((state) => state.toggleEffectEnabled);
  const reorderEffects = useAppStore((state) => state.reorderEffects);
  const updateEffectParam = useAppStore((state) => state.updateEffectParam);
  const setEffectOpacity = useAppStore((state) => state.setEffectOpacity);
  const setEffectBlendMode = useAppStore((state) => state.setEffectBlendMode);
  const loadImageFromData = useAppStore((state) => state.loadImageFromData);
  const fitToViewport = useAppStore((state) => state.fitToViewport);

  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [effectSearchQuery, setEffectSearchQuery] = useState<string>('');
  const toggleCategory = useCallback((catId: string) => {
    setCollapsedCategories((prev) => ({ ...prev, [catId]: !prev[catId] }));
  }, []);

  // Local state for Swatch editing popover
  // Local state for Effects section (Phase 5)
  const [isExtractingPalette, setIsExtractingPalette] = useState<boolean>(false);
  const [expandedEffectId, setExpandedEffectId] = useState<string | null>('glow');
  // Escape key collapses expanded effect card
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && expandedEffectId !== null) {
        setExpandedEffectId(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expandedEffectId]);

  const [activeSwatchIndex, setActiveSwatchIndex] = useState<number | null>(() => {
    if (typeof window !== 'undefined') {
      const sw = new URLSearchParams(window.location.search).get('swatch');
      if (sw !== null) return parseInt(sw, 10);
    }
    return null;
  });
  const [isClosingPopover, setIsClosingPopover] = useState<boolean>(false);
  const [isOpeningPopover, setIsOpeningPopover] = useState<boolean>(false);
  const popoverCloseTimerRef = useRef<number | null>(null);
  const popoverOpenTimerRef = useRef<number | null>(null);
  const colorPickerTimerRef = useRef<number | null>(null);
  const [isSavePaletteModalOpen, setIsSavePaletteModalOpen] = useState<boolean>(false);
  const [newPaletteName, setNewPaletteName] = useState<string>('My Custom Palette');
  const popoverRef = useRef<HTMLDivElement>(null);
  const paletteFileInputRef = useRef<HTMLInputElement>(null);
  const swatchesPillRef = useRef<HTMLDivElement>(null);
  const [popoverLeftOffset, setPopoverLeftOffset] = useState<number>(0);
  const [arrowLeftOffset, setArrowLeftOffset] = useState<number>(110);

  const miscWrapperRef = useRef<HTMLDivElement>(null);
  const miscCloseTimerRef = useRef<number | null>(null);
  const [activeMiscOption, setActiveMiscOption] = useState<'Inverse Palette' | 'Flip Palette'>('Inverse Palette');
  // Palette transforms are owned by the store so the checkboxes, the image and
  // a reloaded page all agree on the same state.
  const isPaletteInverted = useAppStore((state) => state.paletteInverted);
  const isPaletteFlipped = useAppStore((state) => state.paletteFlipped);
  const [isMiscClosing, setIsMiscClosing] = useState<boolean>(false);

  // Sync activeSwatchIndex within bounds if workingPalette length changes
  useEffect(() => {
    if (activeSwatchIndex !== null) {
      const pal = useAppStore.getState().workingPalette;
      if (activeSwatchIndex >= pal.length) {
        setActiveSwatchIndex(pal.length > 0 ? pal.length - 1 : null);
      }
    }
  }, [activeSwatchIndex, workingPalette.length]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (colorPickerTimerRef.current !== null) {
        window.clearTimeout(colorPickerTimerRef.current);
      }
      if (popoverCloseTimerRef.current !== null) {
        window.clearTimeout(popoverCloseTimerRef.current);
      }
      if (popoverOpenTimerRef.current !== null) {
        window.clearTimeout(popoverOpenTimerRef.current);
      }
    };
  }, []);

  const commitDebouncedSwatchColor = useCallback((idx: number, rgba: number[]) => {
    if (colorPickerTimerRef.current !== null) {
      window.clearTimeout(colorPickerTimerRef.current);
    }
    colorPickerTimerRef.current = window.setTimeout(() => {
      updateSwatchColor(idx, rgba);
      colorPickerTimerRef.current = null;
    }, 16);
  }, [updateSwatchColor]);

  const allPaletteDropdownItems = useMemo(() => {
    const list: { id: string; label: string; hint?: string; onDelete?: (e: React.MouseEvent) => void }[] = [];
    if (activePaletteId === 'custom') {
      list.push({ id: 'custom', label: 'Custom Palette', hint: `${workingPalette.length} Colours` });
    }
    savedPalettes.forEach((p) => {
      list.push({
        id: p.id,
        label: p.name,
        hint: `${p.colors.length} Colours`,
        onDelete: (e) => {
          e.stopPropagation();
          deleteCustomPalette(p.id);
        }
      });
    });
    ALL_APP_PALETTES.forEach((p: any) => {
      list.push({ id: p.id, label: p.name, hint: `${p.colors.length} Colours` });
    });
    return list;
  }, [activePaletteId, savedPalettes, workingPalette.length, deleteCustomPalette]);

  // Task 11: Consolidate inverse_glow & inverse_vignette into a toggle inside glow & vignette
  const visibleEffectsList = useMemo(
    () => effects.filter((e) => e.id !== 'inverse_glow' && e.id !== 'inverse_vignette'),
    [effects]
  );

  const EFFECT_CATEGORY_DEFS: { id: EffectCategory; label: string }[] = useMemo(
    () => [
      { id: 'crt', label: 'CRT & Display' },
      { id: 'film', label: 'Film & Photo' },
      { id: 'texture', label: 'Texture & Pixel' },
      { id: 'print', label: 'Print & Ink' },
      { id: 'glitch', label: 'Glitch & Signal' },
      { id: 'color', label: 'Color & Tone' }
    ],
    []
  );

  const categorizedEffects = useMemo(() => {
    const groups: Record<string, typeof visibleEffectsList> = {
      crt: [],
      film: [],
      texture: [],
      print: [],
      glitch: [],
      color: [],
      other: []
    };
    visibleEffectsList.forEach((eff) => {
      const desc = getEffectDescriptor(eff.type || eff.id);
      const cat = desc?.category || 'other';
      if (groups[cat]) {
        groups[cat].push(eff);
      } else {
        groups.other.push(eff);
      }
    });
    return groups;
  }, [visibleEffectsList]);

  // Effects filter: matches effect names, ids, descriptions AND category labels,
  // so "crt" surfaces the CRT & Display category even when no effect name contains "crt".
  const effectQuery = effectSearchQuery.trim().toLowerCase();
  const filteredEffectsByCategory = useMemo(() => {
    const out: Record<string, typeof visibleEffectsList> = {};
    let total = 0;
    for (const catDef of EFFECT_CATEGORY_DEFS) {
      const raw = categorizedEffects[catDef.id] || [];
      if (!effectQuery) {
        out[catDef.id] = raw;
        total += raw.length;
        continue;
      }
      const catLabelHit =
        catDef.label.toLowerCase().includes(effectQuery) ||
        catDef.id.toLowerCase().includes(effectQuery);
      const matches = catLabelHit
        ? raw
        : raw.filter((e) => {
            const d = getEffectDescriptor(e.type || e.id);
            const nm = (d?.name || e.name || e.id).toLowerCase();
            return (
              nm.includes(effectQuery) ||
              e.id.toLowerCase().includes(effectQuery) ||
              (d?.description || '').toLowerCase().includes(effectQuery)
            );
          });
      out[catDef.id] = matches;
      total += matches.length;
    }
    return { byCategory: out, total };
  }, [categorizedEffects, effectQuery]);

  const sidebarWidth = useAppStore((state) => state.sidebarWidth);
  const setSidebarWidth = useAppStore((state) => state.setSidebarWidth);
  const [isResizing, setIsResizing] = useState(false);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsResizing(true);
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {}

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== e.pointerId) return;
      const delta = startX - moveEvent.clientX;
      const newWidth = Math.max(320, Math.min(700, startWidth + delta));
      setSidebarWidth(newWidth);
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== e.pointerId) return;
      try {
        target.releasePointerCapture(e.pointerId);
      } catch {}
      setIsResizing(false);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  const toggleSection = (section: string) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [section]: !prev[section] };
      try {
        localStorage.setItem('ditherforge_collapsed_sections', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Window-level safety listener to guarantee isDraggingSlider is always cleared
  useEffect(() => {
    const handlePointerEnd = () => {
      setIsDraggingSlider(false);
    };
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    window.addEventListener('mouseup', handlePointerEnd);
    return () => {
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      window.removeEventListener('mouseup', handlePointerEnd);
    };
  }, [setIsDraggingSlider]);

  const handleSliderPointerDown = (_e: React.PointerEvent<HTMLInputElement>) => {
    setIsDraggingSlider(true);
  };

  const handleSliderPointerUp = (_e: React.PointerEvent<HTMLInputElement>) => {
    setIsDraggingSlider(false);
  };

  const sliderPointerProps = {
    onPointerDown: handleSliderPointerDown,
    onPointerUp: handleSliderPointerUp
  };

  // Category selection handler: automatically chooses the first algorithm in the category
  const handleSelectCategory = useCallback((catId: string) => {
    setActiveCategory(catId);
    const matchingAlgos = ALL_ALGORITHMS.filter((a: any) => catId === 'all' || a.category === catId);
    if (matchingAlgos.length > 0) {
      const firstAlgo = matchingAlgos[0];
      const targetId = firstAlgo.id;
      setAlgorithmId(targetId);
      if (typeof targetId === 'string' && targetId.startsWith('ascii-')) {
        setRenderMode('ascii');
        setAsciiSetting('algorithmId', targetId as AsciiAlgorithmId);
      } else {
        setRenderMode('dither');
      }
    }
  }, [setAlgorithmId, setRenderMode, setAsciiSetting]);

  // Category stepping
  const handlePrevCategory = () => {
    if (!CATEGORY_KEYS || CATEGORY_KEYS.length === 0) return;
    const idx = CATEGORY_KEYS.indexOf(activeCategory);
    const safeIdx = idx >= 0 ? idx : 0;
    const prev = (safeIdx - 1 + CATEGORY_KEYS.length) % CATEGORY_KEYS.length;
    handleSelectCategory(CATEGORY_KEYS[prev]);
  };

  const handleNextCategory = () => {
    if (!CATEGORY_KEYS || CATEGORY_KEYS.length === 0) return;
    const idx = CATEGORY_KEYS.indexOf(activeCategory);
    const safeIdx = idx >= 0 ? idx : -1;
    const next = (safeIdx + 1) % CATEGORY_KEYS.length;
    handleSelectCategory(CATEGORY_KEYS[next]);
  };

  const getInitialExportFormat = (): string => {
    try {
      const fmt = getStoredSettings().defaultExportFormat;
      if (fmt === 'webp') return 'WEBP';
      if (fmt === 'jpg') return 'JPEG';
      if (fmt === 'png') return 'PNG';
      return (fmt || 'PNG').toUpperCase();
    } catch {
      return 'PNG';
    }
  };

  const [exportFormat, setExportFormat] = useState<string>(getInitialExportFormat);
  const [videoExportFormat, setVideoExportFormat] = useState<'GIF' | 'MP4' | 'MOV' | 'WEBM'>('GIF');
  const [isExportingAnim, setIsExportingAnim] = useState<boolean>(false);

  // Sync literal px backdrop-filter / mask values onto mounted scroll-edge bands (WebKitGTK Bug #289800)
  useEffect(() => {
    applyPerformanceSettings(getStoredSettings());
  }, []);
  const [exportAnimPct, setExportAnimPct] = useState<number>(0);
  const [exportAnimPhase, setExportAnimPhase] = useState<ExportProgressPhase>('dithering');
  const [exportAnimFrames, setExportAnimFrames] = useState<{ current: number; total: number }>({ current: 0, total: 0 });
  const exportAnimAbortRef = useRef<AbortController | null>(null);
  const [uiSkin, setUiSkin] = useState<string>(() => {
    try {
      return getStoredSettings().uiSkin || 'default';
    } catch {
      return 'default';
    }
  });
  const [logoMode, setLogoMode] = useState<LogoMode>(() => {
    try {
      return getStoredSettings().logoMode || '2d';
    } catch {
      return '2d';
    }
  });
  const addToast = useAppStore((state) => state.addToast);

  useEffect(() => {
    const handleSettingsChanged = (e: Event) => {
      const customEvt = e as CustomEvent<DitherForgeSettings>;
      const fmt = customEvt.detail?.defaultExportFormat;
      if (fmt) {
        if (fmt === 'webp') setExportFormat('WEBP');
        else if (fmt === 'jpg') setExportFormat('JPEG');
        else if (fmt === 'png') setExportFormat('PNG');
        else setExportFormat(fmt.toUpperCase());
      }
      if (customEvt.detail?.uiSkin) {
        setUiSkin(customEvt.detail.uiSkin);
      } else {
        setUiSkin(getStoredSettings().uiSkin || 'default');
      }
      if (customEvt.detail?.logoMode) {
        setLogoMode(customEvt.detail.logoMode);
      } else {
        setLogoMode(getStoredSettings().logoMode || '2d');
      }
    };
    window.addEventListener('ditherforge_settings_changed', handleSettingsChanged);
    return () => window.removeEventListener('ditherforge_settings_changed', handleSettingsChanged);
  }, []);

  // Set of properties currently locked because they are controlled by the Animation Timeline
  const lockedAnimProps = useMemo(() => {
    const set = new Set<string>();
    if (appMode !== 'animation') return set;
    for (const tr of animationTracks) {
      if (tr.category && tr.property) set.add(`${tr.category}:${tr.property}`);
    }
    return set;
  }, [appMode, animationTracks]);
  const isPropLocked = useCallback((cat: string, prop: string) => lockedAnimProps.has(`${cat}:${prop}`), [lockedAnimProps]);

  const categoryDropdownItems = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const algo of ALL_ALGORITHMS) {
      counts[algo.category] = (counts[algo.category] || 0) + 1;
    }
    const labelMap: Record<string, string> = {
      all: `All (${ALL_ALGORITHMS.length})`,
      basic: `Basic (${counts['basic'] || 0})`,
      error_diffusion: `Error Diffusion (${counts['error_diffusion'] || 0})`,
      ordered: `Ordered (${counts['ordered'] || 0})`,
      patterned: `Patterned (${counts['patterned'] || 0})`,
      polygon: `Polygon (${counts['polygon'] || 0})`,
      glitch_effects: `Glitch Effects (${counts['glitch_effects'] || 0})`,
      medieval_woodcut: `Medieval Woodcut (${counts['medieval_woodcut'] || 0})`,
      shape_shifter: `Shape Shifter (${counts['shape_shifter'] || 0})`,
      special_effects: `Special Effects (${counts['special_effects'] || 0})`,
      ascii: `ASCII (${counts['ascii'] || 0})`
    };
    return CATEGORY_KEYS.map((cat) => ({
      id: cat,
      label: labelMap[cat] || cat
    }));
  }, []);

  const [searchQuery, setSearchQuery] = useState(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('search') || '';
    }
    return '';
  });

  // Filtered algorithms
  const filteredAlgos = ALL_ALGORITHMS.filter((a: any) => {
    return activeCategory === 'all' || a.category === activeCategory;
  });

  const searchFilteredAlgos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return filteredAlgos;
    return filteredAlgos.filter((a: any) =>
      (a.name && a.name.toLowerCase().includes(q)) ||
      (a.description && a.description.toLowerCase().includes(q)) ||
      (a.id && a.id.toLowerCase().includes(q))
    );
  }, [filteredAlgos, searchQuery]);

  const currentAlgo = ALL_ALGORITHMS.find((a: any) => a.id === algorithmId) || ALL_ALGORITHMS[0];
  const currentIndex = filteredAlgos.findIndex((a: any) => a.id === algorithmId);

  const handlePrevAlgo = useCallback(() => {
    if (filteredAlgos.length === 0) return;
    const safeIdx = currentIndex >= 0 ? currentIndex : 0;
    const prevIdx = (safeIdx - 1 + filteredAlgos.length) % filteredAlgos.length;
    const targetId = filteredAlgos[prevIdx].id;
    setAlgorithmId(targetId);
    if (targetId.startsWith('ascii-')) {
      setRenderMode('ascii');
      setAsciiSetting('algorithmId', targetId as AsciiAlgorithmId);
    } else {
      setRenderMode('dither');
    }
  }, [filteredAlgos, currentIndex, setAlgorithmId, setRenderMode, setAsciiSetting]);

  // Custom listbox state for Algorithm picker (Bug 1 quality fix)
  const activeDropdownId = useAppStore((state) => state.activeDropdownId);
  const setActiveDropdownId = useAppStore((state) => state.setActiveDropdownId);
  const isAlgoListboxOpen = activeDropdownId === 'algo-listbox';

  const [isAlgoListboxClosing, setIsAlgoListboxClosing] = useState(false);
  const algoCloseTimerRef = useRef<number | null>(null);
  const algoHoverTimerRef = useRef<number | null>(null);
  const preHoverAlgoRef = useRef<{ algorithmId: string; renderMode: 'dither' | 'ascii'; asciiAlgorithmId: AsciiAlgorithmId } | null>(null);
  const didAlgoHoverRef = useRef(false);
  const algoHoverCommittedRef = useRef(false);

  const clearAlgoHoverTimer = useCallback(() => {
    if (algoHoverTimerRef.current !== null) {
      clearTimeout(algoHoverTimerRef.current);
      algoHoverTimerRef.current = null;
    }
  }, []);

  const preHoverCategoryRef = useRef<{ activeCategory: string; algorithmId: string; renderMode: 'dither' | 'ascii'; asciiAlgorithmId: AsciiAlgorithmId } | null>(null);
  const didCategoryHoverRef = useRef(false);
  const categoryHoverCommittedRef = useRef(false);

  const applyAlgorithmPreview = useCallback((id: string) => {
    setAlgorithmId(id);
    if (id.startsWith('ascii-')) {
      setRenderMode('ascii');
      setAsciiSetting('algorithmId', id as AsciiAlgorithmId);
    } else {
      setRenderMode('dither');
    }
  }, [setAlgorithmId, setRenderMode, setAsciiSetting]);

  const restoreAlgoHoverPreview = useCallback(() => {
    if (didAlgoHoverRef.current && !algoHoverCommittedRef.current && preHoverAlgoRef.current) {
      const prev = preHoverAlgoRef.current;
      didAlgoHoverRef.current = false;
      setAlgorithmId(prev.algorithmId);
      setRenderMode(prev.renderMode);
      setAsciiSetting('algorithmId', prev.asciiAlgorithmId);
      historyManager.setHoverPreviewing(false);
    }
  }, [setAlgorithmId, setRenderMode, setAsciiSetting]);

  const restoreCategoryHoverPreview = useCallback(() => {
    if (didCategoryHoverRef.current && !categoryHoverCommittedRef.current && preHoverCategoryRef.current) {
      const prev = preHoverCategoryRef.current;
      didCategoryHoverRef.current = false;
      setActiveCategory(prev.activeCategory);
      setAlgorithmId(prev.algorithmId);
      setRenderMode(prev.renderMode);
      setAsciiSetting('algorithmId', prev.asciiAlgorithmId);
      historyManager.setHoverPreviewing(false);
    }
  }, [setAlgorithmId, setRenderMode, setAsciiSetting]);

  const openAlgoListbox = () => {
    if (algoCloseTimerRef.current) {
      clearTimeout(algoCloseTimerRef.current);
      algoCloseTimerRef.current = null;
    }
    preHoverAlgoRef.current = {
      algorithmId,
      renderMode,
      asciiAlgorithmId: asciiSettings.algorithmId
    };
    didAlgoHoverRef.current = false;
    algoHoverCommittedRef.current = false;
    setIsAlgoListboxClosing(false);
    setActiveDropdownId('algo-listbox');
  };

  const closeAlgoListbox = (immediate = false) => {
    clearAlgoHoverTimer();
    if (algoCloseTimerRef.current) {
      clearTimeout(algoCloseTimerRef.current);
      algoCloseTimerRef.current = null;
    }
    restoreAlgoHoverPreview();
    preHoverAlgoRef.current = null;
    didAlgoHoverRef.current = false;
    algoHoverCommittedRef.current = false;
    if (activeDropdownId === 'algo-listbox') {
      setActiveDropdownId(null);
    }
    if (immediate || !areAnimationsEnabled() || (!isAlgoListboxOpen && !isAlgoListboxClosing)) {
      setIsAlgoListboxClosing(false);
      return;
    }
    setIsAlgoListboxClosing(true);
    algoCloseTimerRef.current = window.setTimeout(() => {
      setIsAlgoListboxClosing(false);
      algoCloseTimerRef.current = null;
    }, 110);
  };

  // If another dropdown opens anywhere in the app, cancel closing and unmount immediately (no overlap!)
  useEffect(() => {
    if (activeDropdownId !== null && activeDropdownId !== 'algo-listbox') {
      clearAlgoHoverTimer();
      if (algoCloseTimerRef.current) {
        clearTimeout(algoCloseTimerRef.current);
        algoCloseTimerRef.current = null;
      }
      restoreAlgoHoverPreview();
      preHoverAlgoRef.current = null;
      didAlgoHoverRef.current = false;
      algoHoverCommittedRef.current = false;
      setIsAlgoListboxClosing(false);
    }
  }, [activeDropdownId, clearAlgoHoverTimer, restoreAlgoHoverPreview]);

  useEffect(() => {
    return () => {
      clearAlgoHoverTimer();
      if (algoCloseTimerRef.current) clearTimeout(algoCloseTimerRef.current);
      if (
        (didAlgoHoverRef.current && !algoHoverCommittedRef.current) ||
        (didCategoryHoverRef.current && !categoryHoverCommittedRef.current)
      ) {
        didAlgoHoverRef.current = false;
        didCategoryHoverRef.current = false;
        historyManager.setHoverPreviewing(false);
      }
    };
  }, [clearAlgoHoverTimer]);

  const [focusedAlgoIndex, setFocusedAlgoIndex] = useState(0);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listboxPanelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Click outside listener for listbox
  useEffect(() => {
    if (!isAlgoListboxOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (listboxRef.current && !listboxRef.current.contains(e.target as Node)) {
        const isClickingOtherDropdown = (e.target as HTMLElement)?.closest?.(
          '.custom-dropdown-container, .algo-listbox-container, .menu-dropdowns'
        );
        closeAlgoListbox(Boolean(isClickingOtherDropdown));
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isAlgoListboxOpen, activeDropdownId]);

  // Autofocus search on open, clear on close
  useEffect(() => {
    if (isAlgoListboxOpen) {
      setTimeout(() => {
        searchInputRef.current?.focus({ preventScroll: true });
      }, 0);
    } else {
      setSearchQuery('');
    }
  }, [isAlgoListboxOpen]);

  // Stop native wheel propagation from scrolling the sidebar container underneath
  useEffect(() => {
    const el = listboxPanelRef.current;
    if (!el || !isAlgoListboxOpen) return;
    const handleNativeWheel = (e: WheelEvent) => {
      e.stopPropagation();
    };
    el.addEventListener('wheel', handleNativeWheel, { passive: true });
    return () => {
      el.removeEventListener('wheel', handleNativeWheel);
    };
  }, [isAlgoListboxOpen]);

  // Position the list so the picked algorithm is the first row you see.
  // Runs in a layout effect so the scroll lands before the browser paints:
  // no frame ever shows the top of the list first. Item height is fixed
  // (38px), so this is reliable even while the panel animates open.
  useLayoutEffect(() => {
    if (!isAlgoListboxOpen) return;
    const scroller = listboxPanelRef.current?.querySelector('.algo-listbox-items') as HTMLElement | null;
    if (!scroller) return;
    const items = Array.from(scroller.querySelectorAll('.algo-listbox-item')) as HTMLElement[];
    const selected = scroller.querySelector('[role="option"][aria-selected="true"]') as HTMLElement | null;
    if (!selected) return;
    const itemHeight = selected.offsetHeight || 38;
    const index = items.indexOf(selected);
    scroller.scrollTop = index > 0 ? index * itemHeight : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAlgoListboxOpen]);


  const scrollTargetIntoScroller = (scroller: HTMLElement | null, target: HTMLElement | null) => {
    if (!scroller || !target) return;
    const tTop = target.offsetTop;
    const tHeight = target.offsetHeight;
    const cScroll = scroller.scrollTop;
    const cHeight = scroller.clientHeight;
    if (tTop < cScroll) {
      scroller.scrollTop = tTop;
    } else if (tTop + tHeight > cScroll + cHeight) {
      scroller.scrollTop = tTop + tHeight - cHeight;
    }
  };

  // Keyboard navigation for listbox
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (searchFilteredAlgos.length > 0) {
        setFocusedAlgoIndex(0);
        const scroller = listboxPanelRef.current?.querySelector('.algo-listbox-items') as HTMLElement | null;
        const firstItem = scroller?.querySelector('.algo-listbox-item') as HTMLElement | null;
        firstItem?.focus({ preventScroll: true });
        scrollTargetIntoScroller(scroller, firstItem);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeAlgoListbox(true);
    } else if (e.key === 'Enter') {
      if (searchFilteredAlgos.length > 0) {
        e.preventDefault();
        setAlgorithmId(searchFilteredAlgos[0].id);
        closeAlgoListbox(true);
      }
    }
  };

  const handleListboxKeyDown = (e: React.KeyboardEvent) => {
    const scroller = listboxPanelRef.current?.querySelector('.algo-listbox-items') as HTMLElement | null;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isAlgoListboxOpen) {
        openAlgoListbox();
        const idx = searchFilteredAlgos.findIndex((a: any) => a.id === algorithmId);
        setFocusedAlgoIndex(idx >= 0 ? idx : 0);
      } else {
        setFocusedAlgoIndex((prev) => {
          const next = prev < searchFilteredAlgos.length - 1 ? prev + 1 : 0;
          const target = listboxPanelRef.current?.querySelectorAll('.algo-listbox-item')[next] as HTMLElement;
          scrollTargetIntoScroller(scroller, target);
          return next;
        });
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isAlgoListboxOpen) {
        openAlgoListbox();
        const idx = searchFilteredAlgos.findIndex((a: any) => a.id === algorithmId);
        setFocusedAlgoIndex(idx >= 0 ? idx : 0);
      } else if (focusedAlgoIndex === 0) {
        searchInputRef.current?.focus({ preventScroll: true });
      } else {
        setFocusedAlgoIndex((prev) => {
          const next = prev > 0 ? prev - 1 : 0;
          const target = listboxPanelRef.current?.querySelectorAll('.algo-listbox-item')[next] as HTMLElement;
          scrollTargetIntoScroller(scroller, target);
          return next;
        });
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (isAlgoListboxOpen) {
        e.preventDefault();
        if (focusedAlgoIndex >= 0 && focusedAlgoIndex < searchFilteredAlgos.length) {
          const chosenId = searchFilteredAlgos[focusedAlgoIndex].id;
      setAlgorithmId(chosenId);
      if (chosenId.startsWith('ascii-')) {
        setRenderMode('ascii');
        setAsciiSetting('algorithmId', chosenId as AsciiAlgorithmId);
      } else {
        setRenderMode('dither');
      }
          closeAlgoListbox(true);
        }
      } else if (e.key === 'Enter') {
        openAlgoListbox();
      }
    } else if (e.key === 'Escape') {
      if (isAlgoListboxOpen) {
        e.preventDefault();
        closeAlgoListbox(true);
      }
    }
  };

  const handleNextAlgo = useCallback(() => {
    if (filteredAlgos.length === 0) return;
    const safeIdx = currentIndex >= 0 ? currentIndex : -1;
    const nextIdx = (safeIdx + 1) % filteredAlgos.length;
    const targetId = filteredAlgos[nextIdx].id;
    setAlgorithmId(targetId);
    if (targetId.startsWith('ascii-')) {
      setRenderMode('ascii');
      setAsciiSetting('algorithmId', targetId as AsciiAlgorithmId);
    } else {
      setRenderMode('dither');
    }
  }, [filteredAlgos, currentIndex, setAlgorithmId, setRenderMode, setAsciiSetting]);



  // Up/Down keyboard stepping
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isAlgoListboxOpen) return;
      const target = e.target as HTMLElement;
      if (!target) return;
      const tag = target.tagName;
      if (
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
        tag === 'BUTTON' || tag === 'A' ||
        target.isContentEditable ||
        target.closest('button, a, input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        handlePrevAlgo();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleNextAlgo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAlgoListboxOpen, handlePrevAlgo, handleNextAlgo]);

  // Compute arrow and popover horizontal alignment based on clicked swatch segment
  const calculatePopoverPosition = useCallback((index: number) => {
    const pill = swatchesPillRef.current;
    if (!pill || !pill.children[index]) return;
    const pillRect = pill.getBoundingClientRect();
    const segRect = (pill.children[index] as HTMLElement).getBoundingClientRect();
    const segCenter = segRect.left + segRect.width / 2 - pillRect.left;
    const popoverWidth = 220;
    const left = Math.max(0, Math.min(pillRect.width - popoverWidth, segCenter - popoverWidth / 2));
    const arrowLeft = Math.max(16, Math.min(popoverWidth - 16, segCenter - left));
    setPopoverLeftOffset(left);
    setArrowLeftOffset(arrowLeft);
  }, []);

  const closeColorPicker = useCallback((immediate = false) => {
    if (popoverCloseTimerRef.current) {
      clearTimeout(popoverCloseTimerRef.current);
      popoverCloseTimerRef.current = null;
    }
    if (popoverOpenTimerRef.current) {
      clearTimeout(popoverOpenTimerRef.current);
      popoverOpenTimerRef.current = null;
      setIsOpeningPopover(false);
    }
    if (immediate || !areAnimationsEnabled()) {
      setIsClosingPopover(false);
      setIsOpeningPopover(false);
      setActiveSwatchIndex(null);
      return;
    }
    setIsClosingPopover(true);
    popoverCloseTimerRef.current = window.setTimeout(() => {
      setIsClosingPopover(false);
      setIsOpeningPopover(false);
      setActiveSwatchIndex(null);
      popoverCloseTimerRef.current = null;
    }, 120);
  }, []);

  const openColorPicker = useCallback((index: number) => {
    if (popoverCloseTimerRef.current) {
      clearTimeout(popoverCloseTimerRef.current);
      popoverCloseTimerRef.current = null;
      setIsClosingPopover(false);
    }
    const wasClosed = activeSwatchIndex === null || isClosingPopover;
    calculatePopoverPosition(index);
    setActiveSwatchIndex(index);
    if (wasClosed) {
      if (areAnimationsEnabled()) {
        setIsOpeningPopover(true);
        if (popoverOpenTimerRef.current) clearTimeout(popoverOpenTimerRef.current);
        popoverOpenTimerRef.current = window.setTimeout(() => {
          setIsOpeningPopover(false);
          popoverOpenTimerRef.current = null;
        }, 140);
      } else {
        setIsOpeningPopover(false);
      }
    }
  }, [activeSwatchIndex, isClosingPopover, calculatePopoverPosition]);

  const handlePrevPalette = useCallback(() => {
    if (allPaletteDropdownItems.length === 0) return;
    const idx = allPaletteDropdownItems.findIndex((p) => p.id === activePaletteId);
    const prev = idx <= 0 ? allPaletteDropdownItems.length - 1 : idx - 1;
    closeColorPicker(true);
    setActivePaletteId(allPaletteDropdownItems[prev].id);
  }, [allPaletteDropdownItems, activePaletteId, setActivePaletteId, closeColorPicker]);

  const handleNextPalette = useCallback(() => {
    if (allPaletteDropdownItems.length === 0) return;
    const idx = allPaletteDropdownItems.findIndex((p) => p.id === activePaletteId);
    const next = (idx + 1) % allPaletteDropdownItems.length;
    closeColorPicker(true);
    setActivePaletteId(allPaletteDropdownItems[next].id);
  }, [allPaletteDropdownItems, activePaletteId, setActivePaletteId, closeColorPicker]);

  // Misc Palette Options Dropdown state
  const isMiscOpen = activeDropdownId === 'palette-misc-dropdown';

  const openMiscDropdown = useCallback(() => {
    if (miscCloseTimerRef.current) {
      clearTimeout(miscCloseTimerRef.current);
      miscCloseTimerRef.current = null;
    }
    setIsMiscClosing(false);
    setActiveDropdownId('palette-misc-dropdown');
  }, [setActiveDropdownId]);

  const closeMiscDropdown = useCallback((immediate = false) => {
    if (miscCloseTimerRef.current) {
      clearTimeout(miscCloseTimerRef.current);
      miscCloseTimerRef.current = null;
    }
    if (activeDropdownId === 'palette-misc-dropdown') {
      setActiveDropdownId(null);
    }
    if (immediate || !areAnimationsEnabled() || (!isMiscOpen && !isMiscClosing)) {
      setIsMiscClosing(false);
      return;
    }
    setIsMiscClosing(true);
    miscCloseTimerRef.current = window.setTimeout(() => {
      setIsMiscClosing(false);
      miscCloseTimerRef.current = null;
    }, 110);
  }, [activeDropdownId, isMiscOpen, isMiscClosing, setActiveDropdownId]);

  useEffect(() => {
    if (activeDropdownId !== null && activeDropdownId !== 'palette-misc-dropdown') {
      if (miscCloseTimerRef.current) {
        clearTimeout(miscCloseTimerRef.current);
        miscCloseTimerRef.current = null;
      }
      setIsMiscClosing(false);
    }
  }, [activeDropdownId]);

  useEffect(() => {
    return () => {
      if (miscCloseTimerRef.current) clearTimeout(miscCloseTimerRef.current);
    };
  }, []);

  // Click outside and Escape listener for Misc dropdown
  useEffect(() => {
    if (!isMiscOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (miscWrapperRef.current && !miscWrapperRef.current.contains(e.target as Node)) {
        const isClickingOtherDropdown = (e.target as HTMLElement)?.closest?.(
          '.custom-dropdown-container, .algo-listbox-container, .menu-dropdowns, .replica-picker-box'
        );
        closeMiscDropdown(Boolean(isClickingOtherDropdown));
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMiscDropdown(true);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMiscOpen, closeMiscDropdown]);

  useLayoutEffect(() => {
    if (activeSwatchIndex === null) return;
    calculatePopoverPosition(activeSwatchIndex);
  }, [activeSwatchIndex, workingPalette.length, sidebarWidth, calculatePopoverPosition]);

  useEffect(() => {
    if (activeSwatchIndex === null) return;
    const handleResize = () => {
      calculatePopoverPosition(activeSwatchIndex);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [activeSwatchIndex, calculatePopoverPosition]);

  const handleSwatchClick = useCallback((i: number) => {
    if (activeSwatchIndex === i && !isClosingPopover) {
      closeColorPicker();
      return;
    }
    openColorPicker(i);
  }, [activeSwatchIndex, isClosingPopover, closeColorPicker, openColorPicker]);

  // Close active swatch popover when clicking outside or on Escape; navigate swatches with Left/Right arrows
  useEffect(() => {
    if (activeSwatchIndex === null && !isClosingPopover) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current && popoverRef.current.contains(target)) return;
      if (swatchesPillRef.current && swatchesPillRef.current.contains(target)) return;
      if (target.closest('.replica-swatch-segment') || target.closest('.palette-swatch-item') || target.closest('.replica-swatch-add-btn')) return;
      closeColorPicker();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeColorPicker(true);
      } else if (e.key === 'ArrowLeft') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        setActiveSwatchIndex((prev) => {
          if (prev !== null && prev > 0) {
            const nextIdx = prev - 1;
            calculatePopoverPosition(nextIdx);
            return nextIdx;
          }
          return prev;
        });
      } else if (e.key === 'ArrowRight') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        setActiveSwatchIndex((prev) => {
          if (prev !== null && prev < workingPalette.length - 1) {
            const nextIdx = prev + 1;
            calculatePopoverPosition(nextIdx);
            return nextIdx;
          }
          return prev;
        });
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [activeSwatchIndex, isClosingPopover, workingPalette.length, closeColorPicker, calculatePopoverPosition]);

  useEffect(() => {
    if (activeDropdownId !== null) {
      closeColorPicker(true);
    }
  }, [activeDropdownId, closeColorPicker]);

  const handleAddLighterSwatch = () => {
    if (activeSwatchIndex === null || workingPalette.length >= 32) return;
    if (colorPickerTimerRef.current !== null) {
      window.clearTimeout(colorPickerTimerRef.current);
      colorPickerTimerRef.current = null;
    }
    addAdjustedSwatch(activeSwatchIndex, 0.35);
    const updated = useAppStore.getState().workingPalette;
    const newIdx = updated.length - 1;
    openColorPicker(newIdx);
  };

  const handleAddDarkerSwatch = () => {
    if (activeSwatchIndex === null || workingPalette.length >= 32) return;
    if (colorPickerTimerRef.current !== null) {
      window.clearTimeout(colorPickerTimerRef.current);
      colorPickerTimerRef.current = null;
    }
    addAdjustedSwatch(activeSwatchIndex, -0.35);
    const updated = useAppStore.getState().workingPalette;
    const newIdx = updated.length - 1;
    openColorPicker(newIdx);
  };

  const handleDeleteCurrentSwatch = () => {
    if (activeSwatchIndex === null || workingPalette.length <= 2) return;
    removeSwatch(activeSwatchIndex);
    closeColorPicker(true);
  };

  const handleExportPalette = () => {
    const palName = findAppPaletteById(activePaletteId, savedPalettes)?.name || 'Custom Palette';
    const jsonStr = JSON.stringify({ name: palName, colors: workingPalette }, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseName = (imageFileName || 'palette').replace(/\.[^/.]+$/, '');
    a.download = `${baseName}_${Date.now()}.json`;
    a.href = url;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };

  const handleImportPalette = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);
        if (
          parsed &&
          Array.isArray(parsed.colors) &&
          parsed.colors.length >= 2 &&
          parsed.colors.every(
            (c: any) =>
              Array.isArray(c) &&
              c.length === 4 &&
              c.every((num: any) => typeof num === 'number' && num >= 0 && num <= 255)
          )
        ) {
          useAppStore.setState({
            activePaletteId: 'custom',
            activePalette: 'custom',
            workingPalette: parsed.colors.map((c: number[]) => [...c]),
            paletteDepth: Math.min(32, parsed.colors.length)
          });
        } else {
          console.warn('Invalid palette file format');
        }
      } catch (err) {
        console.warn('Failed to parse palette file', err);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExtractMedianCut = () => {
    if (!sourceImageData) return;
    closeColorPicker(true);
    setIsExtractingPalette(true);
    const start = performance.now();
    requestAnimationFrame(() => {
      const extracted = extractPaletteMedianCut(sourceImageData, 8);
      useAppStore.setState({
        activePaletteId: 'custom',
        activePalette: 'custom',
        workingPalette: extracted.map((c: number[]) => [...c]),
        paletteDepth: extracted.length
      });
      const elapsed = performance.now() - start;
      const remaining = Math.max(0, 600 - elapsed);
      setTimeout(() => setIsExtractingPalette(false), remaining);
    });
  };

  const handleExtractKMeans = () => {
    if (!sourceImageData) return;
    closeColorPicker(true);
    setIsExtractingPalette(true);
    const start = performance.now();
    requestAnimationFrame(() => {
      const extracted = extractPaletteKMeans(sourceImageData, 8, 8);
      useAppStore.setState({
        activePaletteId: 'custom',
        activePalette: 'custom',
        workingPalette: extracted.map((c: number[]) => [...c]),
        paletteDepth: extracted.length
      });
      const elapsed = performance.now() - start;
      const remaining = Math.max(0, 600 - elapsed);
      setTimeout(() => setIsExtractingPalette(false), remaining);
    });
  };

  const getVisibleParams = (id: string) => {
    const norm = (id || '').replace(/_/g, '-');
    const algo = ALL_ALGORITHMS.find((a: any) => a.id === id || a.id === norm);
    if (!algo) {
      return { threshold: true, scale: true, diffusionStrength: true, serpentine: true, noiseAmount: false };
    }

    if (norm === 'none' || norm.startsWith('ascii-')) {
      return { threshold: false, scale: false, diffusionStrength: false, serpentine: false, noiseAmount: false, colorDepth: false };
    }

    // Hide global Pattern Scale if the algorithm already provides its own dedicated size/spacing/frequency slider
    const DEDICATED_SCALE_CONTROLS = [
      'dotSize',
      'blockSize',
      'checkersSize',
      'lineSpacing',
      'period',
      'dotScale',
      'cellSize',
      'divisor',
      'lineDensity',
      'waveFrequency',
      'modulationFrequency',
      'frequency',
      'waveDensity'
    ];
    const hasDedicatedScaleControl = Boolean(
      algo.controls?.some((c: any) => DEDICATED_SCALE_CONTROLS.includes(c.id))
    );
    const supportsScale =
      algo.features?.supportsDpiScale !== false &&
      norm !== 'color-separation' &&
      !hasDedicatedScaleControl;

    const isErrorDiff = algo.category === 'error_diffusion';
    const isGlitch = algo.category === 'glitch_effects';
    const nonDiffGlitch = ['artifact-modulation-glitch', 'glitch', 'ordered-modulation'].includes(norm);
    const orbDiffusion = ['orb-diffuse', 'orb-diffuse-x', 'orb-diffuse-y'].includes(norm);
    const fixedScanErrorDiff = [
      'cracked-diffuse',
      'fractal-diffuse',
      'gaussian',
      'vortex-diffusion'
    ].includes(norm);

    const hasErrorStrength =
      isErrorDiff ||
      (isGlitch && !nonDiffGlitch) ||
      orbDiffusion ||
      Boolean(algo.controls?.some((c: any) => ['errorStrength', 'errorReduction', 'strength'].includes(c.id)));

    const hasSerpentine =
      (isErrorDiff && !fixedScanErrorDiff) ||
      Boolean(algo.controls?.some((c: any) => c.id === 'serpentine'));

    const hasNoise =
      Boolean(algo.controls?.some((c: any) => c.id === 'noise' || c.id === 'randomVal')) ||
      norm === 'noise';

    const hasColorDepth = Boolean(
      norm === 'bit_crush' ||
      (algo.features?.supportsColorDepth && algo.controls?.some((c: any) => c.id === 'depth' || c.id === 'colorDepth'))
    );

    return {
      threshold: algo.features?.supportsLuminanceThreshold !== false && norm !== 'color-separation',
      scale: supportsScale,
      diffusionStrength: hasErrorStrength,
      serpentine: hasSerpentine,
      noiseAmount: true,
      colorDepth: hasColorDepth
    };
  };

  const visibleParams = getVisibleParams(currentAlgo.id);
  const hasAnyVisibleStyles =
    !isAsciiAlgorithmId(algorithmId) &&
    (visibleParams.threshold ||
      visibleParams.scale ||
      visibleParams.diffusionStrength ||
      visibleParams.serpentine ||
      visibleParams.noiseAmount ||
      visibleParams.colorDepth ||
      Boolean(currentAlgo.controls && currentAlgo.controls.length > 0));

  // Per-algorithm parameters
  const currentParams = algoParams[algorithmId] ?? {
    threshold: 0.5,
    scale: 1.0,
    diffusionStrength: 1.0,
    serpentine: false,
    noiseAmount: 0.3
  };

  // Open file handler for top action block
  const handleOpenImage = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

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
      vid.onloadeddata = () => { vid.currentTime = 0; };
      vid.onseeked = () => {
        const canvas = document.createElement('canvas');
        canvas.width = vid.videoWidth || 640;
        canvas.height = vid.videoHeight || 360;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          loadVideoSource(url, imgData, vid.duration || 10, file.name);
          const canvasArea = document.querySelector('.canvas-area');
          if (canvasArea) {
            fitToViewport(canvasArea.clientWidth, canvasArea.clientHeight);
          }
        }
        vid.onseeked = null;
        vid.onerror = null;
        vid.src = '';
      };
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          loadImageFromData(imgData, file.name);
          const canvasArea = document.querySelector('.canvas-area');
          if (canvasArea) {
            fitToViewport(canvasArea.clientWidth, canvasArea.clientHeight);
          }
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };
  return (
    <aside 
      className={`right-sidebar ${isResizing ? 'is-resizing' : ''}`} 
      data-df-region="sidebar"
      style={{ width: `${sidebarWidth}px` }}
    >
      <div 
        className={`sidebar-resize-handle ${isResizing ? 'resizing' : ''}`}
        onPointerDown={handleResizePointerDown}
        aria-label="Drag left/right to resize panel"
      />
      <SidebarSectionScrollbar
        scrollWrapperRef={scrollWrapperRef}
        scrollContentRef={scrollContentRef}
        lenisRef={lenisRef}
      />
      <div className="sidebar-scroll-stage">
      <div ref={scrollWrapperRef} className="sidebar-scrollable-content">
        <div ref={scrollContentRef}>
        {/* TOP ACTION BLOCK */}
        <div className="top-action-block" data-df-section="top-actions">
          {logoMode !== 'none' && (
            <div className="sidebar-brand" data-df-section="brand">
              {uiSkin === 'terminal' && logoMode === '3d' ? (
                <AnvilLogo3D size={256} interactive={true} trackGlobalPointer={false} sharpness="pixelated" />
              ) : (
                <Logo variant="mark" size={280} />
              )}
            </div>
          )}
          <input
            type="file"
            ref={fileInputRef}
            accept="image/*,video/mp4,video/webm,video/quicktime,video/*"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <div className="unified-action-pill" data-df-control="primary-action-pill">
            <button
              type="button"
              className="unified-pill-btn"
              onClick={handleOpenImage}
            >
              Open Image
            </button>
            <div className="unified-pill-divider" />
            <Tooltip
              text={uiSkin === 'terminal' ? '' : (isExportingAnim ? 'Exporting animation...' : 'Click to export immediately')}
              side="bottom"
              style={{ flex: 1, height: '100%' }}
            >
            <button
              type="button"
              id="export-action-btn"
              className="unified-pill-btn"
              style={{ width: '100%' }}
              disabled={isExportingAnim}
              onClick={() => {
                if (uiSkin === 'terminal') {
                  window.dispatchEvent(new CustomEvent('ditherforge_open_export'));
                  return;
                }
                if (appMode === 'animation') {
                  if (!useAppStore.getState().sourceImageData) return;
                  if (exportAnimAbortRef.current) {
                    exportAnimAbortRef.current.abort();
                  }
                  const ctrl = new AbortController();
                  exportAnimAbortRef.current = ctrl;
                  const ext = videoExportFormat.toLowerCase();
                  const fmtUpper = ext.toUpperCase();
                  setIsExportingAnim(true);
                  setExportAnimPct(0);
                  setExportAnimFrames({ current: 0, total: 0 });
                  const initialPhase: ExportProgressPhase = ext === 'gif' ? 'dithering' : 'decoding';
                  setExportAnimPhase(initialPhase);
                  useAppStore.getState().setAppActivity({
                    kind: initialPhase,
                    label: fmtUpper,
                    percent: 0,
                    current: 0,
                    total: 0,
                  });

                  const onSidebarProgress = (
                    p: number,
                    idx: number,
                    tot: number,
                    phase?: ExportProgressPhase
                  ) => {
                    if (ctrl.signal.aborted) return;
                    const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
                    setExportAnimPct(pct);
                    const hasTot = typeof tot === 'number' && tot > 0;
                    const cur = hasTot ? Math.min(tot, Math.max(0, idx)) : 0;
                    if (hasTot) {
                      setExportAnimFrames({ current: cur, total: tot });
                    }
                    if (phase) setExportAnimPhase(phase);
                    useAppStore.getState().setAppActivity({
                      kind: phase || (ext === 'gif' ? 'dithering' : 'encoding'),
                      label: fmtUpper,
                      percent: pct,
                      current: hasTot ? cur : undefined,
                      total: hasTot ? tot : undefined,
                    });
                  };

                  const exportPromise =
                    ext === 'gif'
                      ? downloadAnimatedGif(useAppStore.getState(), onSidebarProgress, ctrl.signal)
                      : downloadAnimatedVideo(
                          useAppStore.getState(),
                          ext as 'mp4' | 'mov' | 'webm',
                          onSidebarProgress,
                          undefined,
                          ctrl.signal
                        );

                  exportPromise
                    .then(() => {
                      if (!ctrl.signal.aborted) {
                        addToast('Exported to Downloads folder', 'success');
                      }
                    })
                    .catch((err) => {
                      if (err?.name === 'AbortError' || ctrl.signal.aborted) {
                        addToast('Export cancelled', 'info');
                        return;
                      }
                      console.error('Animation export failed:', err);
                      addToast(ext === 'gif' ? 'GIF export failed' : 'Video export failed', 'error');
                    })
                    .finally(() => {
                      if (exportAnimAbortRef.current === ctrl) {
                        exportAnimAbortRef.current = null;
                      }
                      setIsExportingAnim(false);
                      setExportAnimPct(0);
                      setExportAnimFrames({ current: 0, total: 0 });
                      useAppStore.getState().setAppActivity({ kind: 'idle' });
                    });
                  return;
                }
                const isAsciiActive = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
                const baseName = (imageFileName || 'ditherforge_export').replace(/\.[^/.]+$/, '');
                if (isAsciiActive && exportFormat === 'TXT') {
                  renderFullResolutionAsciiGrid(useAppStore.getState())
                    .then((grid) => {
                      if (!grid) {
                        addToast('ASCII grid not available for export', 'error');
                        return;
                      }
                      downloadAsciiGridText(grid, {
                        filename: `${baseName}_ascii.txt`,
                        lineEnding: '\n'
                      });
                      addToast('Exported TXT to Downloads folder', 'success');
                    })
                    .catch((err) => {
                      console.error('TXT export failed:', err);
                      addToast('TXT export failed', 'error');
                    });
                  return;
                }
                const canvas = getExportCanvas();
                if (!canvas) return;
                const fmt = exportFormat.toLowerCase() === 'jpeg' ? 'jpg' : exportFormat.toLowerCase();
                exportRaster(canvas, fmt, 0.92, `${baseName}_dithered.${fmt}`);
                addToast('Exported to Downloads folder', 'success');
              }}
            >
              {isExportingAnim ? `Exporting ${exportAnimPct}%` : (appMode === 'animation' ? 'Export Video' : 'Export Image')}
            </button>
            </Tooltip>
            {uiSkin !== 'terminal' && (
              <Tooltip text={isExportingAnim ? 'Export in progress' : 'Click to switch export format'} side="bottom" style={{ height: '100%' }}>
              <button
                type="button"
                id="export-format-toggle"
                className="export-format-toggle"
                disabled={isExportingAnim}
                aria-label={`Export format: ${appMode === 'animation' ? videoExportFormat : exportFormat}. Click to change.`}
                onClick={() => {
                  if (isExportingAnim) return;
                  if (appMode === 'animation') {
                    const vOrder = ['GIF', 'MP4', 'MOV', 'WEBM'] as const;
                    const idx = vOrder.findIndex((f) => f === videoExportFormat);
                    setVideoExportFormat(vOrder[(idx + 1) % vOrder.length]);
                  } else {
                    const isAsciiActive = algorithmId.startsWith('ascii-') || renderMode === 'ascii';
                    const order = isAsciiActive
                      ? (['PNG', 'JPEG', 'WEBP', 'TXT'] as const)
                      : (['PNG', 'JPEG', 'WEBP'] as const);
                    const idx = order.findIndex((f) => f === exportFormat);
                    const nextFormat = order[(idx + 1) % order.length];
                    setExportFormat(nextFormat);
                    if (nextFormat !== 'TXT') {
                      try {
                        const current = getStoredSettings();
                        const mapped = nextFormat === 'JPEG' ? 'jpg' : (nextFormat.toLowerCase() as 'png' | 'webp');
                        saveStoredSettings({ ...current, defaultExportFormat: mapped });
                      } catch {}
                    }
                  }
                }}
              >
                {appMode === 'animation' ? videoExportFormat : exportFormat}
              </button>
              </Tooltip>
            )}
          </div>
          {isExportingAnim && (
            <div className="df-sidebar-export-progress" role="status" aria-live="polite">
              <div className="df-sidebar-export-progress-row">
                <div className="df-sidebar-export-meta">
                  <span className="df-sidebar-export-dot" aria-hidden="true" />
                  <span className="df-sidebar-export-phase">
                    {exportAnimPhase === 'decoding'
                      ? 'Decoding'
                      : exportAnimPhase === 'dithering'
                      ? 'Dithering'
                      : 'Encoding'}
                  </span>
                  <span className="df-sidebar-export-stats">
                    {exportAnimFrames.total > 0
                      ? `${exportAnimFrames.current}/${exportAnimFrames.total} · ${exportAnimPct}%`
                      : `${exportAnimPct}%`}
                  </span>
                </div>
                <button
                  type="button"
                  className="df-sidebar-export-cancel"
                  onClick={() => {
                    if (exportAnimAbortRef.current) {
                      exportAnimAbortRef.current.abort();
                      exportAnimAbortRef.current = null;
                    }
                    setIsExportingAnim(false);
                    setExportAnimPct(0);
                    setExportAnimFrames({ current: 0, total: 0 });
                  }}
                >
                  Cancel
                </button>
              </div>
              <div className="df-export-progress-track">
                <div
                  className="df-export-progress-fill"
                  style={{ width: `${exportAnimPct}%` }}
                />
              </div>
            </div>
          )}
          {exportFormat === 'JPEG' && uiSkin !== 'terminal' && (
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '4px', textAlign: 'center' }}>
              JPG flattens transparency to black.
            </div>
          )}
        </div>

        {/* SECTIONS STACK */}
        <div className="sections-container" data-df-group="sidebar-sections">
          {/* 1. STYLE SECTION */}
          <div className="section-block" data-df-section="styles">
            <div
              className="section-header"
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                resetCurrentAlgoParams();
                resetAsciiSettings();
                setActiveCategory('all');
                addToast('Styles reset to default', 'info');
              }}
            >
              {uiSkin === 'terminal' ? (
                <Tooltip text="Double-click or right-click to reset styles" side="bottom">
                  <span className="section-title-text">Styles</span>
                </Tooltip>
              ) : (
                <span className="section-title-text">Styles</span>
              )}
              <Tooltip text="Reset styles" side="bottom">
              <button
                type="button"
                className="card-reset-icon-btn"
                aria-label="Reset styles"
                onClick={() => { resetCurrentAlgoParams(); resetAsciiSettings(); setActiveCategory('all'); }}
              >
                <RotateCcw size={17} strokeWidth={2.2} />
              </button>
              </Tooltip>
            </div>

            {!collapsedSections.style && (
              <div className="section-content section-card">
                {/* Category Row */}
                    {/* Category Row */}
                    <div className="picker-row-inline" style={{ zIndex: activeDropdownId === 'style-category-dropdown' ? 100 : 10 }}>
                  <span className="picker-label-inline">Category</span>
                  <div className="picker-box-with-steppers">
                    <Dropdown
                      id="style-category-dropdown"
                      className="category-dropdown borderless-dropdown"
                      width="100%"
                      value={activeCategory}
                      onHoverItem={(catId) => {
                        if (catId !== null) {
                          if (!preHoverCategoryRef.current) {
                            preHoverCategoryRef.current = {
                              activeCategory,
                              algorithmId,
                              renderMode,
                              asciiAlgorithmId: asciiSettings.algorithmId
                            };
                            categoryHoverCommittedRef.current = false;
                          }
                          didCategoryHoverRef.current = true;
                          historyManager.setHoverPreviewing(true);
                          handleSelectCategory(catId);
                        } else {
                          restoreCategoryHoverPreview();
                        }
                      }}
                      onClose={() => {
                        restoreCategoryHoverPreview();
                        preHoverCategoryRef.current = null;
                        didCategoryHoverRef.current = false;
                        categoryHoverCommittedRef.current = false;
                      }}
                      onChange={(catId) => {
                        categoryHoverCommittedRef.current = true;
                        didCategoryHoverRef.current = false;
                        preHoverCategoryRef.current = null;
                        historyManager.setHoverPreviewing(false);
                        handleSelectCategory(catId);
                      }}
                      items={categoryDropdownItems}
                    />
                    <div className="inline-stepper-cluster">
                      <button type="button" className="inline-stepper-btn" onClick={handlePrevCategory} aria-label="Previous Category">
                        <ChevronLeft size={14} strokeWidth={2.2} />
                      </button>
                      <div className="inline-stepper-sep" />
                      <button type="button" className="inline-stepper-btn" onClick={handleNextCategory} aria-label="Next Category">
                        <ChevronRight size={14} strokeWidth={2.2} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Algorithm Row */}
                <div className="picker-row-inline" style={{ zIndex: (isAlgoListboxOpen || isAlgoListboxClosing) ? 100 : 9 }}>
                  <span className="picker-label-inline">Algorithm</span>
                  <div className="picker-box-with-steppers">
                    <div className="algo-listbox-container" ref={listboxRef}>
                      <button
                        type="button"
                        className={`algo-listbox-trigger borderless-trigger ${isAlgoListboxOpen && !isAlgoListboxClosing ? 'open' : ''}`}
                        onClick={() => {
                          if (isAlgoListboxOpen && !isAlgoListboxClosing) {
                            closeAlgoListbox();
                          } else {
                            openAlgoListbox();
                          }
                        }}
                        onKeyDown={handleListboxKeyDown}
                        aria-haspopup="listbox"
                        aria-expanded={isAlgoListboxOpen && !isAlgoListboxClosing}
                      >
                        <div className="algo-listbox-label-wrap">
                          <span className="algo-listbox-label">
                            {currentAlgo.name}
                          </span>
                        </div>
                      </button>
                      {(isAlgoListboxOpen || isAlgoListboxClosing) && (
                        <div
                          className={`algo-listbox-panel ${isAlgoListboxClosing ? 'closing' : ''}`}
                          role="listbox"
                          ref={listboxPanelRef}
                          onMouseDown={(e) => e.stopPropagation()}
                          onMouseLeave={() => {
                            clearAlgoHoverTimer();
                            restoreAlgoHoverPreview();
                          }}
                          onWheel={(e) => e.stopPropagation()}
                          data-lenis-prevent-wheel
                        >
                          {/* Search Input Box */}
                          <div className="algo-search-container">
                            <input
                              ref={searchInputRef}
                              type="text"
                              className="algo-search-input"
                              placeholder={`Search ${ALL_ALGORITHMS.length} Algorithms`}
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              onKeyDown={handleSearchKeyDown}
                              tabIndex={isAlgoListboxOpen ? 0 : -1}
                            />
                          </div>

                          {/* Category / All Header */}
                          <div 
                            className="algo-dropdown-category-header"
                            onClick={() => handleNextCategory()}
                            role="button"
                            tabIndex={0}
                            aria-label="Click to cycle categories"
                          >
                            <span className="algo-dropdown-category-title">
                              {activeCategory === 'all' ? 'All' : (categoryDropdownItems.find(c => c.id === activeCategory)?.label?.split(' (')[0] || 'All')}
                            </span>
                          </div>

                          {/* Scrollable Items List Box Card */}
                          <div className="algo-listbox-card">
                            <div className="algo-listbox-items" tabIndex={-1} onKeyDown={handleListboxKeyDown} data-lenis-prevent>
                              {searchFilteredAlgos.map((a: any) => {
                                return (
                                  <div
                                    key={a.id}
                                    role="option"
                                    tabIndex={-1}
                                    aria-selected={a.id === algorithmId}
                                    className="algo-listbox-item"
                                    onMouseEnter={() => {
                                      clearAlgoHoverTimer();
                                      if (!isAlgoListboxClosing) {
                                        algoHoverTimerRef.current = window.setTimeout(() => {
                                          algoHoverTimerRef.current = null;
                                          didAlgoHoverRef.current = true;
                                          historyManager.setHoverPreviewing(true);
                                          applyAlgorithmPreview(a.id);
                                        }, 500);
                                      }
                                    }}
                                    onClick={() => {
                                      clearAlgoHoverTimer();
                                      algoHoverCommittedRef.current = true;
                                      didAlgoHoverRef.current = false;
                                      applyAlgorithmPreview(a.id);
                                      historyManager.setHoverPreviewing(false);
                                      closeAlgoListbox();
                                    }}
                                  >
                                    <span className="algo-listbox-item-name">{a.name}</span>
                                  </div>
                                );
                              })}
                              {searchFilteredAlgos.length === 0 && (
                                <div style={{ padding: '14px', fontSize: '0.85rem', color: 'var(--text-main)', textAlign: 'center', fontWeight: 600 }}>
                                  No algorithms found
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="inline-stepper-cluster">
                      <button type="button" className="inline-stepper-btn" onClick={handlePrevAlgo} aria-label="Previous Algorithm">
                        <ChevronLeft size={14} strokeWidth={2.2} />
                      </button>
                      <div className="inline-stepper-sep" />
                      <button type="button" className="inline-stepper-btn" onClick={handleNextAlgo} aria-label="Next Algorithm">
                        <ChevronRight size={14} strokeWidth={2.2} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Progressive Parameters */}
                {hasAnyVisibleStyles && <div className="card-inner-divider" />}

                {visibleParams.colorDepth && (
                  <div className="slider-control-block">
                    <div className="slider-label-above">
                      <Tooltip text="Color Depth (1 to 32 bits). Double-click to reset.">
                        <span
                          onDoubleClick={() => resetAdjustmentParam('depth')}
                          style={{ cursor: 'pointer' }}
                        >
                          Color Depth
                        </span>
                      </Tooltip>
                    </div>
                    <div className="slider-track-input-row">
                      <Tooltip text="Double-click to reset to default" style={{ flex: 1, display: 'flex' }}>
                        <SmoothSlider
                          className="control-slider"
                          min="1"
                          max="32"
                          step="1"
                          value={depth}
                          style={getSliderFill(depth, 1, 32)}
                          {...sliderPointerProps}
                          onDoubleClick={() => resetAdjustmentParam('depth')}
                          onChange={(e) => setDepth(Number(e.target.value))}
                        />
                      </Tooltip>
                      <RollingNumberInput
                        className="control-num-input"
                        min="1"
                        max="32"
                        step="1"
                        value={depth}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (!isNaN(v)) setDepth(Math.max(1, Math.min(32, v)));
                        }}
                      />
                    </div>
                  </div>
                )}
                {visibleParams.threshold && (
                  <div className="slider-control-block">
                    <div className="slider-label-above">
                      <Tooltip text="Threshold (0.00 to 1.00). Double-click to reset.">
                        <span
                          onDoubleClick={() => resetAlgoParamToDefault('threshold')}
                          style={{ cursor: 'pointer' }}
                        >
                          Threshold
                        </span>
                      </Tooltip>
                    </div>
                    <div className="slider-track-input-row">
                      <Tooltip text="Double-click to reset to default" style={{ flex: 1, display: 'flex' }}>
                        <SmoothSlider
                          className="control-slider"
                          min="0.0"
                          max="1.0"
                          step="0.02"
                          value={currentParams.threshold}
                          style={getSliderFill(currentParams.threshold, 0, 1)}
                          {...sliderPointerProps}
                          onDoubleClick={() => resetAlgoParamToDefault('threshold')}
                          onChange={(e) => updateCurrentAlgoParam('threshold', Number(e.target.value))}
                        />
                      </Tooltip>
                      <RollingNumberInput
                        className="control-num-input"
                        min="0.0"
                        max="1.0"
                        step="0.02"
                        value={currentParams.threshold}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!isNaN(v)) updateCurrentAlgoParam('threshold', Math.max(0, Math.min(1, v)));
                        }}
                      />
                    </div>
                  </div>
                )}

                {visibleParams.scale && (
                  <div className="slider-control-block">
                    <div className="slider-label-above">
                      <Tooltip text="Pattern Scale (0.05x to 8.0x). Double-click to reset.">
                        <span
                          onDoubleClick={() => resetAlgoParamToDefault('scale')}
                          style={{ cursor: 'pointer' }}
                        >
                          Pattern Scale
                        </span>
                      </Tooltip>
                    </div>
                    <div className="slider-track-input-row">
                      <Tooltip text="Double-click to reset to default" style={{ flex: 1, display: 'flex' }}>
                        <SmoothSlider
                          className="control-slider"
                          min="0.05"
                          max="8.0"
                          step="0.05"
                          value={currentParams.scale}
                          style={getSliderFill(currentParams.scale, 0.05, 8)}
                          {...sliderPointerProps}
                          onDoubleClick={() => resetAlgoParamToDefault('scale')}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (!isNaN(v)) {
                              const clamped = Math.max(0.05, Math.min(8.0, v));
                              const nearest = Math.round(clamped);
                              const snapped =
                                nearest >= 1 && Math.abs(clamped - nearest) < 0.15
                                  ? nearest
                                  : clamped;
                              updateCurrentAlgoParam('scale', snapped);
                            }
                          }}
                        />
                      </Tooltip>
                      <RollingNumberInput
                        className="control-num-input"
                        min="0.05"
                        max="8.0"
                        step="0.05"
                        value={currentParams.scale}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!isNaN(v)) updateCurrentAlgoParam('scale', Math.max(0.05, Math.min(8.0, v)));
                        }}
                      />
                    </div>
                  </div>
                )}

                {visibleParams.diffusionStrength && (
                  <div className="slider-control-block">
                    <div className="slider-label-above">
                      <Tooltip text="Diffusion Strength (0.0 to 1.0). Double-click to reset.">
                        <span
                          onDoubleClick={() => resetAlgoParamToDefault('diffusionStrength')}
                          style={{ cursor: 'pointer' }}
                        >
                          Diffusion Strength
                        </span>
                      </Tooltip>
                    </div>
                    <div className="slider-track-input-row">
                      <Tooltip text="Double-click to reset to default" style={{ flex: 1, display: 'flex' }}>
                        <SmoothSlider
                          className="control-slider"
                          min="0.0"
                          max="1.0"
                          step="0.05"
                          value={currentParams.diffusionStrength}
                          style={getSliderFill(currentParams.diffusionStrength, 0, 1)}
                          {...sliderPointerProps}
                          onDoubleClick={() => resetAlgoParamToDefault('diffusionStrength')}
                          onChange={(e) => updateCurrentAlgoParam('diffusionStrength', Number(e.target.value))}
                        />
                      </Tooltip>
                      <RollingNumberInput
                        className="control-num-input"
                        min="0.0"
                        max="1.0"
                        step="0.05"
                        value={currentParams.diffusionStrength}
                        onChange={(e) => updateCurrentAlgoParam('diffusionStrength', parseFloat(e.target.value) || 0)}
                      />
                    </div>
                  </div>
                )}

                {visibleParams.serpentine && (
                  <div className="serpentine-footer-row">
                    <div className="serpentine-row" style={{ margin: 0 }}>
                      <button
                        type="button"
                        id="serpentineToggleBtn"
                        className={`toggle-square-btn ${currentParams.serpentine ? 'enabled' : ''}`}
                        onClick={() => updateCurrentAlgoParam('serpentine', !currentParams.serpentine)}
                        aria-label="Toggle Serpentine Scanline"
                      >
                        <span className={`toggle-square ${currentParams.serpentine ? 'enabled' : ''}`} />
                      </button>
                      <label
                        htmlFor="serpentineToggleBtn"
                        className="serpentine-label"
                      >
                        Serpentine Scanline
                      </label>
                    </div>
                  </div>
                )}

                {visibleParams.noiseAmount && (
                  <div className="slider-control-block">
                    <div className="slider-label-above">
                      <Tooltip text="Noise Amount (0.0 to 1.0). Double-click to reset.">
                        <span
                          onDoubleClick={() => resetAlgoParamToDefault('noiseAmount')}
                          style={{ cursor: 'pointer' }}
                        >
                          Noise Amount
                        </span>
                      </Tooltip>
                    </div>
                    <div className="slider-track-input-row">
                      <Tooltip text="Double-click to reset to default" style={{ flex: 1, display: 'flex' }}>
                        <SmoothSlider
                          className="control-slider"
                          min="0.0"
                          max="1.0"
                          step="0.05"
                          value={currentParams.noiseAmount ?? 0.3}
                          style={getSliderFill(currentParams.noiseAmount ?? 0.3, 0, 1)}
                          {...sliderPointerProps}
                          onDoubleClick={() => resetAlgoParamToDefault('noiseAmount')}
                          onChange={(e) => updateCurrentAlgoParam('noiseAmount', Number(e.target.value))}
                        />
                      </Tooltip>
                      <RollingNumberInput
                        className="control-num-input"
                        min="0.0"
                        max="1.0"
                        step="0.05"
                        value={currentParams.noiseAmount ?? 0.3}
                        onChange={(e) => updateCurrentAlgoParam('noiseAmount', parseFloat(e.target.value) || 0)}
                      />
                    </div>
                  </div>
                )}

                {/* Shape Shifter dedicated visual editor */}
                {!isAsciiAlgorithmId(algorithmId) && algorithmId === 'shape-shifter' && (
                  <>
                    <div className="card-inner-divider" />
                    <ShapeShifterPanel
                      value={currentParams.shapeShifterConfig}
                      onChange={(next) => updateCurrentAlgoParam('shapeShifterConfig', next)}
                    />
                  </>
                )}

                {/* Algorithm-Specific Custom Controls (excludes duplicates of global progressive controls and ASCII algorithms which have their own category) */}
                {!isAsciiAlgorithmId(algorithmId) && algorithmId !== 'shape-shifter' && currentAlgo.controls && Array.isArray(currentAlgo.controls) && currentAlgo.controls
                  .filter((ctrl: any) => ctrl.type !== 'custom' && ![
                    'threshold',
                    'scale',
                    'diffusionStrength',
                    'errorStrength',
                    'errorReduction',
                    'strength',
                    'serpentine',
                    'noiseAmount',
                    'depth',
                    'colorDepth'
                  ].includes(ctrl.id))
                  // Sliders and dropdowns first, toggle switches last
                  .sort((a: any, b: any) => Number(a.type === 'toggle') - Number(b.type === 'toggle'))
                  .map((ctrl: any) => {
                    if (ctrl.type === 'dropdown') {
                      return (
                        <div key={ctrl.id} className="picker-row">
                          <span className="picker-label">{ctrl.label}</span>
                          <Dropdown
                            width="100%"
                            previewOnHover
                            value={String(currentParams[ctrl.id] ?? ctrl.defaultValue ?? (ctrl.options && ctrl.options[0]?.value))}
                            onChange={(val) => updateCurrentAlgoParam(ctrl.id, val)}
                            tooltip={ctrl.description || ctrl.tooltip || ctrl.label}
                            items={(ctrl.options || []).map((opt: any) => ({
                              id: String(opt.value),
                              label: opt.label,
                            }))}
                          />
                        </div>
                      );
                    }
                    if (ctrl.type === 'toggle') {
                      const isChecked = !!(currentParams[ctrl.id] !== undefined ? currentParams[ctrl.id] : ctrl.defaultValue);
                      return (
                        <div key={ctrl.id} className="serpentine-row param-toggle-row">
                          <button
                            type="button"
                            id={`toggle-${ctrl.id}`}
                            className={`toggle-square-btn ${isChecked ? 'enabled' : ''}`}
                            onClick={() => updateCurrentAlgoParam(ctrl.id, !isChecked)}
                            aria-label={`Toggle ${ctrl.label}`}
                          >
                            <span className={`toggle-square ${isChecked ? 'enabled' : ''}`} />
                          </button>
                          <label
                            htmlFor={`toggle-${ctrl.id}`}
                            className="serpentine-label"
                          >
                            {ctrl.label}
                          </label>
                        </div>
                      );
                    }
                    // Default to slider
                    const min = ctrl.min ?? 1;
                    const max = ctrl.max ?? 10;
                    const step = ctrl.step ?? 1;
                    const ctrlVal = currentParams[ctrl.id] !== undefined ? Number(currentParams[ctrl.id]) : Number(ctrl.defaultValue ?? min);
                    return (
                      <div key={ctrl.id} className="slider-control-block">
                        <div className="slider-label-above">
                          <Tooltip text={`${ctrl.label} (${min} to ${max}). ${ctrl.description || ''}`}>
                            <span>{ctrl.label}</span>
                          </Tooltip>
                        </div>
                        <div className="slider-track-input-row">
                          <Tooltip text={ctrl.description || ctrl.label} style={{ flex: 1, display: 'flex' }}>
                            <SmoothSlider
                              className="control-slider"
                              min={min}
                              max={max}
                              step={step}
                              value={ctrlVal}
                              style={getSliderFill(ctrlVal, min, max)}
                              {...sliderPointerProps}
                              onChange={(e) => updateCurrentAlgoParam(ctrl.id, Number(e.target.value))}
                            />
                          </Tooltip>
                          <RollingNumberInput
                            className="control-num-input"
                            min={min}
                            max={max}
                            step={step}
                            value={ctrlVal}
                            onChange={(e) => updateCurrentAlgoParam(ctrl.id, parseFloat(e.target.value) || 0)}
                          />
                        </div>
                      </div>
                    );
                  })}
            </div>
          )}
        </div>
        {/* ASCII SECTIONS (Independent top-level sections, appear only when an ASCII algorithm is selected) */}
          {isAsciiAlgorithmId(algorithmId) && (
            <>
              {/* 1. ASCII Base */}
              <div className="section-block">
                <div 
                  className="section-header section-header-clickable"
                  onClick={() => toggleSection('ascii')}
                >
                  <span className="section-title-text">ASCII</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tooltip text="Reset ASCII settings" side="bottom">
                    <button
                      type="button"
                      className="card-reset-icon-btn"
                      aria-label="Reset ASCII settings"
                      onClick={(e) => {
                        e.stopPropagation();
                        resetAsciiSettings();
                      }}
                    >
                      <RotateCcw size={17} strokeWidth={2.2} />
                    </button>
                    </Tooltip>
                  </div>
                </div>

                {!collapsedSections.ascii && (
                  <div className="section-content section-card">
                    <AsciiBaseControls sliderPointerProps={sliderPointerProps} />
                  </div>
                )}
              </div>

              {/* 2. Typography & Grid */}
              <div className="section-block">
                <div 
                  className="section-header section-header-clickable"
                  onClick={() => toggleSection('asciiTypographyGrid')}
                >
                  <span className="section-title-text">Typography & Grid</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tooltip text="Reset Typography & Grid settings" side="bottom">
                    <button
                      type="button"
                      className="card-reset-icon-btn"
                      aria-label="Reset Typography & Grid settings"
                      onClick={(e) => {
                        e.stopPropagation();
                        patchAsciiSettings({
                          fontFamily: DEFAULT_ASCII_SETTINGS.fontFamily,
                          fontWeight: DEFAULT_ASCII_SETTINGS.fontWeight,
                          cellWidth: DEFAULT_ASCII_SETTINGS.cellWidth,
                          cellHeight: DEFAULT_ASCII_SETTINGS.cellHeight,
                          cellSpacing: DEFAULT_ASCII_SETTINGS.cellSpacing,
                          aspectRatio: DEFAULT_ASCII_SETTINGS.aspectRatio,
                          glyphScale: DEFAULT_ASCII_SETTINGS.glyphScale,
                          glyphAlign: DEFAULT_ASCII_SETTINGS.glyphAlign
                        });
                      }}
                    >
                      <RotateCcw size={17} strokeWidth={2.2} />
                    </button>
                    </Tooltip>
                  </div>
                </div>

                {!collapsedSections.asciiTypographyGrid && (
                  <div className="section-content section-card">
                    <AsciiTypographyGridControls sliderPointerProps={sliderPointerProps} />
                  </div>
                )}
              </div>

              {/* 3. Tone & Sampling */}
              <div className="section-block">
                <div 
                  className="section-header section-header-clickable"
                  onClick={() => toggleSection('asciiToneSampling')}
                >
                  <span className="section-title-text">Tone & Sampling</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tooltip text="Reset Tone & Sampling settings" side="bottom">
                    <button
                      type="button"
                      className="card-reset-icon-btn"
                      aria-label="Reset Tone & Sampling settings"
                      onClick={(e) => {
                        e.stopPropagation();
                        patchAsciiSettings({
                          brightness: DEFAULT_ASCII_SETTINGS.brightness,
                          contrast: DEFAULT_ASCII_SETTINGS.contrast,
                          gamma: DEFAULT_ASCII_SETTINGS.gamma,
                          exposure: DEFAULT_ASCII_SETTINGS.exposure,
                          edgeSensitivity: DEFAULT_ASCII_SETTINGS.edgeSensitivity,
                          smoothing: DEFAULT_ASCII_SETTINGS.smoothing,
                          sharpening: DEFAULT_ASCII_SETTINGS.sharpening,
                          samplingQuality: DEFAULT_ASCII_SETTINGS.samplingQuality,
                          invert: DEFAULT_ASCII_SETTINGS.invert
                        });
                      }}
                    >
                      <RotateCcw size={17} strokeWidth={2.2} />
                    </button>
                    </Tooltip>
                  </div>
                </div>

                {!collapsedSections.asciiToneSampling && (
                  <div className="section-content section-card">
                    <AsciiToneSamplingControls sliderPointerProps={sliderPointerProps} />
                  </div>
                )}
              </div>

              {/* 4. Color & Background */}
              <div className="section-block">
                <div 
                  className="section-header section-header-clickable"
                  onClick={() => toggleSection('asciiColorBackground')}
                >
                  <span className="section-title-text">Color & Background</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tooltip text="Reset Color & Background settings" side="bottom">
                    <button
                      type="button"
                      className="card-reset-icon-btn"
                      aria-label="Reset Color & Background settings"
                      onClick={(e) => {
                        e.stopPropagation();
                        patchAsciiSettings({
                          colorMode: DEFAULT_ASCII_SETTINGS.colorMode,
                          foregroundColor: DEFAULT_ASCII_SETTINGS.foregroundColor,
                          foregroundOpacity: DEFAULT_ASCII_SETTINGS.foregroundOpacity,
                          backgroundMode: DEFAULT_ASCII_SETTINGS.backgroundMode,
                          backgroundColor: DEFAULT_ASCII_SETTINGS.backgroundColor,
                          backgroundOpacity: DEFAULT_ASCII_SETTINGS.backgroundOpacity,
                          preserveAlpha: DEFAULT_ASCII_SETTINGS.preserveAlpha,
                          clipping: DEFAULT_ASCII_SETTINGS.clipping
                        });
                      }}
                    >
                      <RotateCcw size={17} strokeWidth={2.2} />
                    </button>
                    </Tooltip>
                  </div>
                </div>

                {!collapsedSections.asciiColorBackground && (
                  <div className="section-content section-card">
                    <AsciiColorBackgroundControls sliderPointerProps={sliderPointerProps} />
                  </div>
                )}
              </div>

              {/* 5. ASCII Effects */}
              <div className="section-block">
                <div 
                  className="section-header section-header-clickable"
                  onClick={() => toggleSection('asciiEffectsSection')}
                >
                  <span className="section-title-text">ASCII Effects</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tooltip text="Reset ASCII effects" side="bottom">
                    <button
                      type="button"
                      className="card-reset-icon-btn"
                      aria-label="Reset ASCII effects"
                      onClick={(e) => {
                        e.stopPropagation();
                        patchAsciiSettings({
                          asciiEffects: DEFAULT_ASCII_SETTINGS.asciiEffects.map((eff) => ({
                            ...eff,
                            params: { ...eff.params }
                          }))
                        });
                      }}
                    >
                      <RotateCcw size={17} strokeWidth={2.2} />
                    </button>
                    </Tooltip>
                  </div>
                </div>

                {!collapsedSections.asciiEffectsSection && (
                  <div className="section-content section-card">
                    <AsciiEffectsControls sliderPointerProps={sliderPointerProps} />
                  </div>
                )}
              </div>
            </>
          )}

          {/* 2. ADJUSTMENTS SECTION */}
          <div className="section-block" data-df-section="adjustments">
            <div
              className="section-header"
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                resetAllAdjustments();
                addToast('Adjustments reset to default', 'info');
              }}
            >
              {uiSkin === 'terminal' ? (
                <Tooltip text="Double-click or right-click to reset adjustments" side="bottom">
                  <span className="section-title-text">Adjustments</span>
                </Tooltip>
              ) : (
                <span className="section-title-text">Adjustments</span>
              )}
              <Tooltip text="Reset adjustments" side="bottom">
              <button
                type="button"
                className="card-reset-icon-btn"
                aria-label="Reset adjustments"
                onClick={() => resetAllAdjustments()}
              >
                <RotateCcw size={17} strokeWidth={2.2} />
              </button>
              </Tooltip>
            </div>

            {!collapsedSections.adjustments && (
              <div className="section-content section-card">

                {/* Brightness */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'brightness') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Brightness (-100 to +100). Double-click to reset.">
                      <span
                        onDoubleClick={() => resetAdjustmentParam('brightness')}
                        style={{ cursor: 'pointer' }}
                      >
                        Brightness
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                      <SmoothSlider
                        className="control-slider"
                        min="-100"
                        max="100"
                        step="1"
                        value={brightness}
                        style={getSliderFill(brightness, -100, 100)}
                        {...sliderPointerProps}
                        onDoubleClick={() => resetAdjustmentParam('brightness')}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                      />
                    </Tooltip>
                    <RollingNumberInput
                      className="control-num-input"
                      min="-100"
                      max="100"
                      step="1"
                      value={brightness}
                      onChange={(e) => setBrightness(parseInt(e.target.value, 10) || 0)}
                    />
                  </div>
                </div>

                {/* Contrast */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'contrast') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Contrast (-100 to +100). Double-click to reset.">
                      <span
                        onDoubleClick={() => resetAdjustmentParam('contrast')}
                        style={{ cursor: 'pointer' }}
                      >
                        Contrast
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                      <SmoothSlider
                        className="control-slider"
                        min="-100"
                        max="100"
                        step="1"
                        value={contrast}
                        style={getSliderFill(contrast, -100, 100)}
                        {...sliderPointerProps}
                        onDoubleClick={() => resetAdjustmentParam('contrast')}
                        onChange={(e) => setContrast(Number(e.target.value))}
                      />
                    </Tooltip>
                    <RollingNumberInput
                      className="control-num-input"
                      min="-100"
                      max="100"
                      step="1"
                      value={contrast}
                      onChange={(e) => setContrast(parseInt(e.target.value, 10) || 0)}
                    />
                  </div>
                </div>

                {/* Saturation */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'saturation') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Saturation (-100 to +100). Double-click to reset.">
                      <span
                        onDoubleClick={() => resetAdjustmentParam('saturation')}
                        style={{ cursor: 'pointer' }}
                      >
                        Saturation
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                      <SmoothSlider
                        className="control-slider"
                        min="-100"
                        max="100"
                        step="1"
                        value={saturation}
                        style={getSliderFill(saturation, -100, 100)}
                        {...sliderPointerProps}
                        onDoubleClick={() => resetAdjustmentParam('saturation')}
                        onChange={(e) => setSaturation(Number(e.target.value))}
                      />
                    </Tooltip>
                    <RollingNumberInput
                      className="control-num-input"
                      min="-100"
                      max="100"
                      step="1"
                      value={saturation}
                      onChange={(e) => setSaturation(parseInt(e.target.value, 10) || 0)}
                    />
                  </div>
                </div>

                {/* Hue */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'hue') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Hue (-180 to +180). Double-click to reset.">
                      <span
                        onDoubleClick={() => resetAdjustmentParam('hue')}
                        style={{ cursor: 'pointer' }}
                      >
                        Hue
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                      <SmoothSlider
                        className="control-slider"
                        min="-180"
                        max="180"
                        step="1"
                        value={hue}
                        style={getSliderFill(hue, -180, 180)}
                        {...sliderPointerProps}
                        onDoubleClick={() => resetAdjustmentParam('hue')}
                        onChange={(e) => setHue(Number(e.target.value))}
                      />
                    </Tooltip>
                    <RollingNumberInput
                      className="control-num-input"
                      min="-180"
                      max="180"
                      step="1"
                      value={hue}
                      onChange={(e) => setHue(parseInt(e.target.value, 10) || 0)}
                    />
                  </div>
                </div>

                {/* Gamma */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'gamma') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Gamma (0.10 to 3.00). Double-click to reset.">
                      <span
                        onDoubleClick={() => resetAdjustmentParam('gamma')}
                        style={{ cursor: 'pointer' }}
                      >
                        Gamma {isPropLocked('adjustments', 'gamma') && '🔒'}
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                      <SmoothSlider
                        className="control-slider"
                        min="0.1"
                        max="3.0"
                        step="0.05"
                        disabled={isPropLocked('adjustments', 'gamma')}
                        value={gamma}
                        style={getSliderFill(gamma, 0.1, 3.0)}
                        {...sliderPointerProps}
                        onDoubleClick={() => resetAdjustmentParam('gamma')}
                        onChange={(e) => setGamma(Number(e.target.value))}
                      />
                    </Tooltip>
                    <RollingNumberInput
                      className="control-num-input"
                      min="0.1"
                      max="3.0"
                      step="0.05"
                      disabled={isPropLocked('adjustments', 'gamma')}
                      value={gamma}
                      onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!isNaN(v)) setGamma(Math.max(0.1, Math.min(3.0, v)));
                        }}
                    />
                  </div>
                </div>

                {/* Blur */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'blur') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Blur (0 to 20). Double-click to reset.">
                      <span onDoubleClick={() => resetAdjustmentParam('blur')} style={{ cursor: 'pointer' }}>
                        Blur {isPropLocked('adjustments', 'blur') && '🔒'}
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <SmoothSlider
                      className="control-slider"
                      min="0"
                      max="20"
                      step="0.5"
                      disabled={isPropLocked('adjustments', 'blur')}
                      value={blur}
                      style={getSliderFill(blur, 0, 20)}
                      {...sliderPointerProps}
                      onDoubleClick={() => resetAdjustmentParam('blur')}
                      onChange={(e) => setBlur(Number(e.target.value))}
                    />
                    <RollingNumberInput
                      className="control-num-input"
                      min="0"
                      max="20"
                      step="0.5"
                      disabled={isPropLocked('adjustments', 'blur')}
                      value={blur}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (!isNaN(v)) setBlur(Math.max(0, Math.min(20, v)));
                      }}
                    />
                  </div>
                </div>

                {/* Denoise */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'denoise') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Denoise (0 to 100). Double-click to reset.">
                      <span onDoubleClick={() => resetAdjustmentParam('denoise')} style={{ cursor: 'pointer' }}>
                        Denoise {isPropLocked('adjustments', 'denoise') && '🔒'}
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <SmoothSlider
                      className="control-slider"
                      min="0"
                      max="100"
                      step="1"
                      disabled={isPropLocked('adjustments', 'denoise')}
                      value={denoise}
                      style={getSliderFill(denoise, 0, 100)}
                      {...sliderPointerProps}
                      onDoubleClick={() => resetAdjustmentParam('denoise')}
                      onChange={(e) => setDenoise(Number(e.target.value))}
                    />
                    <RollingNumberInput
                      className="control-num-input"
                      min="0"
                      max="100"
                      step="1"
                      disabled={isPropLocked('adjustments', 'denoise')}
                      value={denoise}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (!isNaN(v)) setDenoise(Math.max(0, Math.min(100, v)));
                      }}
                    />
                  </div>
                </div>

                {/* Highlight */}
                <div className={`slider-control-block ${isPropLocked('adjustments', 'highlight') ? 'anim-locked-control' : ''}`}>
                  <div className="slider-label-above">
                    <Tooltip text="Highlight (-100 to +100). Double-click to reset.">
                      <span onDoubleClick={() => resetAdjustmentParam('highlight')} style={{ cursor: 'pointer' }}>
                        Highlight {isPropLocked('adjustments', 'highlight') && '🔒'}
                      </span>
                    </Tooltip>
                  </div>
                  <div className="slider-track-input-row">
                    <SmoothSlider
                      className="control-slider"
                      min="-100"
                      max="100"
                      step="1"
                      disabled={isPropLocked('adjustments', 'highlight')}
                      value={highlight}
                      style={getSliderFill(highlight, -100, 100)}
                      {...sliderPointerProps}
                      onDoubleClick={() => resetAdjustmentParam('highlight')}
                      onChange={(e) => setHighlight(Number(e.target.value))}
                    />
                    <RollingNumberInput
                      className="control-num-input"
                      min="-100"
                      max="100"
                      step="1"
                      disabled={isPropLocked('adjustments', 'highlight')}
                      value={highlight}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (!isNaN(v)) setHighlight(Math.max(-100, Math.min(100, v)));
                      }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 3. PALETTE SECTION */}
          <div className="section-block" data-df-section="palette">
            <div
              className="section-header"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                if (e.detail >= 3) {
                  if (paletteResetTimerRef.current !== null) {
                    window.clearTimeout(paletteResetTimerRef.current);
                    paletteResetTimerRef.current = null;
                  }
                  setIsColourForgeOpen(true);
                }
              }}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                if (paletteResetTimerRef.current !== null) {
                  window.clearTimeout(paletteResetTimerRef.current);
                }
                paletteResetTimerRef.current = window.setTimeout(() => {
                  paletteResetTimerRef.current = null;
                  setActivePaletteId(BUILTIN_PALETTES[0]?.id || 'monochrome_1bit');
                  addToast('Colour palette reset to default', 'info');
                }, 240);
              }}
            >
              {uiSkin === 'terminal' ? (
                <Tooltip text="Double-click to reset palette · Triple-click to open ColourForge" side="bottom">
                  <span className="section-title-text">Colour Palette</span>
                </Tooltip>
              ) : (
                <span className="section-title-text">Colour Palette</span>
              )}
              {uiSkin !== 'terminal' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                  <Tooltip text="Open ColourForge Palette Studio (OKLCH, Harmonies & 4K Export)" side="bottom">
                    <button
                      type="button"
                      className="card-reset-icon-btn"
                      aria-label="Open ColourForge Palette Studio"
                      onClick={() => setIsColourForgeOpen(true)}
                    >
                      <Palette size={15} strokeWidth={2.2} />
                    </button>
                  </Tooltip>
                  <Tooltip text="Reset colour palette" side="bottom">
                  <button
                    type="button"
                    className="card-reset-icon-btn"
                    aria-label="Reset colour palette"
                    onClick={() => setActivePaletteId(BUILTIN_PALETTES[0]?.id || 'monochrome_1bit')}
                  >
                    <RotateCcw size={17} strokeWidth={2.2} />
                  </button>
                  </Tooltip>
                </div>
              )}
            </div>

            {!collapsedSections.palette && (
              <div className="section-content section-card replica-palette-card" style={{ position: 'relative' }}>
                {/* 1. Palette Row */}
                <div className="replica-row" style={{ position: 'relative', zIndex: activeDropdownId === 'palette-builtin-dropdown' ? 100 : 10 }}>
                  <span className="replica-label">Palette</span>
                  <Dropdown
                    id="palette-builtin-dropdown"
                    className="replica-dropdown-wrapper"
                    width="100%"
                    previewOnHover
                    value={activePaletteId}
                    placeholder="Select palette..."
                    onChange={(palId) => {
                      setActivePaletteId(palId);
                    }}
                    items={allPaletteDropdownItems}
                    renderTrigger={({ isOpen, selectedItem, onClick }) => (
                      <div className={`replica-picker-box ${isOpen ? 'open' : ''}`}>
                        <button type="button" className="replica-picker-trigger" onClick={onClick}>
                          <span className="replica-picker-text">{selectedItem?.label || 'Select palette...'}</span>
                          <span className="replica-picker-extra-text">{workingPalette.length} Colours</span>
                        </button>
                        <div className="replica-segmented-stepper">
                          <button
                            type="button"
                            className="replica-stepper-btn"
                            onClick={(e) => { e.stopPropagation(); handlePrevPalette(); }}
                            aria-label="Previous Palette"
                          >
                            <ChevronLeft size={13} strokeWidth={2.4} />
                          </button>
                          <div className="replica-stepper-divider" />
                          <button
                            type="button"
                            className="replica-stepper-btn"
                            onClick={(e) => { e.stopPropagation(); handleNextPalette(); }}
                            aria-label="Next Palette"
                          >
                            <ChevronRight size={13} strokeWidth={2.4} />
                          </button>
                        </div>
                      </div>
                    )}
                  />
                </div>

                {/* Divider Line */}
                <div className="replica-divider" />

                {/* 2. Swatches Pill Bar + Circular Add Button */}
                <div className="replica-swatches-container" style={{ position: 'relative' }}>
                  <div className="replica-swatches-pill" ref={swatchesPillRef}>
                    {workingPalette.map((c: number[], i: number) => {
                      const isBeyondDepth = i >= paletteDepth;
                      const hex = rgbaToHex(c[0], c[1], c[2]).toUpperCase();
                      const isActive = activeSwatchIndex === i;
                      return (
                        <div
                          key={i}
                          className={`replica-swatch-segment ${isActive ? 'active' : ''}`}
                          aria-label={`Swatch ${i + 1}: ${hex}`}
                          style={{
                            backgroundColor: `rgb(${c[0]}, ${c[1]}, ${c[2]})`,
                            opacity: isBeyondDepth ? 0.35 : 1
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            e.preventDefault();
                            handleSwatchClick(i);
                          }}
                          onClick={(e) => {
                            e.preventDefault();
                          }}
                        />
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="replica-swatch-add-btn"
                    disabled={workingPalette.length >= 32}
                    onClick={() => {
                      const newIdx = workingPalette.length;
                      addSwatch();
                      openColorPicker(newIdx);
                    }}
                    aria-label="Add swatch"
                  >
                    <Plus size={18} strokeWidth={2.2} />
                  </button>

                  {/* Swatch Callout Popover (ditherforgeadvancedcolorpalette2.webp) */}
                  {(activeSwatchIndex !== null || isClosingPopover) && (
                    <SwatchColorPickerPopover
                      activeSwatchIndex={
                        activeSwatchIndex !== null && activeSwatchIndex < workingPalette.length
                          ? activeSwatchIndex
                          : Math.max(0, workingPalette.length - 1)
                      }
                      workingPalette={workingPalette}
                      popoverLeftOffset={popoverLeftOffset}
                      arrowLeftOffset={arrowLeftOffset}
                      popoverRef={popoverRef}
                      isClosing={isClosingPopover}
                      isOpening={isOpeningPopover}
                      onUpdateColor={commitDebouncedSwatchColor}
                      onAddLighter={handleAddLighterSwatch}
                      onAddDarker={handleAddDarkerSwatch}
                      onDelete={handleDeleteCurrentSwatch}
                      sliderPointerProps={sliderPointerProps}
                    />
                  )}
                </div>

                {/* 3. From Image Row */}
                <div className="replica-subheading-block">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span className="replica-subheading-title">From Image</span>
                    {uiSkin === 'terminal' && (
                      <Tooltip text="Open ColourForge Palette Studio (or triple-click Colour Palette header)" side="left">
                        <button
                          type="button"
                          onClick={() => setIsColourForgeOpen(true)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            boxShadow: 'none',
                            padding: 0,
                            margin: 0,
                            color: 'var(--text-main)',
                            fontFamily: 'inherit',
                            fontSize: '12px',
                            lineHeight: 1.2,
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            textDecorationColor: 'var(--border-color)',
                            textUnderlineOffset: '3px',
                          }}
                        >
                          ColourForge
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  <div className="replica-btn-grid-2">
                    <button
                      type="button"
                      className="replica-btn-2"
                      disabled={!hasImage || !sourceImageData || isExtractingPalette}
                      onClick={handleExtractMedianCut}
                    >
                      Median Cut
                    </button>
                    <button
                      type="button"
                      className="replica-btn-2"
                      disabled={!hasImage || !sourceImageData || isExtractingPalette}
                      onClick={handleExtractKMeans}
                    >
                      K-Means
                    </button>
                  </div>
                </div>

                {/* 4. Palette Depth Row — hidden when algorithm does not use palettes or palette has <= 2 colors */}
                {currentAlgo.features?.supportsColorPalettes !== false && workingPalette.length > 2 && (
                <div className="replica-subheading-block replica-depth-block">
                  <span className="replica-subheading-title">Palette Depth</span>
                  <div className="replica-depth-row">
                    <input
                      type="range"
                      className="replica-depth-slider"
                      min="2"
                      max={Math.min(32, workingPalette.length)}
                      step="1"
                      disabled={workingPalette.length <= 2}
                      value={paletteDepth}
                      style={{
                        '--slider-fill': `${
                          Math.min(32, workingPalette.length) <= 2
                            ? 0
                            : ((paletteDepth - 2) / (Math.min(32, workingPalette.length) - 2)) * 100
                        }%`
                      } as React.CSSProperties}
                      {...sliderPointerProps}
                      onChange={(e) => setPaletteDepth(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      className="replica-depth-badge"
                      min="2"
                      max={Math.min(32, workingPalette.length)}
                      step="1"
                      disabled={workingPalette.length <= 2}
                      value={paletteDepth}
                      onChange={(e) => setPaletteDepth(parseInt(e.target.value, 10) || 2)}
                    />
                  </div>
                </div>
                )}

                {/* 5. Misc. Row with Palette options Dropdown */}
                <div className="replica-row" style={{ position: 'relative', zIndex: (isMiscOpen || isMiscClosing) ? 100 : 9 }}>
                  <span className="replica-label">Misc.</span>
                  <div className="replica-dropdown-wrapper" ref={miscWrapperRef}>
                    <div className={`replica-picker-box ${isMiscOpen ? 'open' : ''}`}>
                      <button
                        type="button"
                        className="replica-picker-trigger"
                        onClick={() => {
                          if (isMiscOpen) {
                            closeMiscDropdown();
                          } else {
                            openMiscDropdown();
                          }
                        }}
                      >
                        <span className="replica-picker-text">{activeMiscOption}</span>
                      </button>
                      <div className="replica-segmented-stepper">
                        <button
                          type="button"
                          className="replica-stepper-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMiscOption((prev) => (prev === 'Inverse Palette' ? 'Flip Palette' : 'Inverse Palette'));
                          }}
                          aria-label="Previous Option"
                        >
                          <ChevronLeft size={13} strokeWidth={2.4} />
                        </button>
                        <div className="replica-stepper-divider" />
                        <button
                          type="button"
                          className="replica-stepper-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMiscOption((prev) => (prev === 'Inverse Palette' ? 'Flip Palette' : 'Inverse Palette'));
                          }}
                          aria-label="Next Option"
                        >
                          <ChevronRight size={13} strokeWidth={2.4} />
                        </button>
                      </div>
                    </div>

                    {/* Palette options Dropdown Panel (ditherforgeadvancedcolorpalette2.webp) */}
                    {(isMiscOpen || isMiscClosing) && (
                      <div
                        className={`palette-options-card ${isMiscClosing ? 'closing' : ''}`}
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <div
                          className="palette-options-header"
                          onClick={() => closeMiscDropdown()}
                        >
                          <span className="palette-options-title">Palette options</span>
                          <ChevronDown size={16} strokeWidth={2.2} className="palette-options-chevron" />
                        </div>
                        <div className="palette-options-box">
                          <div
                            className="palette-option-row"
                            onClick={() => {
                              invertPalette();
                            }}
                          >
                            <span className="palette-option-label">Inverse Palette</span>
                            <div className={`palette-options-checkbox ${isPaletteInverted ? 'checked' : ''}`} />
                          </div>
                          <div className="palette-options-divider" />
                          <div
                            className="palette-option-row"
                            onClick={() => {
                              flipPalette();
                            }}
                          >
                            <span className="palette-option-label">Flip Palette</span>
                            <div className={`palette-options-checkbox ${isPaletteFlipped ? 'checked' : ''}`} />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* 6. Bottom Row: Import, Save, Export, Reset */}
                <div className="replica-btn-grid-3">
                  <input
                    type="file"
                    ref={paletteFileInputRef}
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={handleImportPalette}
                  />
                  <button
                    type="button"
                    className="replica-btn-3 btn-import"
                    onClick={() => paletteFileInputRef.current?.click()}
                  >
                    Import
                  </button>
                  <button
                    type="button"
                    className="replica-btn-3"
                    onClick={() => {
                      setNewPaletteName(`Custom Palette ${savedPalettes.length + 1}`);
                      setIsSavePaletteModalOpen(true);
                    }}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="replica-btn-3 btn-export"
                    onClick={handleExportPalette}
                  >
                    Export
                  </button>
                </div>



                {/* Custom In-App Popup Modal for Saving Palettes */}
                {isSavePaletteModalOpen && (
                  <div className="modal-backdrop" onClick={() => setIsSavePaletteModalOpen(false)}>
                    <div
                      className="modal-dialog custom-popup-dialog"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="modal-header">
                        <span className="section-title-text" style={{ color: 'var(--text-main)' }}>SAVE CUSTOM PALETTE</span>
                      </div>
                      <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <label style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Palette Name</label>
                        <input
                          type="text"
                          className="export-input"
                          value={newPaletteName}
                          autoFocus
                          onChange={(e) => setNewPaletteName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newPaletteName.trim()) {
                              saveCurrentPaletteLocally(newPaletteName.trim());
                              setIsSavePaletteModalOpen(false);
                            } else if (e.key === 'Escape') {
                              setIsSavePaletteModalOpen(false);
                            }
                          }}
                        />
                      </div>
                      <div className="modal-footer">
                        <button
                          type="button"
                          className="btn-default"
                          onClick={() => setIsSavePaletteModalOpen(false)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ width: 'auto', padding: '0 16px', height: '32px' }}
                          onClick={() => {
                            if (newPaletteName.trim()) {
                              saveCurrentPaletteLocally(newPaletteName.trim());
                              setIsSavePaletteModalOpen(false);
                            }
                          }}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. EFFECTS STACK SECTION */}
          <div className="section-block" data-df-section="effects-stack">
            <div
              className="section-header"
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                resetEffects();
                addToast('Effects stack reset to default', 'info');
              }}
            >
              {uiSkin === 'terminal' ? (
                <Tooltip text="Double-click or right-click to reset effects stack" side="bottom">
                  <span className="section-title-text">Effects Stack</span>
                </Tooltip>
              ) : (
                <span className="section-title-text">Effects Stack</span>
              )}
              <Tooltip text="Reset effects stack" side="bottom">
              <button
                type="button"
                className="card-reset-icon-btn"
                aria-label="Reset effects stack"
                onClick={() => resetEffects()}
              >
                <RotateCcw size={17} strokeWidth={2.2} />
              </button>
              </Tooltip>
            </div>

            {!collapsedSections.effects && (
              <div className="effects-categories-container">
                <div className="effects-search-wrap">
                  <Search size={13} className="effects-search-icon" />
                  <input
                    type="text"
                    className="effects-search-input"
                    placeholder="Filter effects..."
                    value={effectSearchQuery}
                    onChange={(e) => setEffectSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && effectSearchQuery) {
                        e.stopPropagation();
                        setEffectSearchQuery('');
                      }
                    }}
                    aria-label="Filter effects"
                  />
                  {effectSearchQuery && (
                    <button
                      type="button"
                      className="effects-search-clear"
                      onClick={() => setEffectSearchQuery('')}
                      aria-label="Clear effects filter"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                {EFFECT_CATEGORY_DEFS.map((catDef) => {
                  const catEffects = filteredEffectsByCategory.byCategory[catDef.id] || [];
                  if (catEffects.length === 0) return null;
                  const isCatCollapsed = effectQuery ? false : Boolean(collapsedCategories[catDef.id]);
                  const activeCount = catEffects.filter((e) => {
                    const inversePairId = e.id === 'glow' ? 'inverse_glow' : e.id === 'vignette' ? 'inverse_vignette' : null;
                    const inversePairEff = inversePairId ? effects.find((x) => x.id === inversePairId) : null;
                    return e.enabled || Boolean(inversePairEff?.enabled);
                  }).length;

                  return (
                    <div key={catDef.id} className={`effects-category-accordion ${isCatCollapsed ? 'is-collapsed' : ''}`}>
                      <div
                        className={`effects-category-header ${isCatCollapsed ? 'is-collapsed' : ''}`}
                        onClick={() => toggleCategory(catDef.id)}
                      >
                        <div className="effects-category-title-group">
                          <ChevronDown
                            size={13}
                            strokeWidth={2.2}
                            className="effects-category-chevron"
                          />
                          <span className="effects-category-title">{catDef.label}</span>
                        </div>
                        {activeCount > 0 ? (
                          <span
                            className="effects-category-badge"
                            aria-label={`${activeCount} active effect${activeCount > 1 ? 's' : ''}`}
                          >
                            {activeCount}
                          </span>
                        ) : null}
                      </div>

                      {!isCatCollapsed && (
                        <div className="effects-category-body">
                          {catEffects.map((eff, index) => {
                            const isExpanded = expandedEffectId === eff.id;
                            const inversePairId = eff.id === 'glow' ? 'inverse_glow' : eff.id === 'vignette' ? 'inverse_vignette' : null;
                            const inversePairEff = inversePairId ? effects.find((e) => e.id === inversePairId) : null;
                            const isInverseActive = Boolean(inversePairEff?.enabled);
                            const activeEff = isInverseActive && inversePairEff ? inversePairEff : eff;
                            const isRowEnabled = eff.enabled || isInverseActive;

                            const desc = getEffectDescriptor(eff.type || eff.id);
                            const meta = desc || AVAILABLE_EFFECT_TYPES.find((m: any) => m.id === (eff.type || eff.id));
                            const defaultParams: Record<string, any> = meta ? (meta.defaultParams as any) : {};
                            const paramsMeta = getEffectParamsMeta(desc);

                            const displayName = desc?.name || eff.name || eff.id;
                            const inverseName = eff.id === 'glow' ? 'Inverse Glow' : eff.id === 'vignette' ? 'Inverse Vignette' : 'Inverse';

                            return (
                              <div key={eff.id} className="replica-effect-item">
                                <div
                                  className="replica-effect-header-row"
                                  onClick={() => setExpandedEffectId(isExpanded ? null : eff.id)}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <ChevronDown
                                      size={14}
                                      strokeWidth={2.2}
                                      style={{
                                        transform: isExpanded ? 'rotate(0deg)' : 'rotate(-90deg)',
                                        transition: 'transform 140ms ease',
                                        color: 'var(--text-secondary)'
                                      }}
                                    />
                                    <span className="replica-effect-title">{displayName}</span>
                                  </div>
                                  <button
                                    type="button"
                                    className={`toggle-square-btn ${isRowEnabled ? 'enabled' : ''}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (isInverseActive && inversePairEff) {
                                        toggleEffectEnabled(inversePairEff.id);
                                      } else {
                                        toggleEffectEnabled(eff.id);
                                      }
                                    }}
                                    aria-label={`Toggle ${displayName}`}
                                  >
                                    <span className={`toggle-square ${isRowEnabled ? 'enabled' : ''}`} />
                                  </button>
                                </div>

                                {isExpanded && (
                                  <div className="replica-effect-params-card">
                                    {/* Opacity Slider */}
                                    <div className="slider-control-block">
                                      <div className="slider-label-above">
                                        <Tooltip text="Effect Opacity (0 to 100%). Double-click to reset.">
                                          <span
                                            onDoubleClick={() => {
                                              setEffectOpacity(eff.id, 1.0);
                                              if (inversePairEff) setEffectOpacity(inversePairEff.id, 1.0);
                                            }}
                                            style={{ cursor: 'pointer' }}
                                          >
                                            Opacity
                                          </span>
                                        </Tooltip>
                                      </div>
                                      <div className="slider-track-input-row">
                                        <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                                          <SmoothSlider
                                            className="control-slider"
                                            min={0}
                                            max={1}
                                            step={0.01}
                                            value={activeEff.opacity !== undefined ? activeEff.opacity : 1.0}
                                            style={getSliderFill(activeEff.opacity !== undefined ? activeEff.opacity : 1.0, 0, 1)}
                                            {...sliderPointerProps}
                                            onDoubleClick={() => {
                                              setEffectOpacity(eff.id, 1.0);
                                              if (inversePairEff) setEffectOpacity(inversePairEff.id, 1.0);
                                            }}
                                            onChange={(e) => {
                                              const val = Number(e.target.value);
                                              setEffectOpacity(eff.id, val);
                                              if (inversePairEff) setEffectOpacity(inversePairEff.id, val);
                                            }}
                                          />
                                        </Tooltip>
                                        <RollingNumberInput
                                          className="control-num-input"
                                          min={0}
                                          max={100}
                                          step={1}
                                          value={Math.round((activeEff.opacity !== undefined ? activeEff.opacity : 1.0) * 100)}
                                          onChange={(e) => {
                                            const raw = parseFloat(e.target.value);
                                            if (!isNaN(raw)) {
                                              const val = Math.max(0, Math.min(100, raw)) / 100;
                                              setEffectOpacity(eff.id, val);
                                              if (inversePairEff) setEffectOpacity(inversePairEff.id, val);
                                            }
                                          }}
                                        />
                                      </div>
                                    </div>

                                    {/* Blend Mode Dropdown */}
                                    <div className="picker-row" style={{ marginTop: '2px', marginBottom: '6px', gap: '4px' }}>
                                      <span className="picker-label">Blend Mode</span>
                                      <Dropdown
                                        width="100%"
                                        previewOnHover
                                        value={activeEff.blendMode || 'normal'}
                                        onChange={(val) => {
                                          const mode = val as BlendMode;
                                          setEffectBlendMode(eff.id, mode);
                                          if (inversePairEff) setEffectBlendMode(inversePairEff.id, mode);
                                        }}
                                        items={[
                                          { id: 'normal', label: 'Normal' },
                                          { id: 'screen', label: 'Screen' },
                                          { id: 'multiply', label: 'Multiply' },
                                          { id: 'overlay', label: 'Overlay' },
                                          { id: 'soft-light', label: 'Soft Light' },
                                          { id: 'add', label: 'Add' }
                                        ]}
                                      />
                                    </div>

                                    {/* Dynamic Parameters */}
                                    {paramsMeta && paramsMeta.length > 0 ? (
                                      paramsMeta.map((p) => {
                                        const val = activeEff.params[p.id] !== undefined ? activeEff.params[p.id] : p.defaultValue;
                                        if (p.type === 'select' && p.options) {
                                          return (
                                            <div key={p.id} className="picker-row" style={{ marginTop: '2px', marginBottom: '6px', gap: '4px' }}>
                                              <span className="picker-label">{p.label}</span>
                                              <Dropdown
                                                width="100%"
                                                previewOnHover
                                                value={String(val)}
                                                onChange={(nextVal) => {
                                                  updateEffectParam(eff.id, p.id, nextVal);
                                                  if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, nextVal);
                                                }}
                                                items={(p.options || []).map((opt) => ({
                                                  id: String(opt.value),
                                                  label: opt.label
                                                }))}
                                              />
                                            </div>
                                          );
                                        }
                                        if (p.type === 'boolean') {
                                          return (
                                            <div key={p.id} className="serpentine-row param-toggle-row">
                                              <button
                                                type="button"
                                                id={`toggle-${eff.id}-${p.id}`}
                                                className={`toggle-square-btn ${Boolean(val) ? 'enabled' : ''}`}
                                                onClick={() => {
                                                  const nextVal = !Boolean(val);
                                                  updateEffectParam(eff.id, p.id, nextVal);
                                                  if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, nextVal);
                                                }}
                                                aria-label={`Toggle ${p.label}`}
                                              >
                                                <span className={`toggle-square ${Boolean(val) ? 'enabled' : ''}`} />
                                              </button>
                                              <label
                                                htmlFor={`toggle-${eff.id}-${p.id}`}
                                                className="serpentine-label"
                                                style={{ cursor: 'pointer' }}
                                                onClick={() => {
                                                  const nextVal = !Boolean(val);
                                                  updateEffectParam(eff.id, p.id, nextVal);
                                                  if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, nextVal);
                                                }}
                                              >
                                                {p.label}
                                              </label>
                                            </div>
                                          );
                                        }
                                        if (p.type === 'color') {
                                          return (
                                            <div key={p.id} className="color-control-block">
                                              <div className="slider-label-above">
                                                <Tooltip text={`${p.label}. Double-click to reset.`}>
                                                  <span
                                                    onDoubleClick={() => {
                                                      const def = p.defaultValue || '#ff5a3c';
                                                      updateEffectParam(eff.id, p.id, def);
                                                      if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, def);
                                                    }}
                                                    style={{ cursor: 'pointer' }}
                                                  >
                                                    {p.label}
                                                  </span>
                                                </Tooltip>
                                              </div>
                                              <ColorPicker
                                                id={`effect-color-${eff.id}-${p.id}`}
                                                value={typeof val === 'string' && val.startsWith('#') ? val : (p.defaultValue || '#ff5a3c')}
                                                defaultValue={p.defaultValue}
                                                onChange={(newHex) => {
                                                  updateEffectParam(eff.id, p.id, newHex);
                                                  if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, newHex);
                                                }}
                                              />
                                            </div>
                                          );
                                        }
                                        // Number / Range
                                        const min = p.min !== undefined ? p.min : 0;
                                        const max = p.max !== undefined ? p.max : 1;
                                        const step = p.step !== undefined ? p.step : 0.05;
                                        const numVal = typeof val === 'number' ? val : (p.defaultValue ?? min);
                                        const decimals = step < 0.1 ? 2 : (step < 1 ? 1 : 0);
                                        const displayVal = Number.isInteger(numVal) ? numVal.toString() : parseFloat(numVal.toFixed(decimals)).toString();

                                        return (
                                          <div key={p.id} className="slider-control-block">
                                            <div className="slider-label-above">
                                              <Tooltip text={`${p.label} (${min} to ${max})${p.unit ? ' ' + p.unit : ''}. Double-click to reset.`}>
                                                <span
                                                  onDoubleClick={() => {
                                                    const def = p.defaultValue ?? min;
                                                    updateEffectParam(eff.id, p.id, def);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, def);
                                                  }}
                                                  style={{ cursor: 'pointer' }}
                                                >
                                                  {p.label}
                                                </span>
                                              </Tooltip>
                                            </div>
                                            <div className="slider-track-input-row">
                                              <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                                                <SmoothSlider
                                                  className="control-slider"
                                                  min={min}
                                                  max={max}
                                                  step={step}
                                                  value={numVal}
                                                  style={getSliderFill(numVal, min, max)}
                                                  {...sliderPointerProps}
                                                  onDoubleClick={() => {
                                                    const def = p.defaultValue ?? min;
                                                    updateEffectParam(eff.id, p.id, def);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, def);
                                                  }}
                                                  onChange={(e) => {
                                                    const nextVal = Number(e.target.value);
                                                    updateEffectParam(eff.id, p.id, nextVal);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, nextVal);
                                                  }}
                                                />
                                              </Tooltip>
                                              <RollingNumberInput
                                                className="control-num-input"
                                                min={min}
                                                max={max}
                                                step={step}
                                                value={displayVal}
                                                onChange={(e) => {
                                                  const raw = parseFloat(e.target.value);
                                                  if (!isNaN(raw)) {
                                                    const clamped = Math.max(min, Math.min(max, raw));
                                                    updateEffectParam(eff.id, p.id, clamped);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, p.id, clamped);
                                                  }
                                                }}
                                              />
                                            </div>
                                          </div>
                                        );
                                      })
                                    ) : (
                                      // Fallback to defaultParams iteration
                                      Object.keys(defaultParams).map((key) => {
                                        const val = activeEff.params[key] !== undefined ? activeEff.params[key] : defaultParams[key];
                                        if (key === 'shape' && typeof defaultParams[key] === 'string') {
                                          return (
                                            <div key={key} className="picker-row" style={{ marginTop: '2px', marginBottom: '6px', gap: '4px' }}>
                                              <span className="picker-label">Shape</span>
                                              <Dropdown
                                                width="100%"
                                                previewOnHover
                                                value={String(val)}
                                                onChange={(nextVal) => {
                                                  updateEffectParam(activeEff.id, 'shape', nextVal);
                                                }}
                                                items={[
                                                  { id: 'circle', label: 'Circle' },
                                                  { id: 'diamond', label: 'Diamond' }
                                                ]}
                                              />
                                            </div>
                                          );
                                        }
                                        let min = 0; let max = 1; let step = 0.05;
                                        if (key === 'quality' || key === 'blackPoint' || key === 'whitePoint' || key === 'softness') {
                                          min = 0; max = 1; step = 0.05;
                                        } else if (key === 'intensity') {
                                          min = 0; max = 2; step = 0.05;
                                        } else if (key === 'radius') {
                                          min = 1; max = 24; step = 1;
                                        } else if (key === 'dotSize' || key === 'thickness' || key === 'blockSize') {
                                          min = 1; max = 20; step = 1;
                                        } else if (key === 'angle') {
                                          min = 0; max = 360; step = 1;
                                        } else if (key === 'offsetX' || key === 'offsetY') {
                                          min = 0; max = 20; step = 1;
                                        } else if (key === 'gamma') {
                                          min = 0.1; max = 3.0; step = 0.05;
                                        } else if (key === 'amount') {
                                          min = -1.0; max = 1.0; step = 0.05;
                                        }
                                        const numVal = typeof val === 'number' ? val : defaultParams[key];
                                        const labelText = key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
                                        const decimals = step < 0.1 ? 2 : (step < 1 ? 1 : 0);
                                        const displayVal = typeof numVal === 'number'
                                          ? (Number.isInteger(numVal) ? numVal.toString() : parseFloat(numVal.toFixed(decimals)).toString())
                                          : String(val);

                                        return (
                                          <div key={key} className="slider-control-block">
                                            <div className="slider-label-above">
                                              <Tooltip text={`${labelText} (${min} to ${max}). Double-click to reset.`}>
                                                <span
                                                  onDoubleClick={() => {
                                                    updateEffectParam(eff.id, key, defaultParams[key]);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, key, defaultParams[key]);
                                                  }}
                                                  style={{ cursor: 'pointer' }}
                                                >
                                                  {labelText}
                                                </span>
                                              </Tooltip>
                                            </div>
                                            <div className="slider-track-input-row">
                                              <Tooltip text="Double-click to reset to default" style={{ flex: 1, minWidth: 0, display: 'flex' }}>
                                                <SmoothSlider
                                                  className="control-slider"
                                                  min={min}
                                                  max={max}
                                                  step={step}
                                                  value={numVal}
                                                  style={getSliderFill(numVal, min, max)}
                                                  {...sliderPointerProps}
                                                  onDoubleClick={() => {
                                                    updateEffectParam(eff.id, key, defaultParams[key]);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, key, defaultParams[key]);
                                                  }}
                                                  onChange={(e) => {
                                                    const nextVal = Number(e.target.value);
                                                    updateEffectParam(eff.id, key, nextVal);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, key, nextVal);
                                                  }}
                                                />
                                              </Tooltip>
                                              <RollingNumberInput
                                                className="control-num-input"
                                                min={min}
                                                max={max}
                                                step={step}
                                                value={displayVal}
                                                onChange={(e) => {
                                                  const raw = parseFloat(e.target.value);
                                                  if (!isNaN(raw)) {
                                                    const clamped = Math.max(min, Math.min(max, raw));
                                                    updateEffectParam(eff.id, key, clamped);
                                                    if (inversePairEff) updateEffectParam(inversePairEff.id, key, clamped);
                                                  }
                                                }}
                                              />
                                            </div>
                                          </div>
                                        );
                                      })
                                    )}

                                    {/* Inverse Subtoggle for glow & vignette */}
                                    {inversePairEff && (
                                      <div className="serpentine-row param-toggle-row">
                                        <button
                                          type="button"
                                          className={`toggle-square-btn ${isInverseActive ? 'enabled' : ''}`}
                                          onClick={() => {
                                            if (isInverseActive) {
                                              toggleEffectEnabled(inversePairEff.id);
                                              if (!eff.enabled) toggleEffectEnabled(eff.id);
                                            } else {
                                              if (eff.enabled) toggleEffectEnabled(eff.id);
                                              toggleEffectEnabled(inversePairEff.id);
                                            }
                                          }}
                                          aria-label={`Toggle ${inverseName}`}
                                        >
                                          <span className={`toggle-square ${isInverseActive ? 'enabled' : ''}`} />
                                        </button>
                                        <label
                                          className="serpentine-label"
                                          style={{ cursor: 'pointer' }}
                                          onClick={() => {
                                            if (isInverseActive) {
                                              toggleEffectEnabled(inversePairEff.id);
                                              if (!eff.enabled) toggleEffectEnabled(eff.id);
                                            } else {
                                              if (eff.enabled) toggleEffectEnabled(eff.id);
                                              toggleEffectEnabled(inversePairEff.id);
                                            }
                                          }}
                                        >
                                          {inverseName}
                                        </label>
                                      </div>
                                    )}
                                  </div>
                                )}

                                {index < catEffects.length - 1 && (
                                  <div className="replica-effect-divider" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {effectQuery && filteredEffectsByCategory.total === 0 && (
                  <div className="effects-search-empty" role="status">
                    <span className="effects-search-empty-title">No effects match</span>
                    <span className="effects-search-empty-query">"{effectSearchQuery.trim()}"</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 5. PRESETS SECTION */}
          <div className="section-block" data-df-section="presets">
            <div 
              className="section-header section-header-clickable presets-header-row"
              onClick={() => toggleSection('presets')}
            >
              {uiSkin === 'terminal' ? (
                <Tooltip text="Click to toggle presets" side="bottom">
                  <span className="section-title-text presets-header-title">Presets</span>
                </Tooltip>
              ) : (
                <span className="section-title-text presets-header-title">Presets</span>
              )}
              <ChevronDown
                size={18}
                strokeWidth={2.2}
                className="presets-header-chevron"
                style={{
                  transform: collapsedSections.presets ? 'rotate(-90deg)' : 'rotate(0deg)',
                  transition: 'transform 150ms ease'
                }}
              />
            </div>

            {!collapsedSections.presets && (
              <div className="replica-presets-card">
                {userPresets.length === 0 ? (
                  <>
                    <div className="replica-presets-empty">No Saved Presets.</div>
                    <button
                      type="button"
                      className="replica-preset-create-btn"
                      onClick={() => {
                        setNewPresetName('');
                        setIsCreatePresetModalOpen(true);
                      }}
                    >
                      Create
                    </button>
                  </>
                ) : (
                  <>
                    <div className="replica-presets-list">
                      {userPresets.map((preset) => (
                        <div
                          key={preset.id}
                          className="replica-preset-item"
                          onClick={() => {
                            if (!preset) return;
                            const isPresetAscii = preset.renderMode === 'ascii' || (typeof preset.algorithmId === 'string' && preset.algorithmId.startsWith('ascii-'));
                            if (isPresetAscii) {
                              const asciiAlgo = (preset.algorithmId && preset.algorithmId.startsWith('ascii-')) ? (preset.algorithmId as AsciiAlgorithmId) : 'ascii-classic-ramp';
                              setRenderMode('ascii');
                              setAlgorithmId(asciiAlgo);
                              patchAsciiSettings({
                                ...DEFAULT_ASCII_SETTINGS,
                                ...(preset.asciiSettings || {}),
                                algorithmId: asciiAlgo
                              });
                            } else {
                              setRenderMode('dither');
                              if (preset.algorithmId) {
                                setAlgorithmId(preset.algorithmId);
                              }
                            }
                            if (preset.paletteId) setActivePaletteId(preset.paletteId);
                            if (preset.palette && Array.isArray(preset.palette) && preset.palette.length > 0) {
                              useAppStore.setState({ workingPalette: preset.palette.map((c: any) => [...c]) });
                            }
                            if (preset.brightness !== undefined) setBrightness(preset.brightness * 100);
                            if (preset.contrast !== undefined) setContrast(preset.contrast * 100);
                            if (preset.saturation !== undefined) setSaturation(preset.saturation * 100);
                            if (preset.hue !== undefined) setHue(preset.hue);
                            if (preset.gamma !== undefined) setGamma(preset.gamma);
                            if (preset.depth !== undefined) setDepth(preset.depth);
                            
                            if (preset.threshold !== undefined) updateCurrentAlgoParam('threshold', preset.threshold);
                            if (preset.scale !== undefined) updateCurrentAlgoParam('scale', preset.scale);
                            if (preset.diffusionStrength !== undefined) updateCurrentAlgoParam('diffusionStrength', preset.diffusionStrength);
                            if (preset.serpentine !== undefined) updateCurrentAlgoParam('serpentine', preset.serpentine);
                            const currentEffects = useAppStore.getState().effects;
                            const presetEffects = Array.isArray(preset.effects) ? preset.effects : [];
                            const mergedEffects = mergePresetEffects(
                              currentEffects,
                              presetEffects,
                              getAllEffects()
                            );
                            useAppStore.setState({ effects: mergedEffects });
                          }}
                          aria-label={`Apply preset: ${preset.name}`}
                        >
                          <span className="replica-preset-name">{preset.name}</span>
                          <Tooltip text="Delete preset" side="left">
                          <button
                            type="button"
                            className="replica-preset-delete-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              const updated = userPresets.filter((p) => p.id !== preset.id);
                              saveUserPresetsV2(updated);
                              setUserPresets(updated);
                            }}
                            aria-label={`Delete preset ${preset.name}`}
                          >
                            <X size={14} strokeWidth={2.2} />
                          </button>
                          </Tooltip>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="replica-preset-create-btn"
                      onClick={() => {
                        setNewPresetName('');
                        setIsCreatePresetModalOpen(true);
                      }}
                    >
                      Create
                    </button>
                  </>
                )}
              </div>
            )}

            {/* CREATE PRESET POPUP MODAL */}
            {isCreatePresetModalOpen && (
              <div 
                className="preset-popup-backdrop"
                onClick={() => setIsCreatePresetModalOpen(false)}
              >
                <div 
                  className="preset-popup-dialog"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="text"
                    autoFocus
                    className="preset-popup-input"
                    placeholder="Name"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = newPresetName.trim();
                        if (!trimmed) return;
                        const newPreset: PresetV2 = {
                          version: 2,
                          id: `user_${Date.now()}`,
                          name: trimmed,
                          renderMode: algorithmId.startsWith('ascii-') ? 'ascii' : 'dither',
                          asciiSettings: {
                            ...asciiSettings,
                            injectedChars: asciiSettings.injectedChars.slice(),
                            algoParams: { ...asciiSettings.algoParams },
                            asciiEffects: asciiSettings.asciiEffects.map((e) => ({ ...e, params: { ...e.params } }))
                          },
                          algorithmId,
                          paletteId: activePaletteId,
                          brightness: brightness / 100,
                          contrast: contrast / 100,
                          saturation: saturation / 100,
                          hue,
                          gamma,
                          depth,
                          threshold: currentParams?.threshold,
                          scale: currentParams?.scale,
                          diffusionStrength: currentParams?.diffusionStrength,
                          serpentine: currentParams?.serpentine,
                          effects: effects.map((e) => ({
                            id: e.type || e.id,
                            enabled: Boolean(e.enabled),
                            params: { ...e.params },
                            opacity: e.opacity !== undefined ? e.opacity : 1.0,
                            blendMode: e.blendMode || 'normal'
                          })),
                          palette: [...workingPalette]
                        };
                        const updated = [...userPresets, newPreset];
                        saveUserPresetsV2(updated);
                        setUserPresets(updated);
                        setNewPresetName('');
                        setIsCreatePresetModalOpen(false);
                      } else if (e.key === 'Escape') {
                        setIsCreatePresetModalOpen(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="preset-popup-btn"
                    disabled={!newPresetName.trim()}
                    onClick={() => {
                      const trimmed = newPresetName.trim();
                      if (!trimmed) return;
                      const newPreset: PresetV2 = {
                        version: 2,
                        id: `user_${Date.now()}`,
                        name: trimmed,
                        renderMode: algorithmId.startsWith('ascii-') ? 'ascii' : 'dither',
                        asciiSettings: {
                          ...asciiSettings,
                          injectedChars: asciiSettings.injectedChars.slice(),
                          algoParams: { ...asciiSettings.algoParams },
                          asciiEffects: asciiSettings.asciiEffects.map((e) => ({ ...e, params: { ...e.params } }))
                        },
                        algorithmId,
                        paletteId: activePaletteId,
                        brightness: brightness / 100,
                        contrast: contrast / 100,
                        saturation: saturation / 100,
                        hue,
                        gamma,
                        depth,
                        threshold: currentParams?.threshold,
                        scale: currentParams?.scale,
                        diffusionStrength: currentParams?.diffusionStrength,
                        serpentine: currentParams?.serpentine,
                        effects: effects.map((e) => ({
                          id: e.type || e.id,
                          enabled: Boolean(e.enabled),
                          params: { ...e.params },
                          opacity: e.opacity !== undefined ? e.opacity : 1.0,
                          blendMode: e.blendMode || 'normal'
                        })),
                        palette: [...workingPalette]
                      };
                      const updated = [...userPresets, newPreset];
                      saveUserPresetsV2(updated);
                      setUserPresets(updated);
                      setNewPresetName('');
                      setIsCreatePresetModalOpen(false);
                    }}
                  >
                    Create
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
      </div>
      <div className="sidebar-scroll-blur-band top b1" aria-hidden="true" />
      <div className="sidebar-scroll-blur-band top b2" aria-hidden="true" />
      <div className="sidebar-scroll-blur-band bottom b1" aria-hidden="true" />
      <div className="sidebar-scroll-blur-band bottom b2" aria-hidden="true" />
      </div>
      <ColourForgeModal isOpen={isColourForgeOpen} onClose={() => setIsColourForgeOpen(false)} />
    </aside>
  );
};
