import React from 'react';
import { LoadingScreen } from '../common/LoadingScreen';

interface ViewportCanvasProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  canvasDisplayWidth?: number;
  canvasDisplayHeight?: number;
  imageRenderingValue: 'auto' | 'pixelated';
  showSlowDitherAnvil: boolean;
  hasSourceImageData: boolean;
  isOriginalView: boolean;
  showBeforeAfter: boolean;
  splitRatio: number;
  zoom: number;
  isDraggingSplitter: boolean;
  onStartSplitterDrag: () => void;
  onPreventDefaultDrag: (e: React.DragEvent) => void;
}

export const ViewportCanvas: React.FC<ViewportCanvasProps> = ({
  canvasRef,
  canvasDisplayWidth,
  canvasDisplayHeight,
  imageRenderingValue,
  showSlowDitherAnvil,
  hasSourceImageData,
  isOriginalView,
  showBeforeAfter,
  splitRatio,
  zoom,
  isDraggingSplitter,
  onStartSplitterDrag,
  onPreventDefaultDrag,
}) => {
  return (
    <>
      <div className="df-stage-checker-clip">
        <canvas
          ref={canvasRef}
          id="mainViewportCanvas"
          className="preview-canvas"
          draggable={false}
          onDragStart={onPreventDefaultDrag}
          style={{
            display: 'block',
            width: canvasDisplayWidth ? `${canvasDisplayWidth}px` : undefined,
            height: canvasDisplayHeight ? `${canvasDisplayHeight}px` : undefined,
            imageRendering: imageRenderingValue,
          }}
        />
      </div>
      {showSlowDitherAnvil && !hasSourceImageData && (
        <LoadingScreen imageReplace size={260} />
      )}
      {!isOriginalView && showBeforeAfter && (
        <>
          <div
            className="compare-badge dithered before"
            style={
              {
                '--compare-badge-scale': 100 / Math.max(50, zoom),
              } as React.CSSProperties
            }
          >
            Dithered
          </div>
          <div
            className="compare-badge original after"
            style={
              {
                '--compare-badge-scale': 100 / Math.max(50, zoom),
              } as React.CSSProperties
            }
          >
            Original
          </div>
          <div
            className={`split-divider-overlay ${isDraggingSplitter ? 'dragging' : ''}`}
            style={
              {
                left: `${splitRatio * 100}%`,
                '--split-handle-scale': 100 / Math.max(50, Math.min(200, zoom)),
              } as React.CSSProperties
            }
            onMouseDown={(e) => {
              e.stopPropagation();
              onStartSplitterDrag();
            }}
          >
            <div
              className="split-handle"
              data-df-control="compare-splitter"
              title="Drag to compare before and after"
            >
              <svg
                width="20"
                height="48"
                viewBox="0 0 20 48"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="split-handle-svg"
              >
                <rect
                  x="0.75"
                  y="0.75"
                  width="18.5"
                  height="46.5"
                  rx="9.25"
                  className="split-handle-bg"
                />
                <path
                  d="M12 17 C 7 20, 7 22, 10 24 C 13 26, 13 28, 8 31"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="split-handle-curve"
                />
              </svg>
            </div>
          </div>
        </>
      )}
    </>
  );
};
