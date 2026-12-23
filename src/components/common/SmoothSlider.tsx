import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface SmoothSliderProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  thumbWidth?: number;
}

const DRAG_EMIT_INTERVAL_MS = 64;

function snapToStep(raw: number, min: number, max: number, step?: number | string): number {
  const clamped = Math.max(min, Math.min(max, raw));
  const numStep = step !== undefined && step !== 'any' ? Number(step) : 0;
  if (!numStep || numStep <= 0 || Number.isNaN(numStep)) return clamped;
  const steps = Math.round((clamped - min) / numStep);
  const snapped = min + steps * numStep;
  const decimals = (String(numStep).split('.')[1] || '').length;
  return Number(Math.max(min, Math.min(max, snapped)).toFixed(decimals));
}

/**
 * Drop-in replacement for `<input type="range" className="control-slider" />`
 * that tracks cursor velocity during drag and smoothly animates through
 * skipped frames instead of teleporting directly to the cursor.
 */
export const SmoothSlider = React.forwardRef<HTMLInputElement, SmoothSliderProps>(
  (
    {
      className = 'control-slider',
      min = 0,
      max = 100,
      step,
      value,
      defaultValue,
      style,
      disabled,
      thumbWidth = 10,
      onChange,
      onPointerDown,
      onPointerUp,
      onDoubleClick,
      ...rest
    },
    forwardedRef,
  ) => {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const thumbRef = useRef<HTMLDivElement | null>(null);

    const numMin = Number(min) || 0;
    const rawMax = Number(max);
    const numMax = !Number.isNaN(rawMax) ? rawMax : 100;
    const span = numMax - numMin || 1;
    const rawVal = value !== undefined ? Number(value) : Number(defaultValue ?? numMin);
    const targetPct = Math.max(0, Math.min(100, ((rawVal - numMin) / span) * 100));

    const [isDragging, setIsDragging] = useState(false);
    const isDraggingRef = useRef(false);
    const pointerPctRef = useRef(targetPct);
    const currentPctRef = useRef(targetPct);
    const targetPctRef = useRef(targetPct);

    // Cursor speed tracking (in % per ms) for smooth catch-up across skipped frames
    const lastClientXRef = useRef(0);
    const lastMoveTimeRef = useRef(0);
    const lastFrameTimeRef = useRef(0);
    const dragSpeedPctPerMsRef = useRef(0);

    const rafRef = useRef<number | null>(null);
    const pendingEmitTimerRef = useRef<number | null>(null);
    const wrapLeftRef = useRef<number>(0);
    const wrapWidthRef = useRef<number>(0);

    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const lastEmittedValRef = useRef<string | undefined>(
      value !== undefined ? String(value) : undefined,
    );
    const lastEmitTimeRef = useRef<number>(0);

    targetPctRef.current = targetPct;
    if (!isDraggingRef.current && value !== undefined) {
      lastEmittedValRef.current = String(value);
    }

    const applyVisuals = useCallback(
      (pct: number) => {
        const clamped = Math.max(0, Math.min(100, pct));
        if (inputRef.current) {
          inputRef.current.style.setProperty('--slider-fill', `${clamped.toFixed(2)}%`);
        }
        if (thumbRef.current) {
          const width = wrapWidthRef.current || wrapRef.current?.clientWidth || 0;
          if (width > 0) {
            const usable = Math.max(0, width - thumbWidth);
            const xPx = (clamped / 100) * usable;
            thumbRef.current.style.transform = `translate3d(${xPx.toFixed(2)}px, -50%, 0)`;
          } else {
            const offsetPx = (clamped / 100) * thumbWidth;
            thumbRef.current.style.transform = `translate3d(calc(${clamped.toFixed(2)}% - ${offsetPx.toFixed(2)}px), -50%, 0)`;
          }
        }
      },
      [thumbWidth],
    );

    const emitForPct = useCallback(
      (pct: number, force = false) => {
        const input = inputRef.current;
        if (!input) return;
        const raw = numMin + (pct / 100) * span;
        const snapped = snapToStep(raw, numMin, numMax, step);
        const valStr = String(snapped);
        if (valStr === lastEmittedValRef.current) return;

        const now = performance.now();
        if (!force && now - lastEmitTimeRef.current < DRAG_EMIT_INTERVAL_MS) return;

        input.value = valStr;
        lastEmittedValRef.current = valStr;
        lastEmitTimeRef.current = now;
        targetPctRef.current = Math.max(0, Math.min(100, ((snapped - numMin) / span) * 100));
        const syntheticEvent = {
          target: input,
          currentTarget: input,
        } as React.ChangeEvent<HTMLInputElement>;
        if (force) {
          if (pendingEmitTimerRef.current !== null) {
            window.clearTimeout(pendingEmitTimerRef.current);
            pendingEmitTimerRef.current = null;
          }
          onChangeRef.current?.(syntheticEvent);
        } else {
          if (pendingEmitTimerRef.current !== null) {
            window.clearTimeout(pendingEmitTimerRef.current);
          }
          // Defer store/React update to a macrotask so the current rAF paint finishes first
          pendingEmitTimerRef.current = window.setTimeout(() => {
            pendingEmitTimerRef.current = null;
            onChangeRef.current?.(syntheticEvent);
          }, 0);
        }
      },
      [numMin, numMax, span, step],
    );

    const cancelAnim = useCallback(() => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    }, []);

    const startAnim = useCallback((restart = false) => {
      if (restart) {
        cancelAnim();
      } else if (rafRef.current !== null) {
        return;
      }
      lastFrameTimeRef.current = performance.now();
      const tick = (now: number) => {
        const dtSec = Math.max(0.001, Math.min(0.05, (now - lastFrameTimeRef.current) / 1000));
        lastFrameTimeRef.current = now;

        const destPct = isDraggingRef.current ? pointerPctRef.current : targetPctRef.current;
        const cur = currentPctRef.current;
        const diff = destPct - cur;

        if (Math.abs(diff) < 0.04) {
          currentPctRef.current = destPct;
          applyVisuals(destPct);
          if (isDraggingRef.current) {
            emitForPct(destPct, true);
          }
          rafRef.current = null;
          return;
        }

        // Frame-rate-independent exponential glide (consistent across 60/120/144Hz, zero step jitter)
        const k = 1 - Math.exp(-dtSec * 24);
        const next = cur + diff * k;

        currentPctRef.current = next;
        applyVisuals(next);

        // Emit intermediate frames during live drag (throttled so React never starves the GPU loop)
        if (isDraggingRef.current) {
          emitForPct(next, false);
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }, [applyVisuals, cancelAnim, emitForPct]);

    useEffect(() => {
      if (!isDraggingRef.current) {
        startAnim(false);
      }
    }, [targetPct, startAnim]);

    useEffect(() => {
      const el = wrapRef.current;
      if (el) {
        wrapWidthRef.current = el.clientWidth;
      }
      currentPctRef.current = targetPct;
      applyVisuals(targetPct);

      let ro: ResizeObserver | null = null;
      if (el && typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          wrapWidthRef.current = el.clientWidth;
          applyVisuals(currentPctRef.current);
        });
        ro.observe(el);
      }

      return () => {
        ro?.disconnect();
        cancelAnim();
        if (pendingEmitTimerRef.current !== null) {
          window.clearTimeout(pendingEmitTimerRef.current);
          pendingEmitTimerRef.current = null;
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const updatePointerFromClientX = useCallback(
      (clientX: number, trackSpeed: boolean, refreshRect = false): number => {
        const el = wrapRef.current;
        if (!el) return pointerPctRef.current;
        if (refreshRect || wrapWidthRef.current <= 0) {
          const rect = el.getBoundingClientRect();
          wrapLeftRef.current = rect.left;
          wrapWidthRef.current = rect.width;
        }
        const width = wrapWidthRef.current;
        if (width <= 0) return pointerPctRef.current;

        const usable = Math.max(1, width - thumbWidth);
        const rawPx = clientX - wrapLeftRef.current - thumbWidth / 2;
        const pct = Math.max(0, Math.min(100, (rawPx / usable) * 100));

        const now = performance.now();
        if (trackSpeed && lastMoveTimeRef.current > 0) {
          const dt = Math.max(4, now - lastMoveTimeRef.current);
          const dxPct = Math.abs(pct - pointerPctRef.current);
          const instantPctPerMs = dxPct / dt;
          dragSpeedPctPerMsRef.current =
            dragSpeedPctPerMsRef.current * 0.5 + instantPctPerMs * 0.5;
        }
        lastClientXRef.current = clientX;
        lastMoveTimeRef.current = now;
        return pct;
      },
      [thumbWidth],
    );

    const setRefs = useCallback(
      (node: HTMLInputElement | null) => {
        inputRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const handleWrapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || e.button !== 0) return;
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      isDraggingRef.current = true;
      setIsDragging(true);
      lastClientXRef.current = e.clientX;
      lastMoveTimeRef.current = performance.now();
      dragSpeedPctPerMsRef.current = 0.4;
      const pct = updatePointerFromClientX(e.clientX, false, true);
      pointerPctRef.current = pct;
      startAnim(false);
      if (inputRef.current) {
        onPointerDown?.({
          ...e,
          target: inputRef.current,
          currentTarget: inputRef.current,
        } as unknown as React.PointerEvent<HTMLInputElement>);
      }
    };

    const handleWrapPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current || disabled) return;
      const pct = updatePointerFromClientX(e.clientX, true);
      pointerPctRef.current = pct;
      startAnim();
    };

    const handleWrapPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      const pct = updatePointerFromClientX(e.clientX, false, true);
      pointerPctRef.current = pct;
      isDraggingRef.current = false;
      setIsDragging(false);
      emitForPct(pct, true);
      startAnim(false);
      if (inputRef.current) {
        onPointerUp?.({
          ...e,
          target: inputRef.current,
          currentTarget: inputRef.current,
        } as unknown as React.PointerEvent<HTMLInputElement>);
      }
    };

    const handleNativeKeyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (isDraggingRef.current) return;
      lastEmittedValRef.current = e.target.value;
      onChangeRef.current?.(e);
    };

    const cleanStyle = style
      ? (() => {
          const copy = { ...style } as Record<string, unknown>;
          delete copy['--slider-fill'];
          return copy as React.CSSProperties;
        })()
      : undefined;

    return (
      <div
        ref={wrapRef}
        className={`smooth-slider-wrap${isDragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
        onPointerDown={handleWrapPointerDown}
        onPointerMove={handleWrapPointerMove}
        onPointerUp={handleWrapPointerUp}
        onPointerCancel={handleWrapPointerUp}
        onDoubleClick={onDoubleClick as unknown as React.MouseEventHandler<HTMLDivElement>}
      >
        <input
          ref={setRefs}
          type="range"
          className={`${className} smooth-slider-native`}
          min={min}
          max={max}
          step={step}
          value={value}
          defaultValue={defaultValue}
          disabled={disabled}
          style={cleanStyle}
          onChange={handleNativeKeyChange}
          {...rest}
        />
        <div ref={thumbRef} className="smooth-slider-thumb" aria-hidden="true" />
      </div>
    );
  },
);

SmoothSlider.displayName = 'SmoothSlider';
