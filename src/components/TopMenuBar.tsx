import React, { useRef, useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../state/useAppStore';
import { ExportModal } from './dialogs/ExportModal';
import { BatchProcessingModal } from './dialogs/BatchProcessingModal';
import { SaveProjectModal } from './dialogs/SaveProjectModal';
import { ColourForgeModal } from './dialogs/ColourForgeModal';
import { UI_SKINS, getStoredSettings, saveStoredSettings, withUiSkinDefaults } from './dialogs/SettingsDialog';
import { computeStepZoom, normalizeViewportZoomMode, requestViewportZoomTo } from '../utils/viewportZoom';
import { Tooltip } from './common/Tooltip';
import { TitleBarDots, TitleBarStatus } from './common/AppTitleBar';
// @ts-ignore
import { copyCanvasToClipboard } from '../dither-engine/exporters.js';
import { getExportCanvas } from '../utils/animationExport';
import { importProjectFile } from '../utils/projectPersistence';
import {
  FolderOpen,
  Sparkles,
  Copy,
  Download,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Check,
  ChevronRight,
  Undo,
  Redo,
  Save,
  Layers,
  Palette
} from 'lucide-react';

interface TopMenuBarProps {
  onOpenManual?: () => void;
  onOpenSettings?: () => void;
}

type MenuType = 'file' | 'edit' | 'view' | null;
type ViewSubmenuType = 'themes' | 'skins' | null;

const THEMES = [
  { id: 'light_pro', label: 'Light Pro' },
  { id: 'dark', label: 'Dark' },
  { id: 'dark_pro', label: 'Dark Pro' },
  { id: 'nord', label: 'Nord' },
  { id: 'evergreen', label: 'Evergreen' },
  { id: 'gruvbox', label: 'Gruvbox' },
  { id: 'catppuccin_mocha', label: 'Catppuccin Mocha' },
  { id: 'tokyo_night', label: 'Tokyo Night' },
  { id: 'kanagawa_wave', label: 'Kanagawa Wave' },
  { id: 'rose_pine', label: 'Rosé Pine' },
  { id: 'dracula', label: 'Dracula' },
  { id: 'monokai_pro', label: 'Monokai Pro' },
  { id: 'solarized_dark', label: 'Solarized Dark' },
  { id: 'one_dark', label: 'One Dark' },
];

export const TopMenuBar: React.FC<TopMenuBarProps> = ({ onOpenSettings }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const [activeMenu, setActiveMenu] = useState<MenuType>(null);
  const [activeSubmenu, setActiveSubmenu] = useState<ViewSubmenuType>(null);
  const [activeSkin, setActiveSkin] = useState<string>(() => getStoredSettings().uiSkin || 'default');
  const [isBatchOpen, setIsBatchOpen] = useState<boolean>(false);
  const [isSaveProjectOpen, setIsSaveProjectOpen] = useState<boolean>(false);
  const [isColourForgeOpen, setIsColourForgeOpen] = useState<boolean>(false);
  const isExportOpen = useAppStore((state) => state.isExportOpen);
  const setIsExportOpen = useAppStore((state) => state.setIsExportOpen);

  const activeTheme = useAppStore((state) => state.activeTheme);
  const setActiveTheme = useAppStore((state) => state.setActiveTheme);
  const toggleFullScreen = useAppStore((state) => state.toggleFullScreen);
  const showBeforeAfter = useAppStore((state) => state.showBeforeAfter);
  const toggleBeforeAfter = useAppStore((state) => state.toggleBeforeAfter);
  const imageWidth = useAppStore((state) => state.imageWidth);
  const imageHeight = useAppStore((state) => state.imageHeight);
  const lastRenderMs = useAppStore((state) => state.lastRenderMs);
  const activeBackend = useAppStore((state) => state.activeBackend);
  const backendError = useAppStore((state) => state.backendError);

  // Cycling 3-part VIEWPORT pill states + Video 2-part pill states
  const previewQuality = useAppStore((state) => state.previewQuality);
  const cyclePreviewQuality = useAppStore((state) => state.cyclePreviewQuality);
  const viewportUpdateMode = useAppStore((state) => state.viewportUpdateMode);
  const toggleViewportUpdateMode = useAppStore((state) => state.toggleViewportUpdateMode);
  const appMode = useAppStore((state) => state.appMode);
  const hasConfiguredAnimation = useAppStore((state) => state.hasConfiguredAnimation);
  const toggleAppMode = useAppStore((state) => state.toggleAppMode);
  const videoPlaybackMode = useAppStore((state) => state.videoPlaybackMode);
  const toggleVideoPlaybackMode = useAppStore((state) => state.toggleVideoPlaybackMode);

  const themesTriggerRef = useRef<HTMLDivElement | null>(null);
  const skinsTriggerRef = useRef<HTMLDivElement | null>(null);
  const submenuCloseTimerRef = useRef<number | null>(null);
  const [submenuPos, setSubmenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    const syncSkin = () => setActiveSkin(getStoredSettings().uiSkin || 'default');
    window.addEventListener('ditherforge_settings_changed', syncSkin);
    return () => window.removeEventListener('ditherforge_settings_changed', syncSkin);
  }, []);

  useEffect(() => {
    const openExport = () => setIsExportOpen(!useAppStore.getState().isExportOpen);
    window.addEventListener('ditherforge_open_export', openExport);
    return () => window.removeEventListener('ditherforge_open_export', openExport);
  }, []);

  const openSubmenu = useCallback((submenu: Exclude<ViewSubmenuType, null>, triggerEl: HTMLElement | null) => {
    if (submenuCloseTimerRef.current) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
    if (triggerEl) {
      const triggerRect = triggerEl.getBoundingClientRect();
      const parentPopover = triggerEl.closest('.dropdown-menu-popover');
      const parentRect = parentPopover ? parentPopover.getBoundingClientRect() : triggerRect;
      const menuMaxH = 280;
      const top = Math.min(
        triggerRect.top - 4,
        Math.max(4, window.innerHeight - menuMaxH - 4)
      );
      // 4px breathing gap from the outer edge of the View dropdown popover
      const left = Math.min(parentRect.right + 4, window.innerWidth - 4);
      setSubmenuPos({ top, left });
    }
    setActiveSubmenu(submenu);
  }, []);

  const scheduleCloseSubmenu = useCallback(() => {
    if (submenuCloseTimerRef.current) {
      window.clearTimeout(submenuCloseTimerRef.current);
    }
    submenuCloseTimerRef.current = window.setTimeout(() => {
      setActiveSubmenu(null);
      submenuCloseTimerRef.current = null;
    }, 300);
  }, []);

  const loadImageFromData = useAppStore((state) => state.loadImageFromData);
  const loadSampleImage = useAppStore((state) => state.loadSampleImage);
  const clearImage = useAppStore((state) => state.clearImage);
  const resetAll = useAppStore((state) => state.resetAll);
  const resetCurrentAlgoParams = useAppStore((state) => state.resetCurrentAlgoParams);
  const resetAllAdjustments = useAppStore((state) => state.resetAllAdjustments);
  const fitToViewport = useAppStore((state) => state.fitToViewport);
  const resetZoom = useAppStore((state) => state.resetZoom);
  const setZoom = useAppStore((state) => state.setZoom);

  const canUndo = useAppStore((state) => state.canUndo);
  const canRedo = useAppStore((state) => state.canRedo);
  const undo = useAppStore((state) => state.undo);
  const redo = useAppStore((state) => state.redo);

  const handleOpenFileDialog = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleCopyClipboard = useCallback(() => {
    const canvas = getExportCanvas();
    if (canvas) {
      copyCanvasToClipboard(canvas).catch((err: any) => {
        console.warn('Copy to clipboard failed:', err);
      });
    }
  }, []);

  const handleFit = useCallback(() => {
    const canvasArea = document.querySelector('.canvas-area');
    const sWidth = useAppStore.getState().sidebarWidth;
    if (canvasArea) {
      fitToViewport(canvasArea.clientWidth - (sWidth + 14), canvasArea.clientHeight - 38);
    } else {
      fitToViewport(window.innerWidth - (sWidth + 14), window.innerHeight - 38);
    }
  }, [fitToViewport]);

  const handleZoomIn = useCallback(() => {
    const s = getStoredSettings();
    const mode = normalizeViewportZoomMode(s.viewportZoomMode);
    const curZoom = useAppStore.getState().zoom;
    requestViewportZoomTo(computeStepZoom(curZoom, 1, mode, { speed: s.viewportZoomSpeed }));
  }, []);

  const handleZoomOut = useCallback(() => {
    const s = getStoredSettings();
    const mode = normalizeViewportZoomMode(s.viewportZoomMode);
    const curZoom = useAppStore.getState().zoom;
    requestViewportZoomTo(computeStepZoom(curZoom, -1, mode, { speed: s.viewportZoomSpeed }));
  }, []);

  const handleResetZoomOneToOne = useCallback(() => {
    const mode = normalizeViewportZoomMode(getStoredSettings().viewportZoomMode);
    if (mode === 'smooth') {
      requestViewportZoomTo(100, 0, 0);
    } else {
      resetZoom();
    }
  }, [resetZoom]);

  useEffect(() => {
    if (!activeMenu) return;
    const handleOutsideInteraction = (e: MouseEvent | PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.('.menu-dropdowns, .df-portaled-themes-menu')) {
        setActiveMenu(null);
        setActiveSubmenu(null);
      }
    };
    window.addEventListener('pointerdown', handleOutsideInteraction, true);
    window.addEventListener('mousedown', handleOutsideInteraction, true);
    return () => {
      window.removeEventListener('pointerdown', handleOutsideInteraction, true);
      window.removeEventListener('mousedown', handleOutsideInteraction, true);
    };
  }, [activeMenu]);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeMenu) {
        e.preventDefault();
        setActiveMenu(null);
        setActiveSubmenu(null);
        return;
      }
      const target = e.target as HTMLElement;
      const isTextInput = target && (
        (target.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit'].includes((target as HTMLInputElement).type?.toLowerCase())) ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        Boolean(target.closest('[contenteditable="true"]'))
      );

      // Check Undo / Redo FIRST (supported globally across app unless typing in text inputs)
      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' || e.code === 'KeyZ') {
          if (isTextInput) return;
          e.preventDefault();
          if (e.shiftKey) {
            useAppStore.getState().redo();
          } else {
            useAppStore.getState().undo();
          }
          return;
        }
        if (k === 'y' || e.code === 'KeyY') {
          if (isTextInput) return;
          e.preventDefault();
          useAppStore.getState().redo();
          return;
        }
      }

      if (isTextInput) {
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === 'o') { e.preventDefault(); handleOpenFileDialog(); return; }
        if (e.key.toLowerCase() === 's') { e.preventDefault(); setIsSaveProjectOpen(true); return; }
        if (e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) { e.preventDefault(); handleCopyClipboard(); return; }
        if (e.key.toLowerCase() === 'e') { e.preventDefault(); setIsExportOpen(!useAppStore.getState().isExportOpen); return; }
        if (e.key === '=' || e.key === '+') { e.preventDefault(); handleZoomIn(); return; }
        if (e.key === '-') { e.preventDefault(); handleZoomOut(); return; }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') { e.preventDefault(); handleFit(); return; }
        if (e.key === '1' || e.code === 'Digit1' || e.code === 'Numpad1') { e.preventDefault(); handleResetZoomOneToOne(); return; }
        if (e.key === '\\') { e.preventDefault(); toggleBeforeAfter(); return; }
        if (e.key === '=' || e.key === '+') { e.preventDefault(); handleZoomIn(); return; }
        if (e.key === '-' || e.key === '_') { e.preventDefault(); handleZoomOut(); return; }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [activeMenu, handleOpenFileDialog, handleCopyClipboard, handleZoomIn, handleZoomOut, handleFit, handleResetZoomOneToOne, toggleBeforeAfter, undo, redo]);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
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
        const canvasArea = document.querySelector('.canvas-area');
        const sWidth = useAppStore.getState().sidebarWidth;
        if (canvasArea) {
          fitToViewport(canvasArea.clientWidth - (sWidth + 14), canvasArea.clientHeight - 38);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const toggleMenu = (menu: MenuType) => {
    setActiveMenu((curr) => (curr === menu ? null : menu));
    setActiveSubmenu(null);
  };

  const qualityLabel = previewQuality === 'full' ? 'Full' : previewQuality === 'mid' ? 'Mid' : 'Low';
  const updateLabel = viewportUpdateMode === 'live' ? 'Live' : 'Debounce';
  const modeLabel = appMode === 'animation' ? 'Animated' : 'Still';
  const playbackLabel = videoPlaybackMode === 'standard' ? 'Standard' : 'Looped';

  return (
    <header className="top-menu-bar" data-df-region="topbar">
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFileInputChange}
      />
      <input
        type="file"
        ref={projectInputRef}
        accept=".ditherforge,application/json"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) {
            const res = await importProjectFile(file, useAppStore);
            if (res.success) {
              const projName = res.name || file.name.replace(/\.[^/.]+$/, '');
              useAppStore.getState().addToast(`Loaded project: ${projName}`, 'info');
            } else {
              useAppStore.getState().addToast(res.error || 'Failed to load project', 'error');
            }
          }
          e.target.value = '';
        }}
      />

      {/* Left: Traffic lights (Windows/Linux Tauri) + File | Edit | View pill */}
      <div className="topbar-left-cluster">
        <TitleBarDots />
        <nav className="menu-dropdowns" data-df-group="topbar-menus" onClick={(e) => e.stopPropagation()}>
        <div className="segmented-switch topbar-menu-pill" role="group" aria-label="Main Menu" style={{ overflow: 'visible' }}>
          <button
            type="button"
            className={`switch-btn ${activeMenu === 'file' ? 'active' : ''}`}
            style={{ position: 'relative' }}
            onClick={() => toggleMenu('file')}
            onMouseEnter={() => activeMenu && activeMenu !== 'file' && setActiveMenu('file')}
          >
            File
          </button>
            {activeMenu === 'file' && (
              <div className="dropdown-menu-popover" role="menu">
                <button className="dropdown-menu-item" onClick={() => { handleOpenFileDialog(); setActiveMenu(null); }}>
                  <FolderOpen size={13} /><span>Open Image…</span><span className="menu-shortcut">Ctrl+O</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { loadSampleImage(); setActiveMenu(null); }}>
                  <Sparkles size={13} /><span>Load Calibration Pattern</span>
                </button>
                <div className="dropdown-divider" />
                <button className="dropdown-menu-item" onClick={() => { projectInputRef.current?.click(); setActiveMenu(null); }}>
                  <FolderOpen size={13} /><span>Open Project (.ditherforge)…</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { setIsSaveProjectOpen(true); setActiveMenu(null); }}>
                  <Save size={13} /><span>Save Project…</span><span className="menu-shortcut">Ctrl+S</span>
                </button>
                <div className="dropdown-divider" />
                <button className="dropdown-menu-item" onClick={() => { handleCopyClipboard(); setActiveMenu(null); }}>
                  <Copy size={13} /><span>Copy Result to Clipboard</span><span className="menu-shortcut">Ctrl+C</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { setIsExportOpen(!useAppStore.getState().isExportOpen); setActiveMenu(null); }}>
                  <Download size={13} /><span>Export…</span><span className="menu-shortcut">Ctrl+E</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { setIsBatchOpen(true); setActiveMenu(null); }}>
                  <Layers size={13} /><span>Batch Processing…</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { setIsColourForgeOpen(true); setActiveMenu(null); }}>
                  <Palette size={13} /><span>ColourForge (Palette Studio)…</span>
                </button>
                <div className="dropdown-divider" />
                <button className="dropdown-menu-item" onClick={() => { clearImage(); setActiveMenu(null); }}>
                  <span>Close Image</span>
                </button>
              </div>
            )}

          <button
            type="button"
            className={`switch-btn ${activeMenu === 'edit' ? 'active' : ''}`}
            style={{ position: 'relative' }}
            onClick={() => toggleMenu('edit')}
            onMouseEnter={() => activeMenu && activeMenu !== 'edit' && setActiveMenu('edit')}
          >
            Edit
          </button>
            {activeMenu === 'edit' && (
              <div className="dropdown-menu-popover" role="menu">
                <button
                  type="button"
                  className="dropdown-menu-item"
                  disabled={!canUndo}
                  onClick={() => { undo(); setActiveMenu(null); }}
                >
                  <Undo size={13} /><span>Undo</span><span className="menu-shortcut">Ctrl+Z</span>
                </button>
                <button
                  type="button"
                  className="dropdown-menu-item"
                  disabled={!canRedo}
                  onClick={() => { redo(); setActiveMenu(null); }}
                >
                  <Redo size={13} /><span>Redo</span><span className="menu-shortcut">Ctrl+Shift+Z</span>
                </button>
                <div className="dropdown-divider" />
                <button className="dropdown-menu-item" onClick={() => { resetAllAdjustments(); setActiveMenu(null); }}>
                  <RotateCcw size={13} /><span>Reset Adjustments</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { resetCurrentAlgoParams(); setActiveMenu(null); }}>
                  <RotateCcw size={13} /><span>Reset Algorithm Parameters</span>
                </button>
                <div className="dropdown-divider" />
                <button className="dropdown-menu-item" onClick={() => { resetAll(); setActiveMenu(null); }}>
                  <RotateCcw size={13} /><span>Reset All</span>
                </button>
              </div>
            )}

          <button
            type="button"
            className={`switch-btn ${activeMenu === 'view' ? 'active' : ''}`}
            style={{ position: 'relative' }}
            onClick={() => toggleMenu('view')}
            onMouseEnter={() => activeMenu && activeMenu !== 'view' && setActiveMenu('view')}
          >
            View
          </button>
            {activeMenu === 'view' && (
              <div className="dropdown-menu-popover" role="menu">
                <button className="dropdown-menu-item" onClick={() => { handleZoomIn(); setActiveMenu(null); }}>
                  <ZoomIn size={13} /><span>Zoom In</span><span className="menu-shortcut">Ctrl+=</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { handleZoomOut(); setActiveMenu(null); }}>
                  <ZoomOut size={13} /><span>Zoom Out</span><span className="menu-shortcut">Ctrl+-</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { handleFit(); setActiveMenu(null); }}>
                  <Maximize2 size={13} /><span>Fit to Viewport</span><span className="menu-shortcut">0</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { handleResetZoomOneToOne(); setActiveMenu(null); }}>
                  <span>Actual Size</span><span className="menu-shortcut">1</span>
                </button>
                <div className="dropdown-divider" />
                <button className="dropdown-menu-item" onClick={() => { toggleBeforeAfter(); setActiveMenu(null); }}>
                  <span>Toggle Compare</span><span className="menu-shortcut">\</span>
                </button>
                <button className="dropdown-menu-item" onClick={() => { toggleFullScreen(); setActiveMenu(null); }}>
                  <span>Toggle Fullscreen</span><span className="menu-shortcut">F11</span>
                </button>
                <div className="dropdown-divider" />
                <div
                  ref={themesTriggerRef}
                  className={`dropdown-menu-item dropdown-submenu-trigger ${activeSubmenu === 'themes' ? 'active' : ''}`}
                  onMouseEnter={() => openSubmenu('themes', themesTriggerRef.current)}
                  onMouseLeave={scheduleCloseSubmenu}
                >
                  <span>Colour schemes</span>
                  <ChevronRight size={13} style={{ marginLeft: 'auto', color: 'var(--text-muted)' }} />
                </div>
                <div
                  ref={skinsTriggerRef}
                  className={`dropdown-menu-item dropdown-submenu-trigger ${activeSubmenu === 'skins' ? 'active' : ''}`}
                  onMouseEnter={() => openSubmenu('skins', skinsTriggerRef.current)}
                  onMouseLeave={scheduleCloseSubmenu}
                >
                  <span>UI Theme</span>
                  <ChevronRight size={13} style={{ marginLeft: 'auto', color: 'var(--text-muted)' }} />
                </div>
                {activeSubmenu &&
                  createPortal(
                    <div
                      className="dropdown-submenu-popover open df-portaled-themes-menu"
                      role="menu"
                      style={{
                        position: 'fixed',
                        top: `${submenuPos.top}px`,
                        left: `${submenuPos.left}px`,
                        maxHeight: '260px',
                        overflowY: 'auto',
                        overscrollBehavior: 'contain',
                        zIndex: 9999
                      }}
                      onMouseEnter={() => openSubmenu(activeSubmenu, activeSubmenu === 'themes' ? themesTriggerRef.current : skinsTriggerRef.current)}
                      onMouseLeave={scheduleCloseSubmenu}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {activeSubmenu === 'themes'
                        ? THEMES.map((theme) => (
                            <button
                              key={theme.id}
                              type="button"
                              className={`dropdown-menu-item ${activeTheme === theme.id ? 'selected' : ''}`}
                              onClick={() => {
                                setActiveTheme(theme.id);
                                setActiveMenu(null);
                                setActiveSubmenu(null);
                              }}
                            >
                              <span style={{ width: '14px', display: 'inline-flex', alignItems: 'center' }}>
                                {activeTheme === theme.id && <Check size={13} style={{ color: 'var(--text-main)' }} />}
                              </span>
                              <span>{theme.label}</span>
                            </button>
                          ))
                        : UI_SKINS.map((skin) => (
                            <button
                              key={skin.id}
                              type="button"
                              className={`dropdown-menu-item ${activeSkin === skin.id ? 'selected' : ''}`}
                              onClick={() => {
                                const next = withUiSkinDefaults(getStoredSettings(), skin.id);
                                saveStoredSettings(next);
                                setActiveSkin(skin.id);
                                setActiveMenu(null);
                                setActiveSubmenu(null);
                              }}
                            >
                              <span style={{ width: '14px', display: 'inline-flex', alignItems: 'center' }}>
                                {activeSkin === skin.id && <Check size={13} style={{ color: 'var(--text-main)' }} />}
                              </span>
                              <span>{skin.label}</span>
                            </button>
                          ))}
                    </div>,
                    document.body
                  )}
              </div>
            )}
        </div>
        </nav>
      </div>

      {/* Flexible draggable dynamic title / activity status slot (Windows/Linux Tauri) */}
      <TitleBarStatus />

      {/* Center: Single 3-part cycling VIEWPORT pill + Video pill in Animation mode */}
      <div className="topbar-center-controls" data-df-group="topbar-viewport-controls">
        <div className="topbar-control-group">
          <span className="strip-viewport-label">VIEWPORT:</span>
          <div className="segmented-switch topbar-viewport-switch" role="group" aria-label="Viewport Configuration">
            <Tooltip text="Live / Debounce update mode">
              <button
                type="button"
                className="switch-btn"
                onClick={toggleViewportUpdateMode}
              >
                {updateLabel}
              </button>
            </Tooltip>
            <Tooltip text="Full / Low / Mid preview quality">
              <button
                type="button"
                className="switch-btn"
                onClick={cyclePreviewQuality}
              >
                {qualityLabel}
              </button>
            </Tooltip>
            <Tooltip text="Still / Animated mode">
              <button
                type="button"
                className="switch-btn"
                onClick={toggleAppMode}
              >
                {modeLabel}
              </button>
            </Tooltip>
          </div>
        </div>

        {appMode === 'animation' && hasConfiguredAnimation && (
          <div className="topbar-control-group topbar-video-group">
            <span className="strip-viewport-label" style={{ textTransform: 'none' }}>Video:</span>
            <div className="segmented-switch topbar-viewport-switch" role="group" aria-label="Video Configuration">
              <Tooltip text="Standard / Looped playback">
                <button
                  type="button"
                  className="switch-btn"
                  onClick={toggleVideoPlaybackMode}
                >
                  {playbackLabel}
                </button>
              </Tooltip>
            </div>
          </div>
        )}
      </div>

      {/* Right: Dimensions & Render Time + Compare pill + Settings pill */}
      <div className="top-right-controls" data-df-group="topbar-status-actions">
        <div className="topbar-status-text">
          <span>{imageWidth > 0 ? `${imageWidth}×${imageHeight}` : 'Ready'}</span>
          <span>{lastRenderMs > 0 ? `${lastRenderMs.toFixed(1)}ms` : '<1ms'}</span>
        </div>

        <div className="segmented-switch topbar-compare-grid-switch" role="group" aria-label="Viewport Overlays">
          <Tooltip text="Toggle Before / After">
            <button
              type="button"
              className={`switch-btn ${showBeforeAfter ? 'active' : ''}`}
              onClick={toggleBeforeAfter}
            >
              Compare
            </button>
          </Tooltip>
          <Tooltip text="Open Settings">
            <button
              type="button"
              className={`switch-btn`}
              onClick={onOpenSettings}
            >
              Settings
            </button>
          </Tooltip>
        </div>
      </div>

      <ExportModal isOpen={isExportOpen} onClose={() => setIsExportOpen(false)} />
      <BatchProcessingModal isOpen={isBatchOpen} onClose={() => setIsBatchOpen(false)} />
      <SaveProjectModal isOpen={isSaveProjectOpen} onClose={() => setIsSaveProjectOpen(false)} />
      <ColourForgeModal isOpen={isColourForgeOpen} onClose={() => setIsColourForgeOpen(false)} />
    </header>
  );
};
