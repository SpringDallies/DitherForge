import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';

export function getDevicePixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio;
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/**
 * Snaps a CSS pixel delta to the nearest physical display pixel boundary
 * so fractional DPR scaling (125%, 150%, etc.) never causes dither dot shimmer.
 */
export function snapToDevicePixel(value: number, dpr = getDevicePixelRatio()): number {
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.round(value * scale) / scale;
}

/**
 * Computes adjusted translate pan so the stage origin (unpannedEdge + renderPan)
 * lands on an exact integer physical screen pixel, compensating for fractional flex centering.
 */
export function snapPanForStageOrigin(
  rawPan: number,
  unpannedEdge: number,
  dpr = getDevicePixelRatio()
): number {
  if (!Number.isFinite(unpannedEdge)) {
    return snapToDevicePixel(rawPan, dpr);
  }
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const alignedOrigin = Math.round((unpannedEdge + rawPan) * scale) / scale;
  return alignedOrigin - unpannedEdge;
}

export function computeZoomStepFactor(deltaY: number): number {
  return deltaY < 0 ? 1.15 : 0.85;
}

export function computeCursorZoomPan(
  cursorOffsetFromStageCenter: number,
  currentPan: number,
  oldZoom: number,
  newZoom: number,
  dpr = getDevicePixelRatio()
): number {
  const ratio = oldZoom > 0 ? newZoom / oldZoom : 1;
  const next = cursorOffsetFromStageCenter - (cursorOffsetFromStageCenter - currentPan) * ratio;
  return snapToDevicePixel(next, dpr);
}

interface UseViewportTransformOptions {
  containerRef: React.RefObject<HTMLDivElement | null>;
  stageRef: React.RefObject<HTMLDivElement | null>;
  hasImage: boolean;
  imageWidth: number;
  imageHeight: number;
  zoom: number;
  panX: number;
  panY: number;
  setZoom: (z: number) => void;
  setPan: (x: number, y: number) => void;
  appMode: string;
  hasConfiguredAnimation: boolean;
  isElementUI: (el: Element | null) => boolean;
  isDraggingSplitter: boolean;
  selectedTrackId: string | null;
  setSelectedTrackId: (id: string | null) => void;
  getUnpannedStageCenter: (
    stageEl: HTMLDivElement | null,
    containerEl: HTMLDivElement
  ) => { x: number; y: number };
  storeGetState: () => {
    zoom: number;
    panX: number;
    panY: number;
  };
}

