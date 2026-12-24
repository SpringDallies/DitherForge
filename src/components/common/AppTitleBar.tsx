import React, { useEffect, useState, useMemo } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { EngineBridge } from '../../services/EngineBridge';
import { useAppStore } from '../../state/useAppStore';
import { Tooltip } from './Tooltip';
// @ts-ignore
import { ALGORITHM_REGISTRY } from '../../dither-engine/algorithms.js';
import { CUSTOM_ALGORITHM_REGISTRY } from '../../algorithms/custom';
import { GLYPHFORGE_ALGORITHM_REGISTRY } from '../../algorithms/glyphforge';
import { LEGACY_ALGORITHM_REGISTRY } from '../../algorithms/legacy';

function getFriendlyAlgoName(algorithmId: string): string {
  if (!algorithmId || algorithmId === 'none') return 'Original';
  const norm = algorithmId.replace(/_/g, '-');
  const found =
    ALGORITHM_REGISTRY.find((a: any) => a.id === algorithmId || a.id === norm) ||
    CUSTOM_ALGORITHM_REGISTRY.find((a: any) => a.id === algorithmId || a.id === norm) ||
    GLYPHFORGE_ALGORITHM_REGISTRY.find((a: any) => a.id === algorithmId || a.id === norm) ||
    LEGACY_ALGORITHM_REGISTRY.find((a: any) => a.id === algorithmId || a.id === norm);
  const f = found as any;
  if (f && (f.name || f.label)) return f.name || f.label;
  return norm
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function isCustomTitlebarActive(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (!EngineBridge.isTauri()) return false;
  return !/mac/i.test(navigator.platform || navigator.userAgent || '');
}

/**
 * Compact macOS-style traffic-light window controls for the unified single-row
 * TitleBar/TopMenuBar on Windows & Linux Tauri builds.
 * Hover glyphs use Apple's exact hue-matched dark tints (never harsh black).
 */
export const TitleBarDots: React.FC = () => {
  const isActive = isCustomTitlebarActive();
  const isFullScreen = useAppStore((s) => s.isFullScreen);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFocused, setIsFocused] = useState(true);

  useEffect(() => {
    const root = document.documentElement;
    if (isActive && !isFullScreen) {
      root.setAttribute('data-custom-titlebar', 'true');
    } else {
      root.removeAttribute('data-custom-titlebar');
    }
    return () => {
      root.removeAttribute('data-custom-titlebar');
    };
  }, [isActive, isFullScreen]);

  useEffect(() => {
    if (!isActive) return;
    const win = getCurrentWindow();
    let mounted = true;
    let unlistenResize: (() => void) | null = null;
    let unlistenFocus: (() => void) | null = null;

    const syncMax = () => {
      win.isMaximized().then((m) => {
        if (mounted) setIsMaximized(m);
      }).catch(() => {});
    };

    syncMax();
    win.onResized(syncMax).then((fn) => {
      if (mounted) unlistenResize = fn;
      else fn();
    }).catch(() => {});

    win.onFocusChanged(({ payload }) => {
      if (mounted) setIsFocused(payload);
    }).then((fn) => {
      if (mounted) unlistenFocus = fn;
      else fn();
    }).catch(() => {});

    return () => {
      mounted = false;
      if (unlistenResize) unlistenResize();
      if (unlistenFocus) unlistenFocus();
    };
  }, [isActive]);

  if (!isActive || isFullScreen) return null;

  return (
    <div
      className={`app-titlebar-controls ${isFocused ? 'focused' : 'unfocused'}`}
      role="group"
      aria-label="Window Controls"
      onClick={(e) => e.stopPropagation()}
    >
      <Tooltip text="Close" side="bottom">
        <button
          type="button"
          className="app-titlebar-dot close"
          onClick={() => getCurrentWindow().close().catch(() => {})}
          aria-label="Close window"
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path
              d="M3.6 3.6L8.4 8.4M8.4 3.6L3.6 8.4"
              stroke="#460804"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </Tooltip>
      <Tooltip text="Minimize" side="bottom">
        <button
          type="button"
          className="app-titlebar-dot minimize"
          onClick={() => getCurrentWindow().minimize().catch(() => {})}
          aria-label="Minimize window"
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path
              d="M2.8 6H9.2"
              stroke="#90591D"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </Tooltip>
      <Tooltip text={isMaximized ? 'Restore' : 'Maximize'} side="bottom">
        <button
          type="button"
          className="app-titlebar-dot maximize"
          onClick={() => getCurrentWindow().toggleMaximize().catch(() => {})}
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
        >
          {isMaximized ? (
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M2.2 5.4L5.4 5.4L5.4 2.2Z" fill="#2A6218" />
              <path d="M9.8 6.6L6.6 6.6L6.6 9.8Z" fill="#2A6218" />
            </svg>
          ) : (
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M3.1 4.1L7.9 8.9L3.1 8.9Z" fill="#2A6218" />
              <path d="M8.9 7.9L4.1 3.1L8.9 3.1Z" fill="#2A6218" />
            </svg>
          )}
        </button>
      </Tooltip>
    </div>
  );
};

