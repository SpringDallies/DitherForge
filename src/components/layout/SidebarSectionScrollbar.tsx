import React, { useCallback, useEffect, useRef, useState } from 'react';
import type Lenis from 'lenis';

export interface SectionMarker {
  id: string;
  label: string;
  scrollTarget: number;
  /** Exact 0..100% position on the track aligned with the thumb center */
  trackPct: number;
}

export interface SidebarSectionScrollbarProps {
  scrollWrapperRef: React.RefObject<HTMLDivElement | null>;
  scrollContentRef: React.RefObject<HTMLDivElement | null>;
  lenisRef?: React.RefObject<Lenis | null>;
}

const HOVER_REVEAL_DELAY_MS = 500;
const HIDE_GRACE_MS = 400;
const RIGHT_EDGE_TRIGGER_PX = 28;
const RIGHT_EDGE_KEEP_PX = 56;
const SNAP_THRESHOLD_PX = 12;

function extractSectionLabel(header: HTMLElement): string {
  const heading = header.querySelector('h2, h3, .section-title, span');
  return (heading?.textContent || header.textContent || '').trim().replace(/\s+/g, ' ');
}

export const SidebarSectionScrollbar: React.FC<SidebarSectionScrollbarProps> = ({
  scrollWrapperRef,
  scrollContentRef,
  lenisRef,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  const [visible, setVisible] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [sections, setSections] = useState<SectionMarker[]>([]);
  const [thumbRange, setThumbRange] = useState<{ top: number; height: number }>({ top: 0, height: 20 });
  const [activeLabel, setActiveLabel] = useState<{ text: string; topPct: number } | null>(null);
  const [snappedId, setSnappedId] = useState<string | null>(null);

  const visibleRef = useRef(false);
  const isDraggingRef = useRef(false);
  const hoverTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const sectionsRef = useRef<SectionMarker[]>([]);
  const thumbHeightPctRef = useRef(20);

  visibleRef.current = visible;
  isDraggingRef.current = isDragging;
  sectionsRef.current = sections;

  const updateThumbDOM = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    const thumb = thumbRef.current;
    if (!wrapper || !thumb) return { top: 0, height: 100 };
    const scrollH = wrapper.scrollHeight;
    const clientH = wrapper.clientHeight;
    if (scrollH <= clientH + 4) {
      thumb.style.top = '0%';
      thumb.style.height = '100%';
      thumbHeightPctRef.current = 100;
      return { top: 0, height: 100 };
    }
    const heightPct = Math.max(10, Math.min(85, (clientH / scrollH) * 100));
    const maxScroll = Math.max(1, scrollH - clientH);
    const progress = Math.max(0, Math.min(1, wrapper.scrollTop / maxScroll));
    const topPct = progress * (100 - heightPct);
    thumbHeightPctRef.current = heightPct;
    thumb.style.height = `${heightPct.toFixed(2)}%`;
    thumb.style.top = `${topPct.toFixed(2)}%`;
    setThumbRange({ top: topPct, height: heightPct });
    return { top: topPct, height: heightPct };
  }, [scrollWrapperRef]);

  const measureSections = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    const content = scrollContentRef.current;
    if (!wrapper || !content) return;

    const scrollH = wrapper.scrollHeight;
    const clientH = wrapper.clientHeight;
    const maxScroll = Math.max(0, scrollH - clientH);
    if (maxScroll <= 8) {
      setSections([]);
      updateThumbDOM();
      return;
    }

    const { height: heightPct } = updateThumbDOM();
    const travelPct = Math.max(1, 100 - heightPct);
    const wrapperRect = wrapper.getBoundingClientRect();
    const curScroll = wrapper.scrollTop;
    const headers = Array.from(content.querySelectorAll<HTMLElement>('.section-header'));
    const next: SectionMarker[] = [];

    headers.forEach((el, idx) => {
      if (el.offsetParent === null) return;
      const label = extractSectionLabel(el);
      if (!label) return;
      const rect = el.getBoundingClientRect();
      const rawTop = Math.max(0, rect.top - wrapperRect.top + curScroll - 10);
      const scrollTarget = Math.min(maxScroll, rawTop);
      const targetProgress = scrollTarget / maxScroll;
      // Align marker with the exact center of the thumb when scrolled to scrollTarget
      const trackPct = targetProgress * travelPct + heightPct / 2;
      next.push({
        id: `sec-${idx}`,
        label,
        scrollTarget,
        trackPct,
      });
    });

    setSections(next);
  }, [scrollWrapperRef, scrollContentRef, updateThumbDOM]);

  useEffect(() => {
    const wrapper = scrollWrapperRef.current;
    const content = scrollContentRef.current;
    if (!wrapper || !content) return;

    measureSections();
    const onScroll = () => updateThumbDOM();
    wrapper.addEventListener('scroll', onScroll, { passive: true });

    const ro = new ResizeObserver(() => measureSections());
    ro.observe(wrapper);
    ro.observe(content);

    const mo = new MutationObserver(() => measureSections());
    mo.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });

    return () => {
      wrapper.removeEventListener('scroll', onScroll);
      ro.disconnect();
      mo.disconnect();
    };
  }, [scrollWrapperRef, scrollContentRef, measureSections, updateThumbDOM]);

  // 0.5s right-edge hover reveal
  useEffect(() => {
    const clearHover = () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
    };
    const clearHide = () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const onMove = (e: PointerEvent) => {
      const dist = window.innerWidth - e.clientX;
      const railRect = railRef.current?.getBoundingClientRect();
      const overRail =
        railRect &&
        e.clientX >= railRect.left - 12 &&
        e.clientX <= railRect.right + 12 &&
        e.clientY >= railRect.top - 8 &&
        e.clientY <= railRect.bottom + 8;

      if (isDraggingRef.current || overRail || dist <= RIGHT_EDGE_TRIGGER_PX) {
        clearHide();
        if (!visibleRef.current && hoverTimerRef.current === null) {
          hoverTimerRef.current = window.setTimeout(() => {
            hoverTimerRef.current = null;
            measureSections();
            setVisible(true);
          }, HOVER_REVEAL_DELAY_MS);
        }
      } else if (visibleRef.current && dist <= RIGHT_EDGE_KEEP_PX) {
        clearHide();
      } else {
        clearHover();
        if (visibleRef.current && hideTimerRef.current === null) {
          hideTimerRef.current = window.setTimeout(() => {
            hideTimerRef.current = null;
            if (!isDraggingRef.current) {
              setVisible(false);
              setActiveLabel(null);
              setSnappedId(null);
            }
          }, HIDE_GRACE_MS);
        }
      }
    };

    const onLeave = () => {
      clearHover();
      if (visibleRef.current && !isDraggingRef.current && hideTimerRef.current === null) {
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          if (!isDraggingRef.current) {
            setVisible(false);
            setActiveLabel(null);
            setSnappedId(null);
          }
        }, HIDE_GRACE_MS);
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      clearHover();
      clearHide();
    };
  }, [measureSections]);

  const scrollTo = useCallback(
    (top: number, smooth: boolean) => {
      const wrapper = scrollWrapperRef.current;
      if (!wrapper) return;
      if (lenisRef?.current) {
        lenisRef.current.scrollTo(top, smooth ? { duration: 0.3 } : { immediate: true });
      } else if (smooth) {
        wrapper.scrollTo({ top, behavior: 'smooth' });
      } else {
        wrapper.scrollTop = top;
      }
    },
    [scrollWrapperRef, lenisRef],
  );

  const handleTrackPointer = useCallback(
    (clientY: number, smooth: boolean) => {
      const track = trackRef.current;
      const wrapper = scrollWrapperRef.current;
      if (!track || !wrapper) return;
      const rect = track.getBoundingClientRect();
      if (rect.height <= 0) return;
      const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
      if (maxScroll <= 0) return;

      const pointerPct = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
      const halfThumb = thumbHeightPctRef.current / 2;
      const travel = Math.max(1, 100 - thumbHeightPctRef.current);
      const rawProgress = Math.max(0, Math.min(1, (pointerPct - halfThumb) / travel));

      let snapped: SectionMarker | null = null;
      let bestDist = Infinity;
      for (const sec of sectionsRef.current) {
        const secY = rect.top + (sec.trackPct / 100) * rect.height;
        const dist = Math.abs(clientY - secY);
        if (dist <= SNAP_THRESHOLD_PX && dist < bestDist) {
          bestDist = dist;
          snapped = sec;
        }
      }

      if (snapped) {
        setSnappedId(snapped.id);
        setActiveLabel({ text: snapped.label, topPct: snapped.trackPct });
        scrollTo(snapped.scrollTarget, smooth);
      } else {
        setSnappedId(null);
        let currentSec: SectionMarker | null = sectionsRef.current[0] ?? null;
        for (const sec of sectionsRef.current) {
          if (pointerPct + 2 >= sec.trackPct) currentSec = sec;
        }
        setActiveLabel(currentSec ? { text: currentSec.label, topPct: pointerPct } : null);
        scrollTo(rawProgress * maxScroll, smooth);
      }
    },
    [scrollWrapperRef, scrollTo],
  );

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => handleTrackPointer(e.clientY, false);
    const onUp = () => {
      setIsDragging(false);
      setSnappedId(null);
      setActiveLabel(null);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isDragging, handleTrackPointer]);

  if (sections.length === 0) return null;

  return (
    <div
      ref={railRef}
      className={`sidebar-section-scrollbar${visible ? ' is-visible' : ''}${isDragging ? ' is-dragging' : ''}`}
      aria-label="Sidebar scrollbar"
      onPointerLeave={() => {
        if (!isDraggingRef.current) {
          setActiveLabel(null);
          setSnappedId(null);
        }
      }}
    >
      {activeLabel && (
        <div
          className={`sidebar-section-tooltip${snappedId ? ' is-snapped' : ''}`}
          style={{ top: `${activeLabel.topPct.toFixed(2)}%` }}
        >
          {activeLabel.text}
        </div>
      )}

      <div
        ref={trackRef}
        className="sidebar-section-track"
        onPointerMove={(e) => {
          if (isDraggingRef.current || !trackRef.current) return;
          const rect = trackRef.current.getBoundingClientRect();
          let nearest: SectionMarker | null = null;
          let bestDist = Infinity;
          for (const sec of sectionsRef.current) {
            const d = Math.abs(e.clientY - (rect.top + (sec.trackPct / 100) * rect.height));
            if (d <= SNAP_THRESHOLD_PX && d < bestDist) {
              bestDist = d;
              nearest = sec;
            }
          }
          if (nearest) {
            setSnappedId(nearest.id);
            setActiveLabel({ text: nearest.label, topPct: nearest.trackPct });
          } else {
            setSnappedId(null);
            setActiveLabel(null);
          }
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
          setIsDragging(true);
          handleTrackPointer(e.clientY, true);
        }}
      >
        <div ref={thumbRef} className="sidebar-section-thumb" />
        {sections.map((sec) => {
          const isCovered =
            sec.trackPct >= thumbRange.top - 0.5 &&
            sec.trackPct <= thumbRange.top + thumbRange.height + 0.5;
          return (
            <div
              key={sec.id}
              className={`sidebar-section-tick${isCovered ? ' is-covered' : ''}`}
              style={{ top: `${sec.trackPct.toFixed(2)}%` }}
            />
          );
        })}
      </div>
    </div>
  );
};
