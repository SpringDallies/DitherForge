import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../../state/useAppStore';
import { getStoredSettings } from './SettingsDialog';
import { ColorPicker } from '../common/ColorPicker';
import { Dropdown } from '../common/Dropdown';
import { TerminalWindow } from '../common/TerminalWindow';
import { Tooltip } from '../common/Tooltip';
import { ActionGlyphSvg } from '../algorithms/ShapeShifterIcons';
// @ts-ignore
import { BUILTIN_PALETTES } from '../../dither-engine/palettes.js';
import { CUSTOM_BUILTIN_PALETTES } from '../../utils/customPalettes';
import {
  Palette,
  X,
  Plus,
  Lock,
  Unlock,
  ArrowUpDown,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Download,
  Upload,
  Image as ImageIcon,
  Save,
  Shuffle,
  Check,
} from 'lucide-react';
import {
  paletteToSwatches,
  swatchesToPalette,
  rgbToHex,
  hexToRgb,
  generateHarmonySwatches,
  equalizePaletteLightness,
  generateOklchRamp,
  randomizeSwatchesForge,
  sortSwatchesForge,
  sampleSwatchesFromBuffer,
  adjustPaletteVibranceContrast,
  autoBuildPaletteForge,
  exportGradient4kPng,
  type ColourForgeSwatch,
  type ColorHarmonyMode,
  type ColourForgeAutoPreset,
} from '../../utils/colourForge';

interface ColourForgeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type SourceTab = 'presets' | 'image' | 'custom';

const AUTO_PRESETS: Array<{ id: ColourForgeAutoPreset; label: string }> = [
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'high_contrast', label: 'High Contrast' },
  { id: 'retro', label: 'Retro' },
  { id: 'custom', label: 'Custom' },
];

const HARMONY_MODES: Array<{ id: ColorHarmonyMode; label: string }> = [
  { id: 'analogous', label: 'Analogous' },
  { id: 'complementary', label: 'Complementary' },
  { id: 'split_complementary', label: 'Split-Comp' },
  { id: 'triadic', label: 'Triadic' },
  { id: 'tetradic', label: 'Tetradic' },
];

