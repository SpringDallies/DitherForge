import React from 'react';
import type { ShapePrimitiveId } from '../../algorithms/custom/shapeShifter';

export type IconSkinStyle = 'default' | 'terminal';

export interface ShapeGlyphSvgProps {
  shape: ShapePrimitiveId | string;
  customGrid?: number[];
  size?: number;
  skinStyle?: IconSkinStyle;
  color?: string;
  className?: string;
}

/**
 * Resolution-independent SVG shape primitive glyphs in two distinct theme languages:
 * - 'default': Smooth, bold filled studio shapes (rounded joins/caps)
 * - 'terminal': Razor-sharp architectural wireframe / CAD stencil geometry (square mitered strokes)
 */
export const ShapeGlyphSvg: React.FC<ShapeGlyphSvgProps> = ({
  shape,
  customGrid,
  size = 15,
  skinStyle = 'default',
  color = 'currentColor',
  className = '',
}) => {
  const isTerm = skinStyle === 'terminal';
  const strokeProps = isTerm
    ? { stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'square' as const, strokeLinejoin: 'miter' as const }
    : { stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

  const renderShape = () => {
    switch (shape) {
      case 'empty':
        if (isTerm) {
          // 4 open corner CAD bracket ticks
          return (
            <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="square" opacity="0.65">
              <path d="M3 6.5 V3 H6.5 M13.5 3 H17 V6.5 M17 13.5 V17 H13.5 M6.5 17 H3 V13.5" />
            </g>
          );
        }
        return (
          <rect
            x="3"
            y="3"
            width="14"
            height="14"
            rx="2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2.4 2.1"
            opacity="0.58"
          />
        );

      case 'corner_sq_xs':
      case 'corner_sq_sm':
      case 'corner_sq_md':
      case 'corner_sq_lg': {
        const s = shape === 'corner_sq_xs' ? 4.8 : shape === 'corner_sq_sm' ? 7.2 : shape === 'corner_sq_md' ? 9.8 : 12.2;
        if (isTerm) {
          return (
            <g>
              <rect x="3" y="3" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.28" />
              <rect x="3" y="3" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="1.4" />
              <rect x="4.5" y="4.5" width={Math.max(1.5, s - 3)} height={Math.max(1.5, s - 3)} fill="currentColor" opacity="0.35" />
            </g>
          );
        }
        return (
          <g>
            <rect x="3" y="3" width="14" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.1" opacity="0.25" />
            <rect x="3" y="3" width={s} height={s} rx="1" fill="currentColor" />
          </g>
        );
      }

      case 'square':
        if (isTerm) {
          return (
            <g fill="none" stroke="currentColor">
              <rect x="3" y="3" width="14" height="14" strokeWidth="1.55" />
              <rect x="6" y="6" width="8" height="8" strokeWidth="1" opacity="0.5" />
              <line x1="6" y1="14" x2="14" y2="6" strokeWidth="1.1" opacity="0.55" />
            </g>
          );
        }
        return <rect x="3" y="3" width="14" height="14" rx="2" fill="currentColor" />;

      case 'circle':
        if (isTerm) {
          return (
            <g>
              <circle cx="10" cy="10" r="6.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="10" cy="10" r="1.4" fill="currentColor" />
            </g>
          );
        }
        return <circle cx="10" cy="10" r="7" fill="currentColor" />;

      case 'ring':
        if (isTerm) {
          return (
            <g fill="none" stroke="currentColor">
              <circle cx="10" cy="10" r="7" strokeWidth="1.45" />
              <circle cx="10" cy="10" r="3.3" strokeWidth="1.25" />
            </g>
          );
        }
        return (
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            fill="currentColor"
            d="M10 2.5A7.5 7.5 0 1 0 10 17.5A7.5 7.5 0 1 0 10 2.5ZM10 6.4A3.6 3.6 0 1 1 10 13.6A3.6 3.6 0 1 1 10 6.4Z"
          />
        );

      case 'diamond':
        if (isTerm) {
          return (
            <g>
              <polygon points="10,2.4 17.6,10 10,17.6 2.4,10" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="miter" />
              <polygon points="10,7 13,10 10,13 7,10" fill="currentColor" opacity="0.45" />
            </g>
          );
        }
        return <polygon points="10,2.2 17.8,10 10,17.8 2.2,10" fill="currentColor" />;

      case 'cross':
        return (
          <g fill="none" {...strokeProps}>
            <line x1="4.2" y1="4.2" x2="15.8" y2="15.8" />
            <line x1="15.8" y1="4.2" x2="4.2" y2="15.8" />
          </g>
        );

      case 'plus':
        return (
          <g fill="none" {...strokeProps}>
            <line x1="10" y1="3.5" x2="10" y2="16.5" />
            <line x1="3.5" y1="10" x2="16.5" y2="10" />
          </g>
        );

      case 'slash':
        return <line x1="15.8" y1="4.2" x2="4.2" y2="15.8" fill="none" {...strokeProps} />;

      case 'backslash':
        return <line x1="4.2" y1="4.2" x2="15.8" y2="15.8" fill="none" {...strokeProps} />;

      case 'hline':
        return <line x1="3.2" y1="10" x2="16.8" y2="10" fill="none" {...strokeProps} />;

      case 'vline':
        return <line x1="10" y1="3.2" x2="10" y2="16.8" fill="none" {...strokeProps} />;

      case 'triangle':
        if (isTerm) {
          return (
            <g fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="miter">
              <polygon points="10,3 17.2,16.5 2.8,16.5" />
              <circle cx="10" cy="12.2" r="1.1" fill="currentColor" stroke="none" />
            </g>
          );
        }
        return <path d="M10 3.2 L17.4 16.5 Q17.7 17 17 17 H3 Q2.3 17 2.6 16.5 Z" fill="currentColor" />;

      case 'star':
        if (isTerm) {
          return (
            <polygon
              points="10,2.2 12.2,7.1 17.6,7.6 13.5,11.2 14.7,16.5 10,13.7 5.3,16.5 6.5,11.2 2.4,7.6 7.8,7.1"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="miter"
            />
          );
        }
        return (
          <polygon
            points="10,2.1 12.35,7.05 17.8,7.65 13.75,11.35 14.85,16.75 10,14 5.15,16.75 6.25,11.35 2.2,7.65 7.65,7.05"
            fill="currentColor"
          />
        );

      case 'heart':
        if (isTerm) {
          // Sharp angular CAD wireframe heart
          return (
            <path
              d="M10 16.8 L3.2 10 L3.2 6 L6 3.5 L10 6.5 L14 3.5 L16.8 6 L16.8 10 Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinejoin="miter"
            />
          );
        }
        return (
          <path
            d="M10 17.1 C10 17.1 2.8 12.4 2.8 7.3 C2.8 4.8 4.8 3.2 7 3.2 C8.5 3.2 9.5 4.1 10 5.1 C10.5 4.1 11.5 3.2 13 3.2 C15.2 3.2 17.2 4.8 17.2 7.3 C17.2 12.4 10 17.1 10 17.1 Z"
            fill="currentColor"
          />
        );

      case 'skull':
        if (isTerm) {
          // Chamfered architectural skull outline + square pixel eyes & teeth ticks
          return (
            <g fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="miter">
              <path d="M5.5 3.2 H14.5 L16.8 5.5 V11.2 L13.8 13.2 V16.8 H6.2 V13.2 L3.2 11.2 V5.5 Z" />
              <rect x="5.8" y="7.2" width="2.5" height="2.5" fill="currentColor" stroke="none" />
              <rect x="11.7" y="7.2" width="2.5" height="2.5" fill="currentColor" stroke="none" />
              <line x1="8.7" y1="14" x2="8.7" y2="16.8" />
              <line x1="11.3" y1="14" x2="11.3" y2="16.8" />
            </g>
          );
        }
        return (
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            fill="currentColor"
            d="M10 2.5 C5.8 2.5 3.2 5.2 3.2 8.7 C3.2 10.9 4.3 12.6 6 13.5 V16.2 C6 16.8 6.4 17.2 7 17.2 H8 V15 H9.2 V17.2 H10.8 V15 H12 V17.2 H13 C13.6 17.2 14 16.8 14 16.2 V13.5 C15.7 12.6 16.8 10.9 16.8 8.7 C16.8 5.2 14.2 2.5 10 2.5 Z M7.1 10.3 A1.55 1.55 0 1 1 7.1 7.2 A1.55 1.55 0 1 1 7.1 10.3 Z M12.9 10.3 A1.55 1.55 0 1 1 12.9 7.2 A1.55 1.55 0 1 1 12.9 10.3 Z"
          />
        );

      case 'ghost':
        if (isTerm) {
          // Stepped pixel wireframe ghost
          return (
            <g fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="miter">
              <path d="M6 3 H14 L16.5 5.8 V17 L13.2 14.5 L10 17 L6.8 14.5 L3.5 17 V5.8 Z" />
              <rect x="6.3" y="7" width="2.2" height="2.6" fill="currentColor" stroke="none" />
              <rect x="11.5" y="7" width="2.2" height="2.6" fill="currentColor" stroke="none" />
            </g>
          );
        }
        return (
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            fill="currentColor"
            d="M10 2.6 C6.2 2.6 3.5 5.4 3.5 9.2 V16.9 C3.5 17.3 4 17.5 4.3 17.2 L6.8 14.8 L9.5 17.1 C9.8 17.4 10.2 17.4 10.5 17.1 L13.2 14.8 L15.7 17.2 C16 17.5 16.5 17.3 16.5 16.9 V9.2 C16.5 5.4 13.8 2.6 10 2.6 Z M7.5 10 A1.35 1.35 0 1 1 7.5 7.3 A1.35 1.35 0 1 1 7.5 10 Z M12.5 10 A1.35 1.35 0 1 1 12.5 7.3 A1.35 1.35 0 1 1 12.5 10 Z"
          />
        );

      case 'custom': {
        const hasPainted = Array.isArray(customGrid) && customGrid.length === 256 && customGrid.some((v) => v > 0.5);
        if (hasPainted && customGrid) {
          const rects: React.ReactNode[] = [];
          const step = 14 / 16;
          for (let y = 0; y < 16; y++) {
            for (let x = 0; x < 16; x++) {
              if (customGrid[y * 16 + x] > 0.5) {
                rects.push(
                  <rect key={`${x}-${y}`} x={3 + x * step} y={3 + y * step} width={step + 0.08} height={step + 0.08} fill="currentColor" />
                );
              }
            }
          }
          return <g>{rects}</g>;
        }
        if (isTerm) {
          return (
            <g fill="none" stroke="currentColor" strokeWidth="1.2">
              <rect x="3.5" y="3.5" width="5.5" height="5.5" />
              <rect x="11" y="3.5" width="5.5" height="5.5" fill="currentColor" opacity="0.45" />
              <rect x="3.5" y="11" width="5.5" height="5.5" fill="currentColor" opacity="0.45" />
              <rect x="11" y="11" width="5.5" height="5.5" />
            </g>
          );
        }
        return (
          <g fill="currentColor">
            <rect x="3.5" y="3.5" width="3.2" height="3.2" rx="0.7" />
            <rect x="8.4" y="3.5" width="3.2" height="3.2" rx="0.7" opacity="0.3" />
            <rect x="13.3" y="3.5" width="3.2" height="3.2" rx="0.7" />
            <rect x="3.5" y="8.4" width="3.2" height="3.2" rx="0.7" opacity="0.3" />
            <rect x="8.4" y="8.4" width="3.2" height="3.2" rx="0.7" />
            <rect x="13.3" y="8.4" width="3.2" height="3.2" rx="0.7" opacity="0.3" />
            <rect x="3.5" y="13.3" width="3.2" height="3.2" rx="0.7" />
            <rect x="8.4" y="13.3" width="3.2" height="3.2" rx="0.7" opacity="0.3" />
            <rect x="13.3" y="13.3" width="3.2" height="3.2" rx="0.7" />
          </g>
        );
      }

      default:
        return <circle cx="10" cy="10" r="6" fill="currentColor" />;
    }
  };

  return (
    <svg
      className={`ss-svg ss-shape-svg ${className}`}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      style={{ color, width: `${size}px`, height: `${size}px`, display: 'block', flexShrink: 0 }}
    >
      {renderShape()}
    </svg>
  );
};

export type ActionGlyphKind =
  | 'save'
  | 'import'
  | 'export'
  | 'add'
  | 'split'
  | 'equal'
  | 'flip'
  | 'prev'
  | 'next'
  | 'delete'
  | 'shuffle'
  | 'sparkles'
  | 'image'
  | 'refresh'
  | 'check'
  | 'palette'
  | 'lock'
  | 'unlock';

/**
 * Dual-skin action & button SVG glyphs so both Default & Terminal themes use genuine crisp vector icons
 * with two distinct visual styles instead of raw text fallbacks.
 */
export const ActionGlyphSvg: React.FC<{
  kind: ActionGlyphKind;
  size?: number;
  skinStyle?: IconSkinStyle;
  className?: string;
}> = ({ kind, size = 13, skinStyle = 'default', className = '' }) => {
  const isTerm = skinStyle === 'terminal';
  const stroke = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: isTerm ? 1.45 : 1.75,
    strokeLinecap: (isTerm ? 'square' : 'round') as 'square' | 'round',
    strokeLinejoin: (isTerm ? 'miter' : 'round') as 'miter' | 'round',
  };

  const renderPath = () => {
    switch (kind) {
      case 'save':
        return isTerm ? (
          <path d="M3 3 H14 L17 6 V17 H3 Z M6 3 V7.5 H13 V3 M6.5 17 V12 H13.5 V17" />
        ) : (
          <path d="M4 3.5 H13.5 L16.5 6.5 V15.5 A1 1 0 0 1 15.5 16.5 H4.5 A1 1 0 0 1 3.5 15.5 V4.5 A1 1 0 0 1 4.5 3.5 Z M6.5 3.5 V7 H12.5 V3.5 M6.5 16.5 V11.5 H13.5 V16.5" />
        );
      case 'import':
        return isTerm ? (
          <path d="M10 2.5 V12.5 M6.5 9 L10 12.5 L13.5 9 M3 13 V17 H17 V13" />
        ) : (
          <path d="M10 3 V12.5 M6.5 9.2 L10 12.8 L13.5 9.2 M3.5 13.5 V15.5 A1.5 1.5 0 0 0 5 17 H15 A1.5 1.5 0 0 0 16.5 15.5 V13.5" />
        );
      case 'export':
        return isTerm ? (
          <path d="M10 12.5 V2.5 M6.5 6 L10 2.5 L13.5 6 M3 13 V17 H17 V13" />
        ) : (
          <path d="M10 12.5 V3 M6.5 6.5 L10 3 L13.5 6.5 M3.5 13.5 V15.5 A1.5 1.5 0 0 0 5 17 H15 A1.5 1.5 0 0 0 16.5 15.5 V13.5" />
        );
      case 'add':
        return isTerm ? (
          <path d="M10 4 V16 M4 10 H16 M3 3 H5 M15 3 H17 M3 17 H5 M15 17 H17" />
        ) : (
          <path d="M10 4 V16 M4 10 H16" />
        );
      case 'split':
        return isTerm ? (
          <path d="M3 4 H17 V16 H3 Z M10 4 V16" />
        ) : (
          <path d="M4.5 4 H15.5 A1.5 1.5 0 0 1 17 5.5 V14.5 A1.5 1.5 0 0 1 15.5 16 H4.5 A1.5 1.5 0 0 1 3 14.5 V5.5 A1.5 1.5 0 0 1 4.5 4 Z M10 4 V16" />
        );
      case 'equal':
        return isTerm ? (
          <path d="M3.5 7 H16.5 M3.5 13 H16.5 M3.5 6 V8 M16.5 12 V14" />
        ) : (
          <path d="M4.5 7.5 H15.5 M4.5 12.5 H15.5" />
        );
      case 'flip':
        return isTerm ? (
          <path d="M4 6.5 H16 M13 3.5 L16 6.5 L13 9.5 M16 13.5 H4 M7 10.5 L4 13.5 L7 16.5" />
        ) : (
          <path d="M4 6.5 H15.5 M12.5 3.5 L16 6.5 L12.5 9.5 M16 13.5 H4.5 M7.5 10.5 L4 13.5 L7.5 16.5" />
        );
      case 'prev':
        return isTerm ? <path d="M12.5 4.5 L7 10 L12.5 15.5" /> : <path d="M12.5 4.5 L7.5 10 L12.5 15.5" />;
      case 'next':
        return isTerm ? <path d="M7.5 4.5 L13 10 L7.5 15.5" /> : <path d="M7.5 4.5 L12.5 10 L7.5 15.5" />;
      case 'delete':
        return isTerm ? (
          <path d="M3.5 5.5 H16.5 M7.5 3 H12.5 V5.5 H7.5 Z M5.5 5.5 L6 17 H14 L14.5 5.5 M8.5 8.5 V14 M11.5 8.5 V14" />
        ) : (
          <path d="M4 5.5 H16 M8 3.5 H12 V5.5 H8 Z M5.5 5.5 L6.2 16 A1 1 0 0 0 7.2 17 H12.8 A1 1 0 0 0 13.8 16 L14.5 5.5 M8.5 8.8 V13.8 M11.5 8.8 V13.8" />
        );
      case 'shuffle':
        return isTerm ? (
          <path d="M3 5.5 H7.5 L12.5 14.5 H16.5 M14 12 L16.5 14.5 L14 17 M3 14.5 H7.5 L12.5 5.5 H16.5 M14 3 L16.5 5.5 L14 8" />
        ) : (
          <path d="M3 5.5 H7 L13 14.5 H17 M14.5 12 L17 14.5 L14.5 17 M3 14.5 H7 L13 5.5 H17 M14.5 3 L17 5.5 L14.5 8" />
        );
      case 'sparkles':
        return isTerm ? (
          <path d="M10 2.5 L11.5 8.5 L17.5 10 L11.5 11.5 L10 17.5 L8.5 11.5 L2.5 10 L8.5 8.5 Z" />
        ) : (
          <path d="M10 2.5 Q10.5 8.5 17.5 10 Q10.5 11.5 10 17.5 Q9.5 11.5 2.5 10 Q9.5 8.5 10 2.5 Z" />
        );
      case 'image':
        return isTerm ? (
          <path d="M3 3.5 H17 V16.5 H3 Z M3 13 L7.5 9 L11.5 13 L14 10.5 L17 13.5 M6.5 6.5 H7.5 V7.5 H6.5 Z" />
        ) : (
          <path d="M4.5 3.5 H15.5 A1.5 1.5 0 0 1 17 5 V15 A1.5 1.5 0 0 1 15.5 16.5 H4.5 A1.5 1.5 0 0 1 3 15 V5 A1.5 1.5 0 0 1 4.5 3.5 Z M3.5 13.5 L8 9 L11.8 13 L14.2 10.8 L17 13.5 M7 7.5 A1 1 0 1 0 7 7.49" />
        );
      case 'refresh':
        return isTerm ? (
          <path d="M16 5.5 V9.5 H12 M4 14.5 V10.5 H8 M15.5 8 A6 6 0 0 0 5 6.2 M4.5 12 A6 6 0 0 0 15 13.8" />
        ) : (
          <path d="M16.5 4.5 V8.5 H12.5 M3.5 15.5 V11.5 H7.5 M16 8.5 A6.2 6.2 0 0 0 5.3 6.1 M4 11.5 A6.2 6.2 0 0 0 14.7 13.9" />
        );
      case 'check':
        return <path d="M4.2 10.5 L8.2 14.5 L16 6" />;
      case 'palette':
        return isTerm ? (
          <path d="M4 3.5 H16 L17 10 H12.5 L12.5 16.5 H7.5 L3 12 Z M6.5 7 H7.5 M12.5 7 H13.5" />
        ) : (
          <path d="M10 3 C5.8 3 3 5.8 3 10 C3 13.8 5.8 16.5 9.5 16.5 C10.6 16.5 11.2 15.7 11.2 14.8 C11.2 14.1 10.8 13.5 11.6 12.9 C12.4 12.3 14.2 12.4 15.2 12 C16.3 11.5 17 10.4 17 9 C17 5.5 14 3 10 3 Z M6.8 8 H6.9 M9.5 6.3 H9.6 M12.8 7.5 H12.9" />
        );
      case 'lock':
        return isTerm ? (
          <path d="M5 9.5 H15 V17 H5 Z M7 9.5 V6.2 L8.2 4.5 H11.8 L13 6.2 V9.5 M10 12.2 V14.2" />
        ) : (
          <path d="M5.5 9.5 H14.5 A1.2 1.2 0 0 1 15.7 10.7 V15.8 A1.2 1.2 0 0 1 14.5 17 H5.5 A1.2 1.2 0 0 1 4.3 15.8 V10.7 A1.2 1.2 0 0 1 5.5 9.5 Z M7 9.5 V6.8 A3 3 0 0 1 13 6.8 V9.5 M10 12.5 V14.3" />
        );
      case 'unlock':
        return isTerm ? (
          <path d="M5 9.5 H15 V17 H5 Z M7 9.5 V6.2 L8.2 4.5 H12 L13 5.5" />
        ) : (
          <path d="M5.5 9.5 H14.5 A1.2 1.2 0 0 1 15.7 10.7 V15.8 A1.2 1.2 0 0 1 14.5 17 H5.5 A1.2 1.2 0 0 1 4.3 15.8 V10.7 A1.2 1.2 0 0 1 5.5 9.5 Z M7 9.5 V6.8 A3 3 0 0 1 12.6 5.2" />
        );
    }
  };

  return (
    <svg
      className={`ss-svg ss-ui-svg ${className}`}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      {...stroke}
      style={{ width: `${size}px`, height: `${size}px`, display: 'block', flexShrink: 0 }}
    >
      {renderPath()}
    </svg>
  );
};
