import React from 'react';
import { Tooltip } from '../common/Tooltip';

interface ViewportHudProps {
  hasImage: boolean;
  zoom: number;
  showBeforeAfter: boolean;
  isAnimationActive: boolean;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onResetZoom: () => void;
  onFit: () => void;
  onToggleCompare: () => void;
}

export const ViewportHud: React.FC<ViewportHudProps> = ({
  hasImage,
  zoom,
  showBeforeAfter,
  isAnimationActive,
  onZoomOut,
  onZoomIn,
  onResetZoom,
  onFit,
  onToggleCompare,
}) => {
  if (!hasImage) return null;

  return (
    <div
      className={`df-viewport-hud ${isAnimationActive ? 'animation-offset' : ''}`}
      data-df-control="viewport-hud"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <Tooltip text="Zoom Out (Ctrl+-)" side="top">
        <button
          type="button"
          className="df-hud-btn"
          onClick={onZoomOut}
          aria-label="Zoom out"
        >
          −
        </button>
      </Tooltip>

      <Tooltip text="Reset Zoom 100% (1)" side="top">
        <button
          type="button"
          className="df-hud-btn df-hud-zoom-val"
          onClick={onResetZoom}
          aria-label="Reset zoom to 100%"
        >
          {zoom}%
        </button>
      </Tooltip>

      <Tooltip text="Zoom In (Ctrl+=)" side="top">
        <button
          type="button"
          className="df-hud-btn"
          onClick={onZoomIn}
          aria-label="Zoom in"
        >
          +
        </button>
      </Tooltip>

      <div className="df-hud-divider" />

      <Tooltip text="Fit to Viewport (0)" side="top">
        <button
          type="button"
          className="df-hud-btn df-hud-text-btn"
          onClick={onFit}
          aria-label="Fit to viewport"
        >
          Fit
        </button>
      </Tooltip>

      <div className="df-hud-divider" />

      <Tooltip text="Compare Original / Dithered (\\)" side="top">
        <button
          type="button"
          className={`df-hud-btn df-hud-text-btn ${showBeforeAfter ? 'active' : ''}`}
          onClick={onToggleCompare}
          aria-pressed={showBeforeAfter}
          aria-label="Toggle compare"
        >
          Compare
        </button>
      </Tooltip>
    </div>
  );
};
