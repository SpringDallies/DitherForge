import React, { useState, useEffect, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import './styles/shell.css';
import './styles/logo.css';
import './styles/loading.css';
import { useAppStore } from './state/useAppStore';
import { TopMenuBar } from './components/TopMenuBar';
import { CenterViewport } from './components/CenterViewport';
import { RightSidebar } from './components/layout/RightSidebar';
import { AppContextMenu } from './components/AppContextMenu';
import { AlgorithmReferenceModal } from './components/AlgorithmReferenceModal';
import './styles/preferences.css';
import './styles/skins/index.css';
import { SettingsDialog, getStoredSettings, applyPerformanceSettings } from './components/dialogs/SettingsDialog';
import { FfmpegInstallModal } from './components/dialogs/FfmpegInstallModal';
import { ffmpegService } from './services/ffmpegService';
import { EngineBridge } from './services/EngineBridge';

export const App: React.FC = () => {
  const activeTheme = useAppStore((state) => state.activeTheme);
  const isFullScreen = useAppStore((state) => state.isFullScreen);
  const toggleFullScreen = useAppStore((state) => state.toggleFullScreen);
  const toasts = useAppStore((state) => state.toasts);
  const isManualOpen = useAppStore((state) => state.isManualOpen);
  const setIsManualOpen = useAppStore((state) => state.setIsManualOpen);
  const sidebarWidth = useAppStore((state) => state.sidebarWidth);
  const appMode = useAppStore((state) => state.appMode);
  const isFfmpegModalOpen = useAppStore((state) => state.isFfmpegModalOpen);
  const setIsFfmpegModalOpen = useAppStore((state) => state.setIsFfmpegModalOpen);
  const ffmpegStatus = useAppStore((state) => state.ffmpegStatus);
  const setFfmpegStatus = useAppStore((state) => state.setFfmpegStatus);
  const setActiveBackend = useAppStore((state) => state.setActiveBackend);
  const setBackendError = useAppStore((state) => state.setBackendError);

  useEffect(() => {
    if (EngineBridge.isTauri()) {
      invoke('show_main_window').catch(() => {});
    }

    if (EngineBridge.isTauri()) {
      EngineBridge.isRustAvailable()
        .then((ok) => {
          setActiveBackend(ok ? 'rust' : 'js');
          if (!ok) setBackendError('Rust IPC probe failed');
        })
        .catch((err) => {
          setActiveBackend('js');
          setBackendError(String(err ?? 'Rust IPC probe error'));
        });
    } else {
      setActiveBackend('js');
      setBackendError(null);
    }
  }, [setActiveBackend, setBackendError]);

  // Proactively query FFmpeg status on startup in Tauri desktop mode
  useEffect(() => {
    if (ffmpegService.isTauri()) {
      ffmpegService.getStatus().then((status) => {
        setFfmpegStatus(status);
      });
    }
  }, []);

  // When switching to Animation Mode:
  // 1. Check whether FFmpeg is installed and executable via `check_ffmpeg_status`.
  // 2. If available, initialize native video pipeline.
  // 3. If missing, display in-app installation prompt.
  useEffect(() => {
    if (appMode !== 'animation') return;
    if (ffmpegService.isTauri()) {
      ffmpegService.getStatus().then((status) => {
        setFfmpegStatus(status);
        if (!status?.ffmpeg_available) {
          setIsFfmpegModalOpen(true);
        }
      });
    }
  }, [appMode]);

  const [isPeekOpen, setIsPeekOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('settings') === 'true');

  // Seed default update mode from settings if update_mode is unset in localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem('ditherforge_update_mode');
      if (!stored) {
        const settings = getStoredSettings();
        if (settings.defaultUpdateMode) {
          useAppStore.getState().setUpdateMode(settings.defaultUpdateMode);
        }
      }
    } catch {}
  }, []);
  const peekTimerRef = useRef<number | null>(null);
  const prevThemeRef = useRef<string | null>(null);
  const themeSwitchTimerRef = useRef<number | null>(null);
  const lastClickPosRef = useRef<{ x: number; y: number } | null>(null);

  // Track last pointer click so the theme transition blooms directly from the chosen theme button
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      lastClickPosRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    return () => window.removeEventListener('pointerdown', onPointerDown, { capture: true });
  }, []);

  // Sync theme atomically on <html> & <body> inside a GPU-composited View Transition
  useEffect(() => {
    const root = document.documentElement;
    const applyThemeAttrs = () => {
      root.setAttribute('data-theme', activeTheme);
      document.body.setAttribute('data-theme', activeTheme);
    };

    if (prevThemeRef.current === null || prevThemeRef.current === activeTheme) {
      prevThemeRef.current = activeTheme;
      applyThemeAttrs();
      return;
    }
    prevThemeRef.current = activeTheme;

    const animsEnabled = root.getAttribute('data-animations') !== 'false';
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const startVT = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;

    if (animsEnabled && !reducedMotion && typeof startVT === 'function') {
      const origin = lastClickPosRef.current ?? { x: window.innerWidth * 0.5, y: 28 };
      const maxX = Math.max(origin.x, window.innerWidth - origin.x);
      const maxY = Math.max(origin.y, window.innerHeight - origin.y);
      const radius = Math.ceil(Math.hypot(maxX, maxY));
      root.style.setProperty('--theme-origin-x', `${Math.round(origin.x)}px`);
      root.style.setProperty('--theme-origin-y', `${Math.round(origin.y)}px`);
      root.style.setProperty('--theme-origin-r', `${radius}px`);
      try {
        const vt = startVT.call(document, () => {
          root.classList.add('df-theme-snap');
          applyThemeAttrs();
          void root.offsetHeight;
        });
        if (vt && vt.finished && typeof vt.finished.finally === 'function') {
          vt.finished.finally(() => {
            root.classList.remove('df-theme-snap');
          });
        } else {
          window.requestAnimationFrame(() => root.classList.remove('df-theme-snap'));
        }
        return;
      } catch {
        root.classList.remove('df-theme-snap');
      }
    }

    if (animsEnabled && !reducedMotion) {
      root.classList.add('df-theme-switching');
      if (themeSwitchTimerRef.current !== null) {
        window.clearTimeout(themeSwitchTimerRef.current);
      }
      themeSwitchTimerRef.current = window.setTimeout(() => {
        root.classList.remove('df-theme-switching');
        themeSwitchTimerRef.current = null;
      }, 260);
    }
    applyThemeAttrs();
  }, [activeTheme]);

  // Detect platform & runtime for CSS targeting (only Tauri WebKitGTK on Linux lacks reliable backdrop-filter)
  useEffect(() => {
    const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
    const isTauriRuntime =
      typeof window !== 'undefined' &&
      ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
    document.documentElement.setAttribute('data-runtime', isTauriRuntime ? 'tauri' : 'browser');
    if (/linux/i.test(platform)) {
      document.documentElement.setAttribute('data-platform', 'linux');
    } else if (/win/i.test(platform)) {
      document.documentElement.setAttribute('data-platform', 'windows');
    } else if (/mac/i.test(platform)) {
      document.documentElement.setAttribute('data-platform', 'macos');
    }
  }, []);

  // App-global console interception so Developer Settings logs survive
  // dialog open/close cycles (SettingsDialog unmounts when closed).
  const addDevLog = useAppStore((state) => state.addDevLog);
  useEffect(() => {
    const origLog = console.log.bind(console);
    const origWarn = console.warn.bind(console);
    const origError = console.error.bind(console);

    const pushLog = (level: 'info' | 'warn' | 'error', args: any[]) => {
      const msg = args
        .map((a) => {
          if (typeof a === 'string') {
            return a.length > 512 ? a.slice(0, 512) + '…' : a;
          }
          try {
            const str = JSON.stringify(a);
            return str.length > 512 ? str.slice(0, 512) + '…' : str;
          } catch {
            const fallback = String(a);
            return fallback.length > 512 ? fallback.slice(0, 512) + '…' : fallback;
          }
        })
        .join(' ');
      addDevLog(level, 'system', msg);
    };

    console.log = (...args: any[]) => {
      origLog(...args);
      pushLog('info', args);
    };
    console.warn = (...args: any[]) => {
      origWarn(...args);
      pushLog('warn', args);
    };
    console.error = (...args: any[]) => {
      origError(...args);
      pushLog('error', args);
    };

    return () => {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
    };
  }, [addDevLog]);

  // Sync performance settings (glass blur & shadows) with document root
  useEffect(() => {
    applyPerformanceSettings(getStoredSettings());

    const handleSettingsChanged = (e: Event) => {
      const customEvent = e as CustomEvent<any>;
      if (customEvent.detail) {
        applyPerformanceSettings(customEvent.detail);
      }
    };
    window.addEventListener('ditherforge_settings_changed', handleSettingsChanged);
    return () => window.removeEventListener('ditherforge_settings_changed', handleSettingsChanged);
  }, []);

  // Global Clipboard Image Paste Handler (Ctrl+V)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA'].includes(target?.tagName) || target?.isContentEditable) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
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
                useAppStore.getState().loadImageFromData(imgData, file.name || 'Pasted Image');
                const canvasArea = document.querySelector('.canvas-area');
                const sWidth = useAppStore.getState().sidebarWidth;
                if (canvasArea) {
                  useAppStore.getState().fitToViewport(canvasArea.clientWidth - (sWidth + 14), canvasArea.clientHeight - 38);
                }
              };
              img.src = event.target?.result as string;
            };
            reader.readAsDataURL(file);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  // Bind F11 to Full-Screen toggle (Requirement #3)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullScreen();
      }
      if (e.key === 'Escape' && isFullScreen) {
        toggleFullScreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullScreen, toggleFullScreen]);

  // Edge-peek logic in full-screen mode
  const handleMouseEnterPeek = () => {
    if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
    setIsPeekOpen(true);
  };

  const handleMouseLeavePeek = () => {
    peekTimerRef.current = window.setTimeout(() => {
      setIsPeekOpen(false);
    }, 1500);
  };

  useEffect(() => {
    return () => {
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
    };
  }, []);

  return (
    <div
      className={`app-container ${isFullScreen ? 'fullscreen' : ''} ${isPeekOpen ? 'peek-open' : ''}`}
    >
      {/* Full-screen Edge-Peek Zone */}
      {isFullScreen && (
        <div
          className="fullscreen-peek-zone"
          onMouseEnter={handleMouseEnterPeek}
          onMouseLeave={handleMouseLeavePeek}
        >
          {!isPeekOpen && (
            <div className="fullscreen-peek-tab" onClick={() => setIsPeekOpen(true)}>
              MENU  
            </div>
          )}
        </div>
      )}

      {/* Unified Single-Row Top Menu Bar & Custom TitleBar */}
      <div 
        className="topbar-wrapper"
        onMouseEnter={handleMouseEnterPeek} 
        onMouseLeave={handleMouseLeavePeek}
      >
        <TopMenuBar 
          onOpenManual={() => setIsManualOpen(true)} 
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </div>

      {/* Main Workspace Layout */}
      <div 
        className="workspace-container"
        data-df-region="workspace"
        style={{ '--sidebar-width': `${sidebarWidth}px` } as React.CSSProperties}
      >
        {/* Viewport (takes remaining width, canvas centered) */}
        <CenterViewport />

        {/* Single Right Floating Card (Algorithm, Adjustments, Palette, Effects Stack) */}
        <RightSidebar />
      </div>

      {/* Algorithm Reference Manual Modal */}
      <AlgorithmReferenceModal
        isOpen={isManualOpen}
        onClose={() => setIsManualOpen(false)}
      />

      {/* Preferences / Settings Modal */}
      <SettingsDialog
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />

      {/* FFmpeg Video Engine Installation / Status Modal */}
      <FfmpegInstallModal
        isOpen={isFfmpegModalOpen}
        onClose={() => setIsFfmpegModalOpen(false)}
        status={ffmpegStatus}
        onRefresh={async () => {
          const s = await ffmpegService.getStatus(true);
          setFfmpegStatus(s);
        }}
      />

      {/* Global Application Right-Click Context Menu */}
      <AppContextMenu
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenManual={() => setIsManualOpen(true)}
      />

      {/* Export / notification toasts */}
      <div
        className="toast-container"
        data-df-region="toasts"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="alert"
            className={`df-toast ${t.closing ? 'closing' : ''}`}
            data-df-control="toast"
            data-df-toast-type={t.type}
            onClick={() => {
              const { removeToast } = useAppStore.getState();
              removeToast(t.id);
            }}
          >
            <span className="df-toast-text">{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