export function useViewportTransform({
  containerRef,
  stageRef,
  hasImage,
  imageWidth,
  imageHeight,
  zoom,
  panX,
  panY,
  setZoom,
  setPan,
  appMode,
  hasConfiguredAnimation,
  isElementUI,
  isDraggingSplitter,
  selectedTrackId,
  setSelectedTrackId,
  getUnpannedStageCenter,
  storeGetState,
}: UseViewportTransformOptions) {
  const [dpr, setDpr] = useState<number>(getDevicePixelRatio);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [isSpaceHeld, setIsSpaceHeld] = useState<boolean>(false);
  const [stageOrigin, setStageOrigin] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  const isDraggingRef = useRef<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panRef = useRef<{ x: number; y: number }>({ x: panX, y: panY });
  const rafIdRef = useRef<number | null>(null);
  const stageOriginRef = useRef<{ left: number; top: number }>({ left: 0, top: 0 });
  const appliedRenderPanRef = useRef<{ x: number; y: number }>({ x: panX, y: panY });
  const dprRef = useRef<number>(dpr);
  dprRef.current = dpr;

  useEffect(() => {
    if (!isDraggingRef.current) {
      panRef.current = { x: panX, y: panY };
    }
  }, [panX, panY]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setDpr(getDevicePixelRatio());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const measureStageOrigin = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const applied = appliedRenderPanRef.current;
    const unpannedLeft = rect.left - applied.x;
    const unpannedTop = rect.top - applied.y;
    const prev = stageOriginRef.current;
    if (
      Math.abs(prev.left - unpannedLeft) > 0.02 ||
      Math.abs(prev.top - unpannedTop) > 0.02
    ) {
      const next = { left: unpannedLeft, top: unpannedTop };
      stageOriginRef.current = next;
      setStageOrigin(next);
    }
  }, [stageRef]);

  useLayoutEffect(() => {
    if (!hasImage) return;
    measureStageOrigin();
  }, [hasImage, imageWidth, imageHeight, appMode, hasConfiguredAnimation, zoom, measureStageOrigin]);

  useEffect(() => {
    const container = containerRef.current;
    const stageEl = stageRef.current;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => measureStageOrigin())
        : null;
    if (ro) {
      if (container) ro.observe(container);
      if (stageEl) ro.observe(stageEl);
    }
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measureStageOrigin();
      });
    }
    window.addEventListener('resize', measureStageOrigin);
    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', measureStageOrigin);
    };
  }, [containerRef, stageRef, hasImage, measureStageOrigin]);

  useEffect(() => {
    const isInputTarget = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      return (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
        el.isContentEditable ||
        Boolean(el.closest('input, textarea, select, [contenteditable="true"]'))
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && appMode !== 'animation' && !e.repeat && !isInputTarget(e.target)) {
        setIsSpaceHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setIsSpaceHeld(false);
    };
    const onBlur = () => setIsSpaceHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [appMode]);

  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const targetEl = e.target instanceof Element ? e.target : (e.target as Node)?.parentElement;
      if (
        selectedTrackId &&
        (!targetEl ||
          (!targetEl.closest('.df-timeline-bar') &&
            !targetEl.closest('.df-floating-property-editor') &&
            !targetEl.closest('.df-add-track-fab') &&
            !targetEl.closest('.dropdown-menu-popover') &&
            !targetEl.closest('.custom-dropdown-panel')))
      ) {
        setSelectedTrackId(null);
      }
      if (e.button !== 0 && e.button !== 1) return;
      if (isDraggingSplitter) return;
      if (e.button === 0 && isElementUI(targetEl)) return;
      if (!hasImage) return;

      e.preventDefault();
      isDraggingRef.current = true;
      setIsPanning(true);
      dragStartRef.current = {
        x: e.clientX - panRef.current.x,
        y: e.clientY - panRef.current.y,
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}

      if (containerRef.current) {
        containerRef.current.style.cursor = 'grabbing';
      }
    },
    [hasImage, isDraggingSplitter, selectedTrackId, setSelectedTrackId, isElementUI, containerRef]
  );

  const handleViewportPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      const curDpr = dprRef.current;
      const snappedX = snapToDevicePixel(e.clientX - dragStartRef.current.x, curDpr);
      const snappedY = snapToDevicePixel(e.clientY - dragStartRef.current.y, curDpr);
      panRef.current = { x: snappedX, y: snappedY };

      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          if (stageRef.current) {
            const currentZoom = storeGetState().zoom;
            const orig = stageOriginRef.current;
            const renderX = snapPanForStageOrigin(panRef.current.x, orig.left, curDpr);
            const renderY = snapPanForStageOrigin(panRef.current.y, orig.top, curDpr);
            appliedRenderPanRef.current = { x: renderX, y: renderY };
            stageRef.current.style.transform = `translate3d(${renderX}px, ${renderY}px, 0) scale(${currentZoom / 100})`;
          }
        });
      }
    },
    [stageRef, storeGetState]
  );

  const handleViewportPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      setIsPanning(false);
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
      setPan(panRef.current.x, panRef.current.y);
    },
    [containerRef, setPan]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleNativeWheel = (e: WheelEvent) => {
      if (isElementUI(e.target as Element)) return;
      e.preventDefault();
      if (!hasImage) return;

      const state = storeGetState();
      const factor = computeZoomStepFactor(e.deltaY);
      const newZoom = Math.max(10, Math.min(3200, Math.round(state.zoom * factor)));
      if (newZoom === state.zoom) return;

      const center = getUnpannedStageCenter(stageRef.current, container);
      const cursorX = e.clientX - center.x;
      const cursorY = e.clientY - center.y;
      const curDpr = dprRef.current;

      const newPanX = computeCursorZoomPan(cursorX, state.panX, state.zoom, newZoom, curDpr);
      const newPanY = computeCursorZoomPan(cursorY, state.panY, state.zoom, newZoom, curDpr);

      panRef.current = { x: newPanX, y: newPanY };
      setZoom(newZoom);
      setPan(newPanX, newPanY);
    };

    container.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleNativeWheel);
  }, [containerRef, stageRef, hasImage, isElementUI, getUnpannedStageCenter, storeGetState, setZoom, setPan]);

  const snappedRenderPanX = snapPanForStageOrigin(panX, stageOrigin.left, dpr);
  const snappedRenderPanY = snapPanForStageOrigin(panY, stageOrigin.top, dpr);
  appliedRenderPanRef.current = { x: snappedRenderPanX, y: snappedRenderPanY };

  return {
    dpr,
    isPanning,
    isSpaceHeld,
    snappedRenderPanX,
    snappedRenderPanY,
    handleViewportPointerDown,
    handleViewportPointerMove,
    handleViewportPointerUp,
  };
}