/**
 * Dynamic centered status/title & drag region embedded inside the single-row TopMenuBar.
 * Idle displays `Ditherforge — <Algorithm>` (default: `Ditherforge — Original`).
 */
export const TitleBarStatus: React.FC = () => {
  const isActive = isCustomTitlebarActive();
  const isFullScreen = useAppStore((s) => s.isFullScreen);
  const algorithmId = useAppStore((s) => s.algorithmId);
  const renderMode = useAppStore((s) => s.renderMode);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const appActivity = useAppStore((s) => s.appActivity);

  const model = useMemo(() => {
    const algoLabel = renderMode === 'ascii' ? 'ASCII' : getFriendlyAlgoName(algorithmId);

    if (
      appActivity.kind === 'decoding' ||
      appActivity.kind === 'encoding' ||
      appActivity.kind === 'exporting'
    ) {
      const phaseWord =
        appActivity.kind === 'decoding'
          ? 'Decoding'
          : appActivity.kind === 'encoding'
          ? 'Encoding'
          : 'Exporting';
      const fmtPart = appActivity.label ? ` ${appActivity.label}` : '';
      const framePart =
        appActivity.total && appActivity.total > 0
          ? ` ${appActivity.current ?? 0}/${appActivity.total}`
          : '';
      const pctPart = typeof appActivity.percent === 'number' ? ` · ${appActivity.percent}%` : '';
      return {
        primary: `${phaseWord}${fmtPart}${framePart}${pctPart}`,
        secondary: '',
        busy: true,
        playing: false,
        progress: typeof appActivity.percent === 'number' ? Math.max(0, Math.min(100, appActivity.percent)) : null,
      };
    }

    if (appActivity.kind === 'dithering') {
      return {
        primary: appActivity.label || 'Dithering…',
        secondary: algoLabel,
        busy: true,
        playing: false,
        progress: null,
      };
    }

    if (isPlaying) {
      return {
        primary: 'Playing',
        secondary: algoLabel,
        busy: false,
        playing: true,
        progress: null,
      };
    }

    return {
      primary: 'Ditherforge',
      secondary: algoLabel,
      busy: false,
      playing: false,
      progress: null,
    };
  }, [algorithmId, renderMode, isPlaying, appActivity]);

  if (!isActive || isFullScreen) return null;

  return (
    <>
      <div
        className={`topbar-drag-status ${model.busy ? 'is-busy' : ''}`}
        data-tauri-drag-region
        onDoubleClick={() => getCurrentWindow().toggleMaximize().catch(() => {})}
      >
        {(model.busy || model.playing) && (
          <span
            className={`app-titlebar-status-dot ${model.busy ? 'busy' : 'playing'}`}
            aria-hidden="true"
          />
        )}
        <span className="app-titlebar-title" data-tauri-drag-region>
          <span className="app-titlebar-primary" data-tauri-drag-region>
            {model.primary}
          </span>
          {model.secondary && (
            <>
              <span className="app-titlebar-sep" data-tauri-drag-region> — </span>
              <span className="app-titlebar-secondary" data-tauri-drag-region>
                {model.secondary}
              </span>
            </>
          )}
        </span>
      </div>
      {model.progress !== null && (
        <div
          className="app-titlebar-progress"
          style={{ width: `${model.progress}%` }}
          aria-hidden="true"
        />
      )}
    </>
  );
};
