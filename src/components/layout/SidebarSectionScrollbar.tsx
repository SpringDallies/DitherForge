import React, { useCallback, useEffect, useRef, useState } from 'react';
import type Lenis from 'lenis';

export interface SectionMarker {
  id: string;
  label: string;
  scrollTarget: number;
  /** Exact 0..100% progress along the sidebar */
  pct: number;
  /** Nearest rung index on the vernier line wheel */
  rungIndex: number;
}

export interface SidebarSectionScrollbarProps {
  scrollWrapperRef: React.RefObject<HTMLDivElement | null>;
  scrollContentRef: React.RefObject<HTMLDivElement | null>;
  lenisRef?: React.RefObject<Lenis | null>;
}

const RUNG_COUNT = 27;
const HOVER_REVEAL_DELAY_MS = 500;
const HOVER_HIDE_GRACE_MS = 500;
const SCROLL_KEEP_ALIVE_MS = 1200;
const RIGHT_EDGE_TRIGGER_PX = 28;
const RIGHT_EDGE_KEEP_PX = 56;
/** Subtle detent radius (px) so snapping assists gently without feeling sticky */
const SNAP_THRESHOLD_PX = 5;

const RUNG_INDICES = Array.from({ length: RUNG_COUNT }, (_, i) => i);

function extractSectionLabel(header: HTMLElement): string {
  const titleEl = header.querySelector('.section-title-text');
  const raw =
    titleEl?.textContent ||
    header.querySelector('h2, h3, span')?.textContent ||
    header.textContent ||
    '';
  return raw.trim().replace(/\s+/g, ' ');
}