export const ColourForgeModal: React.FC<ColourForgeModalProps> = ({ isOpen, onClose }) => {
  const activePaletteId = useAppStore((state) => state.activePaletteId);
  const savedPalettes = useAppStore((state) => state.savedPalettes);
  const sourceImageData = useAppStore((state) => state.sourceImageData);
  const saveCurrentPaletteLocally = useAppStore((state) => state.saveCurrentPaletteLocally);
  const setIsDraggingSlider = useAppStore((state) => state.setIsDraggingSlider);
  const addToast = useAppStore((state) => state.addToast);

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

  const [activeTab, setActiveTab] = useState<SourceTab>('presets');
  const [swatches, setSwatches] = useState<ColourForgeSwatch[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [activeDrag, setActiveDrag] = useState<{
    index: number;
    width: number;
    height: number;
    hex: string;
    initX: number;
    initY: number;
  } | null>(null);
  const dragSessionRef = useRef<{
    index: number;
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    hex: string;
    moved: boolean;
    lastX: number;
    scale: number;
    scaleVel: number;
    tilt: number;
    tiltVel: number;
    rafId: number | null;
  } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const flipRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const slotRectsRef = useRef<DOMRect[]>([]);
  const swatchGridRef = useRef<HTMLDivElement | null>(null);
  const terminalSwatchGridRef = useRef<HTMLDivElement | null>(null);

  const [vibrance, setVibrance] = useState<number>(0);
  const [contrast, setContrast] = useState<number>(0);
  const [colorCount, setColorCount] = useState<number>(6);
  const [localColorMatching, setLocalColorMatching] = useState<'accurate' | 'fast'>('accurate');
  const [autoPreset, setAutoPreset] = useState<ColourForgeAutoPreset>('retro');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');

  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [harmonyMode, setHarmonyMode] = useState<ColorHarmonyMode>('analogous');
  const [saveName, setSaveName] = useState<string>('');
  const [showSaveRow, setShowSaveRow] = useState<boolean>(false);
  const [openCfMenu, setOpenCfMenu] = useState<'source' | 'preset' | 'autoPreset' | 'harmony' | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const snapshotRef = useRef<{
    workingPalette: number[][];
    paletteDepth: number;
    activePaletteId: string;
    colorMatching: 'accurate' | 'fast';
  } | null>(null);
  const committedRef = useRef<boolean>(false);

  // Capture clean baseline snapshot on open and pause intermediate undo history spam
  useEffect(() => {
    if (!isOpen) return;
    committedRef.current = false;
    const state = useAppStore.getState();
    snapshotRef.current = {
      workingPalette: state.workingPalette.map((c) => [...c]),
      paletteDepth: state.paletteDepth,
      activePaletteId: state.activePaletteId,
      colorMatching: state.colorMatching,
    };
    setIsDraggingSlider(true);

    const initialSwatches = paletteToSwatches(state.workingPalette);
    setSwatches(initialSwatches);
    setSelectedIndex(0);
    setVibrance(0);
    setContrast(0);
    setColorCount(Math.max(2, Math.min(32, initialSwatches.length)));
    setLocalColorMatching(state.colorMatching || 'accurate');
    setSelectedPresetId(state.activePaletteId || '');
    setShowAdvanced(false);
    setShowSaveRow(false);
    setOpenCfMenu(null);

    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      if (!committedRef.current && snapshotRef.current) {
        const snap = snapshotRef.current;
        useAppStore.setState({
          workingPalette: snap.workingPalette,
          paletteDepth: snap.paletteDepth,
          activePaletteId: snap.activePaletteId,
          activePalette: snap.activePaletteId,
          colorMatching: snap.colorMatching,
          previewPaletteId: null,
        });
      }
      setIsDraggingSlider(false);
    };
  }, [isOpen, setIsDraggingSlider]);

  const tunedSwatches = useMemo(
    () => adjustPaletteVibranceContrast(swatches, vibrance, contrast),
    [swatches, vibrance, contrast]
  );

  // 50ms debounced live preview onto main viewport
  useEffect(() => {
    if (!isOpen || tunedSwatches.length < 2) return;
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
    }
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      const pal = swatchesToPalette(tunedSwatches);
      useAppStore.setState({
        workingPalette: pal,
        paletteDepth: Math.max(2, Math.min(32, pal.length)),
        colorMatching: localColorMatching,
        previewPaletteId: null,
      });
    }, 50);
  }, [isOpen, tunedSwatches, localColorMatching]);

  const handleCancel = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (snapshotRef.current) {
      const snap = snapshotRef.current;
      useAppStore.setState({
        workingPalette: snap.workingPalette,
        paletteDepth: snap.paletteDepth,
        activePaletteId: snap.activePaletteId,
        activePalette: snap.activePaletteId,
        colorMatching: snap.colorMatching,
        previewPaletteId: null,
      });
    }
    committedRef.current = true;
    setIsDraggingSlider(false);
    onClose();
  }, [onClose, setIsDraggingSlider]);

  const handleApply = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    const finalPal = swatchesToPalette(tunedSwatches);
    useAppStore.setState({
      workingPalette: finalPal,
      paletteDepth: Math.max(2, Math.min(32, finalPal.length)),
      colorMatching: localColorMatching,
      previewPaletteId: null,
    });
    committedRef.current = true;
    setIsDraggingSlider(false);
    addToast('Palette applied from ColourForge', 'success');
    onClose();
  }, [tunedSwatches, localColorMatching, setIsDraggingSlider, addToast, onClose]);

  // Keyboard shortcuts (Escape cancels cleanly)
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openCfMenu !== null) {
          e.stopPropagation();
          setOpenCfMenu(null);
          return;
        }
        e.stopPropagation();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, handleCancel, openCfMenu]);

  useEffect(() => {
    if (!openCfMenu) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.settings-exe-value-wrap')) return;
      setOpenCfMenu(null);
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [openCfMenu]);

  const allPresetItems = useMemo(() => {
    const items: Array<{ id: string; label: string; hint?: string }> = [];
    for (const p of savedPalettes || []) {
      items.push({ id: p.id, label: p.name, hint: `${p.colors.length} colors` });
    }
    for (const p of [...BUILTIN_PALETTES, ...CUSTOM_BUILTIN_PALETTES]) {
      items.push({ id: p.id, label: p.name, hint: `${p.colors.length} colors` });
    }
    return items;
  }, [savedPalettes]);

  const handleSelectPreset = (id: string) => {
    const found = [...(savedPalettes || []), ...BUILTIN_PALETTES, ...CUSTOM_BUILTIN_PALETTES].find(
      (p: any) => p.id === id
    );
    if (!found) return;
    setSelectedPresetId(id);
    const next = paletteToSwatches(found.colors);
    setSwatches(next);
    setColorCount(Math.max(2, Math.min(32, next.length)));
    setVibrance(0);
    setContrast(0);
    setSelectedIndex(0);
  };

  const handleAutoBuild = (preset: ColourForgeAutoPreset) => {
    setAutoPreset(preset);
    const built = autoBuildPaletteForge(preset, colorCount, swatches);
    setSwatches(built);
    setVibrance(0);
    setContrast(0);
    setSelectedIndex((i) => Math.min(i, built.length - 1));
  };

  const handleExtractFromImage = (targetCount = colorCount) => {
    if (!sourceImageData) {
      addToast('Load an image first to extract colors', 'error');
      return;
    }
    const sampled = sampleSwatchesFromBuffer(
      sourceImageData.data,
      sourceImageData.width,
      sourceImageData.height,
      targetCount,
      swatches
    );
    setSwatches(sampled);
    setVibrance(0);
    setContrast(0);
    setSelectedIndex((i) => Math.min(i, sampled.length - 1));
  };

  const handleColorCountChange = (nextCount: number) => {
    const clamped = Math.max(2, Math.min(32, Math.round(nextCount)));
    setColorCount(clamped);
    setSwatches((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped < prev.length) {
        const sliced = prev.slice(0, clamped);
        setSelectedIndex((idx) => Math.min(idx, sliced.length - 1));
        return sliced;
      }
      // Grow palette smoothly using custom interpolation / gradient stops
      return autoBuildPaletteForge('custom', clamped, prev);
    });
  };

  const handleUpdateSwatchHex = (hex: string) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return;
    setSwatches((prev) =>
      prev.map((sw, idx) =>
        idx === selectedIndex ? { ...sw, r: rgb[0], g: rgb[1], b: rgb[2] } : sw
      )
    );
  };

  const handleAddSwatch = () => {
    if (swatches.length >= 32) return;
    const base = swatches[selectedIndex] || swatches[swatches.length - 1] || { r: 140, g: 140, b: 140 };
    const next: ColourForgeSwatch[] = [
      ...swatches,
      {
        id: `cf_${Date.now()}_${swatches.length}`,
        r: Math.min(255, Math.max(0, base.r + 24)),
        g: Math.min(255, Math.max(0, base.g + 24)),
        b: Math.min(255, Math.max(0, base.b + 24)),
        locked: false,
      },
    ];
    setSwatches(next);
    setColorCount(next.length);
    setSelectedIndex(next.length - 1);
  };

  const handleRemoveSwatch = (index: number) => {
    if (swatches.length <= 2) return;
    const next = swatches.filter((_, i) => i !== index);
    setSwatches(next);
    setColorCount(next.length);
    setSelectedIndex((cur) => Math.max(0, Math.min(cur >= index ? cur - 1 : cur, next.length - 1)));
  };

  const handleToggleLock = (index: number) => {
    setSwatches((prev) =>
      prev.map((sw, idx) => (idx === index ? { ...sw, locked: !sw.locked } : sw))
    );
  };

  const handleReorderSwatches = useCallback((fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    const gridEl = uiSkin === 'terminal' ? terminalSwatchGridRef.current : swatchGridRef.current;
    if (gridEl) {
      const map = new Map<string, DOMRect>();
      const tiles = gridEl.querySelectorAll<HTMLElement>('[data-cf-swatch-id]');
      for (let i = 0; i < tiles.length; i++) {
        const id = tiles[i].getAttribute('data-cf-swatch-id');
        if (id) map.set(id, tiles[i].getBoundingClientRect());
      }
      flipRectsRef.current = map;
    }
    setSwatches((prev) => {
      if (fromIdx >= prev.length || toIdx >= prev.length) return prev;
      const copy = prev.slice();
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
    setSelectedIndex(toIdx);
  }, [uiSkin]);

  // Smooth FLIP glide when swatches reorder (skips the dragged placeholder)
  useLayoutEffect(() => {
    if (flipRectsRef.current.size === 0) return;
    const prevMap = flipRectsRef.current;
    flipRectsRef.current = new Map();
    const gridEl = uiSkin === 'terminal' ? terminalSwatchGridRef.current : swatchGridRef.current;
    if (!gridEl) return;
    const tiles = gridEl.querySelectorAll<HTMLElement>('[data-cf-swatch-id]');
    tiles.forEach((tile) => {
      const id = tile.getAttribute('data-cf-swatch-id');
      if (!id) return;
      const prevRect = prevMap.get(id);
      if (!prevRect) return;
      // Temporarily clear any in-flight transform so we measure true layout rect
      tile.style.transition = 'none';
      tile.style.transform = '';
      const nextRect = tile.getBoundingClientRect();
      const dx = prevRect.left - nextRect.left;
      const dy = prevRect.top - nextRect.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      tile.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      void tile.offsetWidth;
      tile.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      tile.style.transform = 'translate3d(0, 0, 0)';
      tile.addEventListener(
        'transitionend',
        () => {
          tile.style.transition = '';
          tile.style.transform = '';
        },
        { once: true }
      );
    });
  }, [swatches, uiSkin]);

  const startSwatchPointerDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, idx: number, hex: string) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest('.cf-tile-mini-btn')) return;
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();

      // Snapshot static slot rects once at drag start so FLIP transforms never cause hit-test ping-pong
      const gridEl = uiSkin === 'terminal' ? terminalSwatchGridRef.current : swatchGridRef.current;
      if (gridEl) {
        const tiles = gridEl.querySelectorAll<HTMLElement>('[data-cf-swatch-idx]');
        const slots: DOMRect[] = [];
        for (let i = 0; i < tiles.length; i++) {
          tiles[i].style.transition = 'none';
          tiles[i].style.transform = '';
          slots.push(tiles[i].getBoundingClientRect());
        }
        slotRectsRef.current = slots;
      }

      dragSessionRef.current = {
        index: idx,
        startX: e.clientX,
        startY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        hex,
        moved: false,
        lastX: e.clientX,
        scale: 1.0,
        scaleVel: 0,
        tilt: 0,
        tiltVel: 0,
        rafId: null,
      };
    },
    [uiSkin]
  );

  // Spring-physics pointer drag loop (static slot hit-testing + 60/120fps rAF)
  useEffect(() => {
    let lastTime = performance.now();

    const stepGhostPhysics = (now: number) => {
      const s = dragSessionRef.current;
      if (!s || !s.moved) return;
      const dt = Math.min(0.032, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const ghost = dragGhostRef.current;
      if (ghost) {
        // Critically-underdamped spring toward 1.10 scale
        const scaleStiffness = 260;
        const scaleDamping = 18;
        const scaleAcc = (1.1 - s.scale) * scaleStiffness - s.scaleVel * scaleDamping;
        s.scaleVel += scaleAcc * dt;
        s.scale += s.scaleVel * dt;

        // Velocity-coupled tilt with smooth spring damping
        const vx = (s.clientX - s.lastX) / (dt * 60);
        s.lastX = s.clientX;
        const targetTilt = Math.max(-8, Math.min(8, vx * 0.45));
        const tiltStiffness = 220;
        const tiltDamping = 20;
        const tiltAcc = (targetTilt - s.tilt) * tiltStiffness - s.tiltVel * tiltDamping;
        s.tiltVel += tiltAcc * dt;
        s.tilt += s.tiltVel * dt;

        const x = s.clientX - s.offsetX;
        const y = s.clientY - s.offsetY;
        ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s.scale.toFixed(4)}) rotate(${s.tilt.toFixed(2)}deg)`;
      }
      s.rafId = window.requestAnimationFrame(stepGhostPhysics);
    };

    const onPointerMove = (e: PointerEvent) => {
      const s = dragSessionRef.current;
      if (!s) return;
      s.clientX = e.clientX;
      s.clientY = e.clientY;

      if (!s.moved) {
        if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < 4) return;
        s.moved = true;
        s.lastX = e.clientX;
        s.scaleVel = 1.8;
        lastTime = performance.now();
        setActiveDrag({
          index: s.index,
          width: s.width,
          height: s.height,
          hex: s.hex,
          initX: e.clientX - s.offsetX,
          initY: e.clientY - s.offsetY,
        });
        s.rafId = window.requestAnimationFrame(stepGhostPhysics);
      }

      // Hit-test against STATIC slot rects captured at drag start (immune to FLIP animation)
      const slots = slotRectsRef.current;
      for (let i = 0; i < slots.length; i++) {
        const rect = slots[i];
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          if (i !== s.index) {
            const fromIdx = s.index;
            s.index = i;
            handleReorderSwatches(fromIdx, i);
            setActiveDrag((prev) => (prev ? { ...prev, index: i } : null));
          }
          break;
        }
      }
    };

    const onPointerUp = () => {
      const s = dragSessionRef.current;
      if (!s) return;
      if (s.rafId !== null) {
        window.cancelAnimationFrame(s.rafId);
      }
      if (!s.moved) {
        setSelectedIndex(s.index);
      }
      dragSessionRef.current = null;
      slotRectsRef.current = [];
      setActiveDrag(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      if (dragSessionRef.current?.rafId !== null && dragSessionRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(dragSessionRef.current.rafId);
      }
    };
  }, [uiSkin, handleReorderSwatches]);

  const handleSortDarkToLight = () => {
    const sorted = sortSwatchesForge(swatches, 'luminance_asc');
    setSwatches(sorted);
  };

  const handleFillGradient = () => {
    const ramped = generateOklchRamp(swatches);
    setSwatches(ramped);
  };

  const handleExportJson = () => {
    const payload = {
      name: 'ColourForge Palette',
      colors: swatchesToPalette(tunedSwatches),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `colour_forge_palette.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const cols = Array.isArray(parsed) ? parsed : parsed.colors;
        if (Array.isArray(cols) && cols.length >= 2) {
          const imported = paletteToSwatches(cols);
          setSwatches(imported);
          setColorCount(imported.length);
          setSelectedIndex(0);
          setVibrance(0);
          setContrast(0);
          addToast(`Loaded ${imported.length} colors`, 'success');
        } else {
          addToast('Palette file needs at least 2 colors', 'error');
        }
      } catch {
        addToast('Invalid palette JSON file', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  if (!isOpen) return null;

  const activeTuned = tunedSwatches[selectedIndex] || tunedSwatches[0];
  const activeHex = activeTuned ? rgbToHex(activeTuned.r, activeTuned.g, activeTuned.b) : '#000000';
  const skinStyle: 'default' | 'terminal' = uiSkin === 'terminal' ? 'terminal' : 'default';

  const modalBodyContent = (
    <div className="cf-compact-body">
      {/* 1. TOP BAR: Source Tabs */}
      <div className="export-tabs cf-source-tabs" role="tablist" aria-label="Palette source">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'presets'}
          className={`export-tab-btn ${activeTab === 'presets' ? 'active' : ''}`}
          onClick={() => setActiveTab('presets')}
        >
          Presets
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'image'}
          className={`export-tab-btn ${activeTab === 'image' ? 'active' : ''}`}
          onClick={() => setActiveTab('image')}
        >
          From Image
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'custom'}
          className={`export-tab-btn ${activeTab === 'custom' ? 'active' : ''}`}
          onClick={() => setActiveTab('custom')}
        >
          Custom
        </button>
      </div>

      {/* Tab Specific Controls */}
      <div className="cf-source-panel">
        {activeTab === 'presets' && (
          <div className="cf-tab-pane">
            <div className="cf-inline-row">
              <span className="cf-field-label">Preset</span>
              <Dropdown
                id="cf-preset-dropdown"
                value={selectedPresetId || activePaletteId}
                onChange={handleSelectPreset}
                width="100%"
                items={allPresetItems}
                placeholder="Choose a palette..."
              />
            </div>
            <div className="cf-inline-row">
              <span className="cf-field-label">Auto-Build</span>
              <Dropdown
                id="cf-autobuild-dropdown"
                value={autoPreset}
                onChange={(val) => handleAutoBuild(val as ColourForgeAutoPreset)}
                width="100%"
                items={AUTO_PRESETS.map((ap) => ({ id: ap.id, label: ap.label }))}
              />
            </div>
          </div>
        )}

        {activeTab === 'image' && (
          <div className="cf-tab-pane">
            <div className="cf-inline-row" style={{ justifyContent: 'space-between' }}>
              <span className="cf-muted-note">
                {sourceImageData
                  ? `Ready (${sourceImageData.width}×${sourceImageData.height})`
                  : 'Load an image to sample its dominant tones'}
              </span>
              <button
                type="button"
                className="action-btn cf-action-pill"
                disabled={!sourceImageData}
                onClick={() => handleExtractFromImage(colorCount)}
              >
                {uiSkin === 'terminal' ? (
                  <ActionGlyphSvg kind="image" size={13} skinStyle={skinStyle} />
                ) : (
                  <ImageIcon size={13} />
                )}
                <span>Extract from Image</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'custom' && (
          <div className="cf-tab-pane">
            <div className="cf-toolbar-grid">
              <button
                type="button"
                className="action-btn cf-tool-btn"
                onClick={handleSortDarkToLight}
                title="Sort swatches dark to light"
              >
                {uiSkin === 'terminal' ? (
                  <ActionGlyphSvg kind="flip" size={13} skinStyle={skinStyle} />
                ) : (
                  <ArrowUpDown size={13} />
                )}
                <span>Sort Dark → Light</span>
              </button>
              <button
                type="button"
                className="action-btn cf-tool-btn"
                onClick={handleFillGradient}
                title="Interpolate smooth gradient between first & last swatch"
              >
                {uiSkin === 'terminal' ? (
                  <ActionGlyphSvg kind="equal" size={13} skinStyle={skinStyle} />
                ) : (
                  <Sparkles size={13} />
                )}
                <span>Fill Gradient</span>
              </button>
              <button
                type="button"
                className="action-btn cf-tool-btn"
                onClick={() => setSwatches((prev) => randomizeSwatchesForge(prev.length, prev))}
                title="Randomize unlocked colors"
              >
                {uiSkin === 'terminal' ? (
                  <ActionGlyphSvg kind="shuffle" size={13} skinStyle={skinStyle} />
                ) : (
                  <Shuffle size={13} />
                )}
                <span>Randomize</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. CENTER: Interactive Swatches Grid + Inline In-App ColorPicker */}
      <div className="cf-swatches-section">
        <div className="cf-swatches-header">
          <span className="cf-field-label">Swatches ({tunedSwatches.length}) · Drag to reorder</span>
          <Tooltip text="Sort dark to light" side="left">
            <button
              type="button"
              className="cf-icon-text-btn"
              onClick={handleSortDarkToLight}
              aria-label="Sort Dark to Light"
            >
              {uiSkin === 'terminal' ? (
                <ActionGlyphSvg kind="flip" size={12} skinStyle={skinStyle} />
              ) : (
                <ArrowUpDown size={12} />
              )}
              <span>Dark → Light</span>
            </button>
          </Tooltip>
        </div>

        <div ref={swatchGridRef} className="cf-swatch-grid">
          {tunedSwatches.map((sw, idx) => {
            const hex = rgbToHex(sw.r, sw.g, sw.b);
            const isSelected = idx === selectedIndex;
            const isDraggingThis = Boolean(activeDrag && activeDrag.index === idx);
            const toLin = (c: number) => {
              const s = c / 255;
              return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            };
            const relLum = 0.2126 * toLin(sw.r) + 0.7152 * toLin(sw.g) + 0.0722 * toLin(sw.b);
            const isLight = relLum > 0.179;
            const fgColor = isLight ? '#0a0b0e' : '#ffffff';
            const haloColor = isLight ? 'rgba(255, 255, 255, 0.75)' : 'rgba(0, 0, 0, 0.85)';
            const iconShadow = `drop-shadow(0 0 1.5px ${haloColor})`;
            return (
              <div
                key={sw.id}
                data-cf-swatch-id={sw.id}
                data-cf-swatch-idx={idx}
                onPointerDown={(e) => startSwatchPointerDrag(e, idx, hex)}
                className={`cf-swatch-tile ${isSelected ? 'selected' : ''} ${
                  isDraggingThis ? 'dragging-source' : ''
                }`}
                style={{ backgroundColor: hex, color: fgColor }}
                title={`Color ${idx + 1}: ${hex.toUpperCase()}`}
              >
                <button
                  type="button"
                  className={`cf-tile-mini-btn cf-tile-lock ${sw.locked ? 'locked' : ''}`}
                  style={{ color: fgColor, filter: iconShadow }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleLock(idx);
                  }}
                  aria-label={sw.locked ? 'Unlock swatch' : 'Lock swatch'}
                  title={sw.locked ? 'Locked (click to unlock)' : 'Lock swatch'}
                >
                  {uiSkin === 'terminal' ? (
                    <ActionGlyphSvg kind={sw.locked ? 'lock' : 'unlock'} size={11} skinStyle={skinStyle} />
                  ) : sw.locked ? (
                    <Lock size={12} strokeWidth={2.25} />
                  ) : (
                    <Unlock size={12} strokeWidth={2.25} />
                  )}
                </button>
                {swatches.length > 2 && (
                  <button
                    type="button"
                    className="cf-tile-mini-btn cf-tile-remove"
                    style={{ color: fgColor, filter: iconShadow }}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveSwatch(idx);
                    }}
                    aria-label="Remove swatch"
                    title="Remove swatch"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}

          {swatches.length < 32 && (
            <button
              type="button"
              className="cf-swatch-add-tile"
              onClick={handleAddSwatch}
              title="Add swatch"
              aria-label="Add swatch"
            >
              {uiSkin === 'terminal' ? (
                <ActionGlyphSvg kind="add" size={14} skinStyle={skinStyle} />
              ) : (
                <Plus size={14} />
              )}
            </button>
          )}
        </div>

        {/* Selected Swatch Inline Editor using in-app ColorPicker */}
        {activeTuned && (
          <div className="cf-selected-editor">
            <span className="cf-field-label">Color #{selectedIndex + 1}</span>
            <ColorPicker
              id="cf-inline-swatch-picker"
              value={activeHex}
              onChange={handleUpdateSwatchHex}
            />
            <button
              type="button"
              className="action-btn cf-mini-action"
              onClick={() => handleToggleLock(selectedIndex)}
              title={activeTuned.locked ? 'Unlock swatch' : 'Lock swatch'}
            >
              {activeTuned.locked ? 'Locked' : 'Pin'}
            </button>
          </div>
        )}
      </div>

      {/* 3. BOTTOM: Quick Tune Sliders + Color Matching + Collapsible Advanced */}
      <div className="cf-tune-section">
        <div className="cf-slider-row">
          <span className="cf-slider-label">Vibrance</span>
          <input
            type="range"
            className="control-slider"
            min={-100}
            max={100}
            step={1}
            value={vibrance}
            style={{
              '--slider-fill': `${((vibrance + 100) / 200) * 100}%`,
            } as React.CSSProperties}
            onChange={(e) => setVibrance(Number(e.target.value))}
          />
          <span className="cf-slider-val">{vibrance > 0 ? `+${vibrance}` : vibrance}</span>
        </div>

        <div className="cf-slider-row">
          <span className="cf-slider-label">Contrast</span>
          <input
            type="range"
            className="control-slider"
            min={-100}
            max={100}
            step={1}
            value={contrast}
            style={{
              '--slider-fill': `${((contrast + 100) / 200) * 100}%`,
            } as React.CSSProperties}
            onChange={(e) => setContrast(Number(e.target.value))}
          />
          <span className="cf-slider-val">{contrast > 0 ? `+${contrast}` : contrast}</span>
        </div>

        <div className="cf-slider-row">
          <span className="cf-slider-label">Colors</span>
          <input
            type="range"
            className="control-slider"
            min={2}
            max={32}
            step={1}
            value={colorCount}
            style={{
              '--slider-fill': `${((colorCount - 2) / 30) * 100}%`,
            } as React.CSSProperties}
            onChange={(e) => handleColorCountChange(Number(e.target.value))}
          />
          <span className="cf-slider-val">{colorCount}</span>
        </div>

        <div className="cf-inline-row" style={{ marginTop: '4px' }}>
          <span className="cf-slider-label">Color Matching</span>
          <div className="segmented-switch cf-match-switch" role="group" aria-label="Color Matching Mode">
            <button
              type="button"
              className={`switch-btn ${localColorMatching === 'accurate' ? 'active' : ''}`}
              onClick={() => setLocalColorMatching('accurate')}
            >
              Accurate
            </button>
            <button
              type="button"
              className={`switch-btn ${localColorMatching === 'fast' ? 'active' : ''}`}
              onClick={() => setLocalColorMatching('fast')}
            >
              Fast
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Toggle (hidden by default) */}
        <div className="cf-advanced-wrap">
          <button
            type="button"
            className="cf-advanced-toggle"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            {uiSkin === 'terminal' ? (
              <ActionGlyphSvg kind={showAdvanced ? 'next' : 'prev'} size={11} skinStyle={skinStyle} />
            ) : showAdvanced ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )}
            <span>Advanced</span>
          </button>

          {showAdvanced && (
            <div className="cf-advanced-panel">
              <div className="cf-inline-row">
                <span className="cf-field-label">Color Harmony</span>
                <Dropdown
                  id="cf-harmony-dropdown"
                  value={harmonyMode}
                  onChange={(m) => {
                    const nextMode = m as ColorHarmonyMode;
                    setHarmonyMode(nextMode);
                    const base = swatches[selectedIndex] || swatches[0];
                    if (base) {
                      const next = generateHarmonySwatches(
                        [base.r, base.g, base.b],
                        nextMode,
                        colorCount,
                        swatches
                      );
                      setSwatches(next);
                    }
                  }}
                  width="100%"
                  items={HARMONY_MODES}
                />
              </div>

              <div className="cf-toolbar-grid">
                <button
                  type="button"
                  className="action-btn cf-tool-btn"
                  onClick={() => setSwatches((prev) => equalizePaletteLightness(prev))}
                >
                  Balance Brightness
                </button>
                <button
                  type="button"
                  className="action-btn cf-tool-btn"
                  onClick={() => setShowSaveRow((v) => !v)}
                >
                  <Save size={12} />
                  <span>Save Preset</span>
                </button>
                <button
                  type="button"
                  className="action-btn cf-tool-btn"
                  onClick={() => {
                    importInputRef.current?.click();
                  }}
                >
                  <Upload size={12} />
                  <span>Import JSON</span>
                </button>
                <button
                  type="button"
                  className="action-btn cf-tool-btn"
                  onClick={handleExportJson}
                >
                  <Download size={12} />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  className="action-btn cf-tool-btn"
                  onClick={() => {
                    void exportGradient4kPng(tunedSwatches, {
                      mode: 'linear',
                      blendMode: 'oklch',
                    });
                    addToast('Exported 4K palette gradient PNG', 'success');
                  }}
                >
                  4K Gradient PNG
                </button>
              </div>

              {showSaveRow && (
                <div className="cf-inline-row" style={{ marginTop: '4px' }}>
                  <input
                    type="text"
                    className="export-input"
                    placeholder="Preset name..."
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && saveName.trim()) {
                        const finalPal = swatchesToPalette(tunedSwatches);
                        useAppStore.setState({ workingPalette: finalPal });
                        saveCurrentPaletteLocally(saveName.trim());
                        addToast(`Saved "${saveName.trim()}"`, 'success');
                        setSaveName('');
                        setShowSaveRow(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="action-btn"
                    onClick={() => {
                      const label = saveName.trim() || `Custom Palette ${savedPalettes.length + 1}`;
                      const finalPal = swatchesToPalette(tunedSwatches);
                      useAppStore.setState({ workingPalette: finalPal });
                      saveCurrentPaletteLocally(label);
                      addToast(`Saved "${label}"`, 'success');
                      setSaveName('');
                      setShowSaveRow(false);
                    }}
                  >
                    <Check size={12} />
                    <span>Save</span>
                  </button>
                </div>
              )}

              <input
                ref={importInputRef}
                type="file"
                accept=".json"
                style={{ display: 'none' }}
                onChange={handleImportJson}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const floatingDragGhost = activeDrag
    ? createPortal(
        <div
          ref={dragGhostRef}
          className={`cf-swatch-drag-ghost ${uiSkin === 'terminal' ? 'terminal' : ''}`}
          style={{
            left: '0px',
            top: '0px',
            width: `${activeDrag.width}px`,
            height: `${activeDrag.height}px`,
            backgroundColor: activeDrag.hex,
            transform: `translate3d(${activeDrag.initX}px, ${activeDrag.initY}px, 0) scale(1)`,
          }}
          aria-hidden="true"
        />,
        document.body
      )
    : null;

  if (uiSkin === 'terminal') {
    const sourceOptions: Array<{ id: SourceTab; label: string }> = [
      { id: 'presets', label: 'Presets' },
      { id: 'image', label: 'From Image' },
      { id: 'custom', label: 'Custom' },
    ];
    const activeSourceLabel = sourceOptions.find((o) => o.id === activeTab)?.label ?? 'Presets';
    const currentPresetId = selectedPresetId || activePaletteId;
    const activePresetItem = allPresetItems.find((p) => p.id === currentPresetId);
    const activePresetLabel = activePresetItem ? activePresetItem.label : 'Choose...';
    const activeAutoLabel = AUTO_PRESETS.find((a) => a.id === autoPreset)?.label ?? 'Retro';
    const activeHarmonyLabel = HARMONY_MODES.find((h) => h.id === harmonyMode)?.label ?? 'Analogous';

    return (
      <>
        <TerminalWindow
          title="ColourForge.exe"
        isOpen={isOpen}
        onClose={handleCancel}
        defaultSize={{ w: 460, h: 600 }}
        minSize={{ w: 360, h: 400 }}
        disableResize={openCfMenu !== null}
        dataModal="colour-forge"
        ariaLabelledBy="colour-forge-title"
        className="df-tw-scroll df-settings-exe cf-terminal-win"
      >
        <div className="settings-exe-scroll">
          {/* SOURCE */}
          <div className="settings-exe-section-title first">source</div>

          <div className="settings-exe-row">
            <span className="settings-exe-label">Source</span>
            <span className="settings-exe-dots" />
            <div className="settings-exe-value-wrap">
              <button
                type="button"
                className="settings-exe-link"
                onClick={() => setOpenCfMenu((cur) => (cur === 'source' ? null : 'source'))}
              >
                {activeSourceLabel}
              </button>
              {openCfMenu === 'source' && (
                <div className="export-exe-opt-menu">
                  {sourceOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`export-exe-opt-item ${activeTab === opt.id ? 'active' : ''}`}
                      onClick={() => {
                        setActiveTab(opt.id);
                        setOpenCfMenu(null);
                      }}
                    >
                      <span>{opt.label}</span>
                      {activeTab === opt.id && <span>*</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {activeTab === 'presets' && (
            <>
              <div className="settings-exe-row">
                <span className="settings-exe-label">Preset</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  <button
                    type="button"
                    className="settings-exe-link cf-exe-truncate-link"
                    onClick={() => setOpenCfMenu((cur) => (cur === 'preset' ? null : 'preset'))}
                    title={activePresetLabel}
                  >
                    {activePresetLabel}
                  </button>
                  {openCfMenu === 'preset' && (
                    <div className="export-exe-opt-menu cf-exe-preset-menu">
                      {allPresetItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`export-exe-opt-item ${currentPresetId === item.id ? 'active' : ''}`}
                          onClick={() => {
                            handleSelectPreset(item.id);
                            setOpenCfMenu(null);
                          }}
                        >
                          <span>{item.label}</span>
                          <span className="cf-exe-menu-hint">
                            {currentPresetId === item.id ? '*' : item.hint || ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="settings-exe-row">
                <span className="settings-exe-label">Auto-Build</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  <button
                    type="button"
                    className="settings-exe-link"
                    onClick={() => setOpenCfMenu((cur) => (cur === 'autoPreset' ? null : 'autoPreset'))}
                  >
                    {activeAutoLabel}
                  </button>
                  {openCfMenu === 'autoPreset' && (
                    <div className="export-exe-opt-menu">
                      {AUTO_PRESETS.map((ap) => (
                        <button
                          key={ap.id}
                          type="button"
                          className={`export-exe-opt-item ${autoPreset === ap.id ? 'active' : ''}`}
                          onClick={() => {
                            handleAutoBuild(ap.id);
                            setOpenCfMenu(null);
                          }}
                        >
                          <span>{ap.label}</span>
                          {autoPreset === ap.id && <span>*</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'image' && (
            <>
              <div className="settings-exe-row">
                <span className="settings-exe-label">Image Buffer</span>
                <span className="settings-exe-dots" />
                <span className="settings-exe-readonly">
                  {sourceImageData
                    ? `${sourceImageData.width}x${sourceImageData.height}`
                    : 'No image loaded'}
                </span>
              </div>
              <div className={`settings-exe-row ${!sourceImageData ? 'disabled' : ''}`}>
                <span className="settings-exe-label">Sample Tones</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  <button
                    type="button"
                    className="settings-exe-link"
                    disabled={!sourceImageData}
                    onClick={() => handleExtractFromImage(colorCount)}
                  >
                    Extract ({colorCount})
                  </button>
                </div>
              </div>
            </>
          )}

          {activeTab === 'custom' && (
            <div className="settings-exe-row">
              <span className="settings-exe-label">Quick Actions</span>
              <span className="settings-exe-dots" />
              <div className="settings-exe-value-wrap">
                <button type="button" className="settings-exe-link" onClick={handleSortDarkToLight}>
                  Sort
                </button>
                <button type="button" className="settings-exe-link" onClick={handleFillGradient}>
                  Gradient
                </button>
                <button
                  type="button"
                  className="settings-exe-link"
                  onClick={() => setSwatches((prev) => randomizeSwatchesForge(prev.length, prev))}
                >
                  Randomize
                </button>
              </div>
            </div>
          )}

          {/* SWATCHES */}
          <div className="settings-exe-section-title">swatches</div>

          <div className="settings-exe-row">
            <span className="settings-exe-label">Swatches ({tunedSwatches.length})</span>
            <span className="settings-exe-dots" />
            <div className="settings-exe-value-wrap">
              <button
                type="button"
                className="settings-exe-link"
                onClick={handleSortDarkToLight}
              >
                Dark → Light
              </button>
            </div>
          </div>

          <div ref={terminalSwatchGridRef} className="cf-exe-swatch-grid">
            {tunedSwatches.map((sw, idx) => {
              const hex = rgbToHex(sw.r, sw.g, sw.b);
              const isSelected = idx === selectedIndex;
              const isDraggingThis = Boolean(activeDrag && activeDrag.index === idx);
              const toLin = (c: number) => {
                const s = c / 255;
                return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
              };
              const relLum = 0.2126 * toLin(sw.r) + 0.7152 * toLin(sw.g) + 0.0722 * toLin(sw.b);
              const isLight = relLum > 0.179;
              const fgColor = isLight ? '#0a0b0e' : '#ffffff';
              const haloColor = isLight ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.85)';
              const iconShadow = `drop-shadow(0 0 1.5px ${haloColor})`;
              return (
                <div
                  key={sw.id}
                  data-cf-swatch-id={sw.id}
                  data-cf-swatch-idx={idx}
                  onPointerDown={(e) => startSwatchPointerDrag(e, idx, hex)}
                  className={`cf-swatch-tile cf-exe-swatch-tile ${isSelected ? 'selected' : ''} ${
                    isDraggingThis ? 'dragging-source' : ''
                  }`}
                  style={{ backgroundColor: hex, color: fgColor }}
                  title={`Color ${idx + 1}: ${hex.toUpperCase()}`}
                >
                  <button
                    type="button"
                    className={`cf-tile-mini-btn cf-tile-lock ${sw.locked ? 'locked' : ''}`}
                    style={{ color: fgColor, filter: iconShadow }}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleLock(idx);
                    }}
                    aria-label={sw.locked ? 'Unlock swatch' : 'Lock swatch'}
                    title={sw.locked ? 'Locked (click to unlock)' : 'Lock swatch'}
                  >
                    <ActionGlyphSvg kind={sw.locked ? 'lock' : 'unlock'} size={11} skinStyle="terminal" />
                  </button>
                  {swatches.length > 2 && (
                    <button
                      type="button"
                      className="cf-tile-mini-btn cf-tile-remove"
                      style={{ color: fgColor, filter: iconShadow }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveSwatch(idx);
                      }}
                      aria-label="Remove swatch"
                      title="Remove swatch"
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}

            {swatches.length < 32 && (
              <button
                type="button"
                className="cf-swatch-add-tile cf-exe-swatch-add"
                onClick={handleAddSwatch}
                title="Add swatch"
                aria-label="Add swatch"
              >
                +
              </button>
            )}
          </div>

          {activeTuned && (
            <div className="settings-exe-row">
              <span className="settings-exe-label">Color #{selectedIndex + 1}</span>
              <span className="settings-exe-dots" />
              <div className="settings-exe-value-wrap cf-exe-color-wrap">
                <ColorPicker
                  id="cf-inline-swatch-picker"
                  value={activeHex}
                  onChange={handleUpdateSwatchHex}
                />
                <button
                  type="button"
                  className="settings-exe-link"
                  onClick={() => handleToggleLock(selectedIndex)}
                  title={activeTuned.locked ? 'Unlock swatch' : 'Lock swatch'}
                >
                  {activeTuned.locked ? 'Locked' : 'Pin'}
                </button>
              </div>
            </div>
          )}

          {/* TUNE */}
          <div className="settings-exe-section-title">tune</div>

          <div className="settings-exe-slider-block">
            <div className="settings-exe-label">Vibrance</div>
            <div className="settings-exe-slider-row">
              <input
                type="range"
                className="control-slider settings-exe-slider"
                min={-100}
                max={100}
                step={1}
                value={vibrance}
                style={{ flex: 1, minWidth: 0, '--slider-fill': `${((vibrance + 100) / 200) * 100}%` } as React.CSSProperties}
                onChange={(e) => setVibrance(Number(e.target.value))}
                aria-label="Vibrance"
              />
              <span className="settings-exe-slider-val">{vibrance > 0 ? `+${vibrance}` : vibrance}</span>
            </div>
          </div>

          <div className="settings-exe-slider-block">
            <div className="settings-exe-label">Contrast</div>
            <div className="settings-exe-slider-row">
              <input
                type="range"
                className="control-slider settings-exe-slider"
                min={-100}
                max={100}
                step={1}
                value={contrast}
                style={{ flex: 1, minWidth: 0, '--slider-fill': `${((contrast + 100) / 200) * 100}%` } as React.CSSProperties}
                onChange={(e) => setContrast(Number(e.target.value))}
                aria-label="Contrast"
              />
              <span className="settings-exe-slider-val">{contrast > 0 ? `+${contrast}` : contrast}</span>
            </div>
          </div>

          <div className="settings-exe-slider-block">
            <div className="settings-exe-label">Colors</div>
            <div className="settings-exe-slider-row">
              <input
                type="range"
                className="control-slider settings-exe-slider"
                min={2}
                max={32}
                step={1}
                value={colorCount}
                style={{ flex: 1, minWidth: 0, '--slider-fill': `${((colorCount - 2) / 30) * 100}%` } as React.CSSProperties}
                onChange={(e) => handleColorCountChange(Number(e.target.value))}
                aria-label="Colors"
              />
              <span className="settings-exe-slider-val">{colorCount}</span>
            </div>
          </div>

          <div className="settings-exe-row">
            <span className="settings-exe-label">Color Matching</span>
            <span className="settings-exe-dots" />
            <div className="settings-exe-value-wrap">
              <button
                type="button"
                className="settings-exe-link"
                onClick={() =>
                  setLocalColorMatching((m) => (m === 'accurate' ? 'fast' : 'accurate'))
                }
              >
                {localColorMatching === 'accurate' ? 'Accurate' : 'Fast'}
              </button>
            </div>
          </div>

          {/* ADVANCED */}
          <div className="settings-exe-section-title">advanced</div>

          <div className="settings-exe-row">
            <span className="settings-exe-label">Advanced Tools</span>
            <span className="settings-exe-dots" />
            <div className="settings-exe-value-wrap">
              <button
                type="button"
                className="settings-exe-link"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {showAdvanced && (
            <>
              <div className="settings-exe-row">
                <span className="settings-exe-label">Color Harmony</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  <button
                    type="button"
                    className="settings-exe-link"
                    onClick={() => setOpenCfMenu((cur) => (cur === 'harmony' ? null : 'harmony'))}
                  >
                    {activeHarmonyLabel}
                  </button>
                  {openCfMenu === 'harmony' && (
                    <div className="export-exe-opt-menu">
                      {HARMONY_MODES.map((hm) => (
                        <button
                          key={hm.id}
                          type="button"
                          className={`export-exe-opt-item ${harmonyMode === hm.id ? 'active' : ''}`}
                          onClick={() => {
                            setHarmonyMode(hm.id);
                            const base = swatches[selectedIndex] || swatches[0];
                            if (base) {
                              const next = generateHarmonySwatches(
                                [base.r, base.g, base.b],
                                hm.id,
                                colorCount,
                                swatches
                              );
                              setSwatches(next);
                            }
                            setOpenCfMenu(null);
                          }}
                        >
                          <span>{hm.label}</span>
                          {harmonyMode === hm.id && <span>*</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="settings-exe-row">
                <span className="settings-exe-label">Brightness</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  <button
                    type="button"
                    className="settings-exe-link"
                    onClick={() => setSwatches((prev) => equalizePaletteLightness(prev))}
                  >
                    Equalize
                  </button>
                </div>
              </div>

              <div className="settings-exe-row">
                <span className="settings-exe-label">Palette File</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  <button
                    type="button"
                    className="settings-exe-link"
                    onClick={() => importInputRef.current?.click()}
                  >
                    Import
                  </button>
                  <button
                    type="button"
                    className="settings-exe-link"
                    onClick={handleExportJson}
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    className="settings-exe-link"
                    onClick={() => {
                      void exportGradient4kPng(tunedSwatches, {
                        mode: 'linear',
                        blendMode: 'oklch',
                      });
                      addToast('Exported 4K palette gradient PNG', 'success');
                    }}
                  >
                    4K PNG
                  </button>
                </div>
              </div>

              <div className="settings-exe-row">
                <span className="settings-exe-label">Save Preset</span>
                <span className="settings-exe-dots" />
                <div className="settings-exe-value-wrap">
                  {showSaveRow ? (
                    <>
                      <input
                        type="text"
                        className="settings-exe-num cf-exe-save-input"
                        placeholder="Name..."
                        value={saveName}
                        onChange={(e) => setSaveName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && saveName.trim()) {
                            const finalPal = swatchesToPalette(tunedSwatches);
                            useAppStore.setState({ workingPalette: finalPal });
                            saveCurrentPaletteLocally(saveName.trim());
                            addToast(`Saved "${saveName.trim()}"`, 'success');
                            setSaveName('');
                            setShowSaveRow(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="settings-exe-link"
                        onClick={() => {
                          const label = saveName.trim() || `Custom Palette ${savedPalettes.length + 1}`;
                          const finalPal = swatchesToPalette(tunedSwatches);
                          useAppStore.setState({ workingPalette: finalPal });
                          saveCurrentPaletteLocally(label);
                          addToast(`Saved "${label}"`, 'success');
                          setSaveName('');
                          setShowSaveRow(false);
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="settings-exe-link"
                        style={{ color: 'var(--tm-text-muted)' }}
                        onClick={() => {
                          setSaveName('');
                          setShowSaveRow(false);
                        }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="settings-exe-link"
                      onClick={() => setShowSaveRow(true)}
                    >
                      Save As...
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          <input
            ref={importInputRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={handleImportJson}
          />
        </div>

        <div
          className="export-exe-action-bar"
          style={{ marginTop: 'auto' }}
          role="button"
          tabIndex={0}
          onClick={handleApply}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleApply();
            }
          }}
        >
          <span className="export-exe-btn">Apply Palette</span>
          <div className="export-exe-options">
            <div className="export-exe-opt-wrap" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="export-exe-opt-link"
                onClick={handleCancel}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
        </TerminalWindow>
        {floatingDragGhost}
      </>
    );
  }

  return createPortal(
    <>
      <div className="modal-backdrop" onClick={handleCancel}>
        <div
          className="modal-dialog cf-dialog"
          data-df-modal="colour-forge"
          role="dialog"
          aria-modal="true"
          aria-labelledby="colour-forge-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Palette size={16} style={{ color: 'var(--text-dim)' }} />
              <span id="colour-forge-title" style={{ fontWeight: 600, fontSize: '0.95rem' }}>
                ColourForge
              </span>
            </div>
            <button
              type="button"
              className="tool-icon-btn"
              onClick={handleCancel}
              aria-label="Close ColourForge"
            >
              <X size={16} />
            </button>
          </div>

          <div className="modal-body cf-modal-body">{modalBodyContent}</div>

          <div className="modal-footer">
            <button type="button" className="action-btn cf-cancel-btn" onClick={handleCancel}>
              Cancel
            </button>
            <button type="button" className="action-btn cf-apply-btn" onClick={handleApply}>
              Apply Palette
            </button>
          </div>
        </div>
      </div>
      {floatingDragGhost}
    </>,
    document.body
  );
};