export const SidebarSectionScrollbar: React.FC<SidebarSectionScrollbarProps> = ({
  scrollWrapperRef,
  scrollContentRef,
  lenisRef,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const dialRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);
  const rungRefs = useRef<(HTMLDivElement | null)[]>([]);

  const [visible, setVisible] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [labelText, setLabelText] = useState('');
  const [isSnapped, setIsSnapped] = useState(false);

  const visibleRef = useRef(false);
  const isDraggingRef = useRef(false);
  const isHoveringRailRef = useRef(false);
  const hoverTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const measureRafRef = useRef<number | null>(null);
  const animRafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  const sectionsRef = useRef<SectionMarker[]>([]);
  const sectionRungSetRef = useRef<Set<number>>(new Set());

  // Target vs smoothed animation states (zero React re-renders during motion)
  const targetProgressRef = useRef(0);
  const displayProgressRef = useRef(0);
  const targetHoverPctRef = useRef<number | null>(null);
  const hoverMixRef = useRef(0); // 0..1 smooth envelope so leaving relaxes gracefully
  const displayHoverPctRef = useRef(50);
  const targetLabelPctRef = useRef(0);
  const displayLabelPctRef = useRef(0);
  const snappedRungRef = useRef<number | null>(null);
  const dialVelPctPerSecRef = useRef(0);
  const dialLastMoveTimeRef = useRef(0);
  const dialLastPctRef = useRef(0);

  const curWidthsRef = useRef<Float32Array>(new Float32Array(RUNG_COUNT).fill(5));
  const curOpacitiesRef = useRef<Float32Array>(new Float32Array(RUNG_COUNT).fill(0.2));

  visibleRef.current = visible;
  isDraggingRef.current = isDragging;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const stopAnimLoop = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    lastFrameTimeRef.current = 0;
  }, []);

  // Frame-rate-independent smooth DOM physics loop (stops itself automatically at rest)
  const stepAnimation = useCallback((now: number) => {
    const dt = lastFrameTimeRef.current
      ? Math.min(0.05, Math.max(0.001, (now - lastFrameTimeRef.current) / 1000))
      : 1 / 60;
    lastFrameTimeRef.current = now;

    // Smooth exponential approach (zero bounce/elasticity)
    const kProgress = 1 - Math.exp(-dt * (isDraggingRef.current ? 15 : 18));
    const kHoverMix = 1 - Math.exp(-dt * (targetHoverPctRef.current !== null ? 14 : 6.5));
    const kHoverPct = 1 - Math.exp(-dt * 18);
    const kRung = 1 - Math.exp(-dt * 13);
    const kLabel = 1 - Math.exp(-dt * 15);

    const prevProg = displayProgressRef.current;
    displayProgressRef.current = prevProg + (targetProgressRef.current - prevProg) * kProgress;
    let moving = Math.abs(targetProgressRef.current - displayProgressRef.current) > 0.0005;
    if (!moving) displayProgressRef.current = targetProgressRef.current;

    const targetMix = targetHoverPctRef.current !== null ? 1 : 0;
    hoverMixRef.current += (targetMix - hoverMixRef.current) * kHoverMix;
    if (Math.abs(targetMix - hoverMixRef.current) > 0.004) {
      moving = true;
    } else {
      hoverMixRef.current = targetMix;
    }

    if (targetHoverPctRef.current !== null) {
      const diff = targetHoverPctRef.current - displayHoverPctRef.current;
      displayHoverPctRef.current += diff * kHoverPct;
      if (Math.abs(diff) > 0.15) moving = true;
      else displayHoverPctRef.current = targetHoverPctRef.current;
    }

    if (labelRef.current) {
      const labelDiff = targetLabelPctRef.current - displayLabelPctRef.current;
      displayLabelPctRef.current += labelDiff * kLabel;
      if (Math.abs(labelDiff) > 0.08) moving = true;
      else displayLabelPctRef.current = targetLabelPctRef.current;
      const clampedLabel = Math.max(6, Math.min(94, displayLabelPctRef.current));
      labelRef.current.style.top = `${clampedLabel.toFixed(2)}%`;
    }

    const needlePct = displayProgressRef.current * 100;
    const hoverPct = displayHoverPctRef.current;
    const hoverMix = hoverMixRef.current;
    const dragging = isDraggingRef.current;
    const snappedRung = snappedRungRef.current;
    const secRungs = sectionRungSetRef.current;
    const curW = curWidthsRef.current;
    const curO = curOpacitiesRef.current;

    for (let i = 0; i < RUNG_COUNT; i++) {
      const el = rungRefs.current[i];
      if (!el) continue;

      const rungPct = (i / (RUNG_COUNT - 1)) * 100;
      const dScroll = Math.abs(rungPct - needlePct);
      const gScroll = Math.exp(-(dScroll * dScroll) / 88);

      const dHover = Math.abs(rungPct - hoverPct);
      const gHover = Math.exp(-(dHover * dHover) / 118) * hoverMix;

      const isSectionRung = secRungs.has(i);
      const isExactSnap = dragging && snappedRung === i;

      let targetW = 5 + gScroll * 16 + gHover * 10 * (1 - 0.5 * gScroll);
      if (dragging && isSectionRung && gScroll < 0.5) {
        targetW = Math.max(targetW, 9);
      }
      if (isExactSnap) {
        targetW = 24;
      }

      const targetO = isExactSnap
        ? 1
        : Math.min(
            1,
            (dragging && isSectionRung ? 0.52 : 0.2) + gScroll * 0.8 + gHover * 0.44,
          );

      const nextW = curW[i] + (targetW - curW[i]) * kRung;
      const nextO = curO[i] + (targetO - curO[i]) * kRung;
      if (Math.abs(targetW - nextW) > 0.06 || Math.abs(targetO - nextO) > 0.005) {
        moving = true;
      }
      curW[i] = Math.abs(targetW - nextW) > 0.06 ? nextW : targetW;
      curO[i] = Math.abs(targetO - nextO) > 0.005 ? nextO : targetO;

      const isNeedlePeak = gScroll > 0.72 || isExactSnap;
      const isMajorBand = gScroll > 0.35;

      el.style.width = `${curW[i].toFixed(2)}px`;
      el.style.opacity = curO[i].toFixed(3);
      el.style.height = isExactSnap || gScroll > 0.82 ? '2px' : '1.5px';
      el.classList.toggle('is-needle', isNeedlePeak);
      el.classList.toggle('is-crest', isMajorBand && !isNeedlePeak);
      el.classList.toggle('is-section', dragging && isSectionRung && !isNeedlePeak);
      el.classList.toggle('is-snapped', isExactSnap);
    }

    if (moving) {
      animRafRef.current = window.requestAnimationFrame(stepAnimation);
    } else {
      animRafRef.current = null;
      lastFrameTimeRef.current = 0;
    }
  }, []);

  const kickAnimLoop = useCallback(() => {
    if (animRafRef.current !== null) return;
    lastFrameTimeRef.current = 0;
    animRafRef.current = window.requestAnimationFrame(stepAnimation);
  }, [stepAnimation]);

  const scheduleHide = useCallback(
    (delayMs: number) => {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        if (!isDraggingRef.current && !isHoveringRailRef.current) {
          targetHoverPctRef.current = null;
          snappedRungRef.current = null;
          kickAnimLoop();
          setVisible(false);
          setLabelText('');
          setIsSnapped(false);
        }
      }, delayMs);
    },
    [clearHideTimer, kickAnimLoop],
  );

  const syncProgressFromDOM = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;
    const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
    const stage = wrapper.parentElement;
    if (stage && stage.classList.contains('sidebar-scroll-stage')) {
      const nextTop = wrapper.scrollTop > 1;
      const nextBottom = maxScroll > 1 && wrapper.scrollTop < maxScroll - 1;
      if (edgeTopRef.current !== nextTop) {
        edgeTopRef.current = nextTop;
        stage.toggleAttribute('data-edge-top', nextTop);
      }
      if (edgeBottomRef.current !== nextBottom) {
        edgeBottomRef.current = nextBottom;
        stage.toggleAttribute('data-edge-bottom', nextBottom);
      }
    }
    targetProgressRef.current = maxScroll > 0 ? Math.max(0, Math.min(1, wrapper.scrollTop / maxScroll)) : 0;
    if (visibleRef.current || isDraggingRef.current) {
      kickAnimLoop();
      // Keep the dial alive while actively scrolling if it was already revealed by hover (never reveal from hidden)
      if (visibleRef.current && !isHoveringRailRef.current && !isDraggingRef.current) {
        scheduleHide(SCROLL_KEEP_ALIVE_MS);
      }
    } else {
      displayProgressRef.current = targetProgressRef.current;
    }
  }, [scrollWrapperRef, kickAnimLoop, scheduleHide]);

  const measureSections = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    const content = scrollContentRef.current;
    if (!wrapper || !content) return;

    const scrollH = wrapper.scrollHeight;
    const clientH = wrapper.clientHeight;
    const maxScroll = Math.max(0, scrollH - clientH);
    const overflows = maxScroll > 8;
    setIsOverflowing(overflows);

    const stage = wrapper.parentElement;
    if (stage && stage.classList.contains('sidebar-scroll-stage')) {
      const nextTop = overflows && wrapper.scrollTop > 1;
      const nextBottom = overflows && wrapper.scrollTop < maxScroll - 1;
      if (edgeTopRef.current !== nextTop) {
        edgeTopRef.current = nextTop;
        stage.toggleAttribute('data-edge-top', nextTop);
      }
      if (edgeBottomRef.current !== nextBottom) {
        edgeBottomRef.current = nextBottom;
        stage.toggleAttribute('data-edge-bottom', nextBottom);
      }
    }

    if (!overflows) {
      sectionsRef.current = [];
      sectionRungSetRef.current = new Set();
      targetProgressRef.current = 0;
      displayProgressRef.current = 0;
      return;
    }

    const p = Math.max(0, Math.min(1, wrapper.scrollTop / Math.max(1, maxScroll)));
    targetProgressRef.current = p;
    if (!visibleRef.current && !isDraggingRef.current) {
      displayProgressRef.current = p;
    }

    const wrapperRect = wrapper.getBoundingClientRect();
    const curScroll = wrapper.scrollTop;
    const headers = Array.from(content.querySelectorAll<HTMLElement>('.section-header'));
    const next: SectionMarker[] = [];
    const rungSet = new Set<number>();

    headers.forEach((el, idx) => {
      if (el.offsetParent === null) return;
      const label = extractSectionLabel(el);
      if (!label) return;
      const rect = el.getBoundingClientRect();
      const rawTop = Math.max(0, rect.top - wrapperRect.top + curScroll - 10);
      const scrollTarget = Math.min(maxScroll, rawTop);
      const pct = (scrollTarget / Math.max(1, maxScroll)) * 100;
      const rungIndex = Math.max(
        0,
        Math.min(RUNG_COUNT - 1, Math.round((pct / 100) * (RUNG_COUNT - 1))),
      );
      rungSet.add(rungIndex);
      next.push({
        id: `sec-${idx}`,
        label,
        scrollTarget,
        pct: (rungIndex / (RUNG_COUNT - 1)) * 100,
        rungIndex,
      });
    });

    sectionsRef.current = next;
    sectionRungSetRef.current = rungSet;
    if (visibleRef.current || isDraggingRef.current) {
      kickAnimLoop();
    }
  }, [scrollWrapperRef, scrollContentRef, kickAnimLoop]);

  const scheduleMeasure = useCallback(() => {
    if (measureRafRef.current !== null) return;
    measureRafRef.current = window.requestAnimationFrame(() => {
      measureRafRef.current = null;
      measureSections();
    });
  }, [measureSections]);

  const boundWrapperRef = useRef<HTMLDivElement | null>(null);
  const boundContentRef = useRef<HTMLDivElement | null>(null);
  const edgeTopRef = useRef<boolean | null>(null);
  const edgeBottomRef = useRef<boolean | null>(null);
  const [domNonce, setDomNonce] = useState(0);

  // Re-attach scroll/wheel listeners and observers if the DOM nodes are swapped (e.g., HMR)
  useEffect(() => {
    if (
      (boundWrapperRef.current && scrollWrapperRef.current !== boundWrapperRef.current) ||
      (boundContentRef.current && scrollContentRef.current !== boundContentRef.current)
    ) {
      setDomNonce((n) => n + 1);
    }
  });

  // Keep needle synced when scrolling (but NEVER reveal the wheel on scroll)
  useEffect(() => {
    const wrapper = scrollWrapperRef.current;
    const content = scrollContentRef.current;
    if (!wrapper || !content) return;
    boundWrapperRef.current = wrapper;
    boundContentRef.current = content;

    measureSections();

    const onScroll = () => syncProgressFromDOM();
    const onWrapperWheel = () => {
      // Keep the dial visible while scrolling if hover already opened it (even at top/bottom edge)
      if (visibleRef.current && !isHoveringRailRef.current && !isDraggingRef.current) {
        scheduleHide(SCROLL_KEEP_ALIVE_MS);
      }
    };
    wrapper.addEventListener('scroll', onScroll, { passive: true });
    wrapper.addEventListener('wheel', onWrapperWheel, { passive: true });

    const ro = new ResizeObserver(() => scheduleMeasure());
    ro.observe(wrapper);
    ro.observe(content);

    const mo = new MutationObserver(() => scheduleMeasure());
    mo.observe(content, { childList: true, subtree: true });

    return () => {
      wrapper.removeEventListener('scroll', onScroll);
      wrapper.removeEventListener('wheel', onWrapperWheel);
      ro.disconnect();
      mo.disconnect();
      stopAnimLoop();
      if (measureRafRef.current !== null) {
        window.cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
      boundWrapperRef.current = null;
      boundContentRef.current = null;
    };
  }, [scrollWrapperRef, scrollContentRef, measureSections, scheduleMeasure, syncProgressFromDOM, scheduleHide, stopAnimLoop, domNonce]);

  useEffect(() => {
    if (visible || isDragging) {
      kickAnimLoop();
    }
  }, [visible, isDragging, kickAnimLoop]);

  // Reveal ONLY after 0.5s hover near the right edge of the sidebar
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const rail = railRef.current;
      const host = rail?.parentElement;
      if (!host) return;

      const hostRect = host.getBoundingClientRect();
      const insideVertical = e.clientY >= hostRect.top && e.clientY <= hostRect.bottom;
      const distFromRight = hostRect.right - e.clientX;
      const nearRightEdge =
        insideVertical && distFromRight >= -6 && distFromRight <= RIGHT_EDGE_TRIGGER_PX;
      const keepZone =
        insideVertical && distFromRight >= -10 && distFromRight <= RIGHT_EDGE_KEEP_PX;

      const railRect = rail.getBoundingClientRect();
      const overRail =
        visibleRef.current &&
        e.clientX >= railRect.left - 8 &&
        e.clientX <= railRect.right + 8 &&
        e.clientY >= railRect.top - 8 &&
        e.clientY <= railRect.bottom + 8;

      isHoveringRailRef.current = Boolean(overRail);

      if (isDraggingRef.current || overRail || nearRightEdge) {
        clearHideTimer();
        if (!visibleRef.current && hoverTimerRef.current === null) {
          hoverTimerRef.current = window.setTimeout(() => {
            hoverTimerRef.current = null;
            scheduleMeasure();
            setVisible(true);
          }, HOVER_REVEAL_DELAY_MS);
        }
      } else if (visibleRef.current && keepZone) {
        clearHideTimer();
      } else {
        clearHoverTimer();
        if (targetHoverPctRef.current !== null && !isDraggingRef.current) {
          targetHoverPctRef.current = null;
          kickAnimLoop();
        }
        if (visibleRef.current && hideTimerRef.current === null) {
          scheduleHide(HOVER_HIDE_GRACE_MS);
        }
      }
    };

    const onLeave = () => {
      isHoveringRailRef.current = false;
      targetHoverPctRef.current = null;
      kickAnimLoop();
      clearHoverTimer();
      if (visibleRef.current && !isDraggingRef.current && hideTimerRef.current === null) {
        scheduleHide(HOVER_HIDE_GRACE_MS);
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      clearHoverTimer();
      clearHideTimer();
    };
  }, [clearHoverTimer, clearHideTimer, scheduleHide, scheduleMeasure, kickAnimLoop]);

  const scrollTo = useCallback(
    (top: number, lerpAmount?: number) => {
      const wrapper = scrollWrapperRef.current;
      if (!wrapper) return;
      const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
      const clamped = Math.max(0, Math.min(maxScroll, top));
      const lenis = lenisRef?.current;
      if (lenis) {
        // programmatic: false ensures Lenis preserves targetScroll across updates (never truncates momentum)
        lenis.scrollTo(clamped, {
          programmatic: false,
          lerp: lerpAmount ?? lenis.options.lerp ?? 0.12,
        });
      } else {
        wrapper.scrollTo({ top: clamped, behavior: 'smooth' });
      }
    },
    [scrollWrapperRef, lenisRef],
  );

  // Mouse wheel directly over the line wheel forwards seamlessly into Lenis/sidebar (identical speed & momentum)
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const onWheel = (e: WheelEvent) => {
      const wrapper = scrollWrapperRef.current;
      if (!wrapper) return;
      e.preventDefault();
      e.stopPropagation();

      if (lenisRef?.current) {
        const forwarded = new WheelEvent('wheel', {
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaZ: e.deltaZ,
          deltaMode: e.deltaMode,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          metaKey: e.metaKey,
          bubbles: true,
          cancelable: true,
        });
        wrapper.dispatchEvent(forwarded);
        return;
      }

      const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
      if (maxScroll <= 0) return;
      const rawDelta =
        e.deltaMode === 1
          ? e.deltaY * 32
          : e.deltaMode === 2
            ? e.deltaY * wrapper.clientHeight
            : e.deltaY;
      const nextTarget = Math.max(0, Math.min(maxScroll, wrapper.scrollTop + rawDelta));
      wrapper.scrollTop = nextTarget;
      targetProgressRef.current = nextTarget / maxScroll;
      kickAnimLoop();
    };
    rail.addEventListener('wheel', onWheel, { passive: false });
    return () => rail.removeEventListener('wheel', onWheel);
  }, [scrollWrapperRef, lenisRef, isOverflowing, kickAnimLoop]);

  const applyDialAtY = useCallback(
    (clientY: number) => {
      const dial = dialRef.current;
      const wrapper = scrollWrapperRef.current;
      if (!dial || !wrapper) return;
      const rect = dial.getBoundingClientRect();
      if (rect.height <= 0) return;
      const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
      if (maxScroll <= 0) return;

      const pointerPct = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
      const now = performance.now();
      if (dialLastMoveTimeRef.current > 0) {
        const dtMs = Math.max(4, now - dialLastMoveTimeRef.current);
        const instantVel = ((pointerPct - dialLastPctRef.current) / dtMs) * 1000;
        const clampedVel = Math.max(-320, Math.min(320, instantVel));
        dialVelPctPerSecRef.current = dialVelPctPerSecRef.current * 0.45 + clampedVel * 0.55;
      } else {
        dialVelPctPerSecRef.current = 0;
      }
      dialLastMoveTimeRef.current = now;
      dialLastPctRef.current = pointerPct;
      if (targetHoverPctRef.current === null) {
        displayHoverPctRef.current = pointerPct;
      }
      targetHoverPctRef.current = pointerPct;

      // Subtle magnetic detent (5px radius) with smooth animated settle — never harsh or sticky
      let snapped: SectionMarker | null = null;
      let bestDist = Infinity;
      for (const sec of sectionsRef.current) {
        const secY = rect.top + (sec.pct / 100) * rect.height;
        const dist = Math.abs(clientY - secY);
        if (dist <= SNAP_THRESHOLD_PX && dist < bestDist) {
          bestDist = dist;
          snapped = sec;
        }
      }

      if (snapped) {
        snappedRungRef.current = snapped.rungIndex;
        targetProgressRef.current = snapped.scrollTarget / maxScroll;
        targetLabelPctRef.current = snapped.pct;
        setIsSnapped(true);
        setLabelText(snapped.label);
        scrollTo(snapped.scrollTarget, 0.16);
      } else {
        snappedRungRef.current = null;
        targetProgressRef.current = pointerPct / 100;
        targetLabelPctRef.current = pointerPct;
        setIsSnapped(false);
        let currentSec: SectionMarker | null = sectionsRef.current[0] ?? null;
        for (const sec of sectionsRef.current) {
          if (pointerPct + 1 >= sec.pct) currentSec = sec;
        }
        setLabelText(currentSec?.label || '');
        scrollTo(targetProgressRef.current * maxScroll, 0.24);
      }
      kickAnimLoop();
    },
    [scrollWrapperRef, scrollTo, kickAnimLoop],
  );

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => applyDialAtY(e.clientY);
    const onUp = () => {
      const now = performance.now();
      const wrapper = scrollWrapperRef.current;
      const isQuickFlick =
        wrapper &&
        now - dialLastMoveTimeRef.current <= 90 &&
        Math.abs(dialVelPctPerSecRef.current) >= 55;
      if (isQuickFlick && wrapper) {
        const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
        if (maxScroll > 0) {
          const throwPct = Math.max(-28, Math.min(28, dialVelPctPerSecRef.current * 0.14));
          const destPct = Math.max(0, Math.min(100, targetProgressRef.current * 100 + throwPct));
          targetProgressRef.current = destPct / 100;
          scrollTo((destPct / 100) * maxScroll, 0.12);
        }
      }
      dialVelPctPerSecRef.current = 0;
      dialLastMoveTimeRef.current = 0;
      snappedRungRef.current = null;
      setIsDragging(false);
      setIsSnapped(false);
      setLabelText('');
      if (!isHoveringRailRef.current) {
        targetHoverPctRef.current = null;
        scheduleHide(HOVER_HIDE_GRACE_MS);
      }
      kickAnimLoop();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isDragging, applyDialAtY, scheduleHide, kickAnimLoop]);

  if (!isOverflowing) return null;

  const activeRungIdx = Math.round(displayProgressRef.current * (RUNG_COUNT - 1));

  return (
    <div
      ref={railRef}
      className={`sidebar-vernier${visible ? ' is-visible' : ''}${isDragging ? ' is-dragging' : ''}`}
      aria-label="Sidebar section dial"
      onPointerEnter={() => {
        isHoveringRailRef.current = true;
        clearHideTimer();
      }}
      onPointerMove={(e) => {
        if (isDraggingRef.current || !dialRef.current) return;
        const rect = dialRef.current.getBoundingClientRect();
        if (rect.height <= 0) return;
        const pct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
        if (targetHoverPctRef.current === null) {
          displayHoverPctRef.current = pct;
        }
        targetHoverPctRef.current = pct;
        kickAnimLoop();
      }}
      onPointerLeave={() => {
        isHoveringRailRef.current = false;
        if (!isDraggingRef.current) {
          targetHoverPctRef.current = null;
          kickAnimLoop();
          if (hideTimerRef.current === null) {
            scheduleHide(HOVER_HIDE_GRACE_MS);
          }
        }
      }}
    >
      <div
        ref={labelRef}
        className={`sidebar-vernier-label${isDragging && labelText ? ' is-visible' : ''}${isSnapped ? ' is-snapped' : ''}`}
      >
        {labelText}
      </div>

      <div
        ref={dialRef}
        className="sidebar-vernier-dial"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          clearHideTimer();
          measureSections();
          displayLabelPctRef.current = targetProgressRef.current * 100;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
          setVisible(true);
          setIsDragging(true);
          applyDialAtY(e.clientY);
        }}
      >
        {RUNG_INDICES.map((idx) => {
          const dist = Math.abs(idx - activeRungIdx);
          const staggerMs = Math.min(90, dist * 5);
          return (
            <div
              key={idx}
              ref={(el) => {
                rungRefs.current[idx] = el;
              }}
              className="sidebar-vernier-rung"
              style={
                {
                  top: `${((idx / (RUNG_COUNT - 1)) * 100).toFixed(3)}%`,
                  '--rung-delay': `${staggerMs}ms`,
                } as React.CSSProperties
              }
            />
          );
        })}
      </div>
    </div>
  );
};
