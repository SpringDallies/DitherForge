// 6 Verbatim GlyphForge Ordered / Screen Dithering Algorithms
// Extracted 1:1 from GlyphForge renderDitherEngine (0bh3r09q91j2s.js).
// Deterministic, zero DOM dependency, alpha-preserving, matched 1:1 in src-tauri/src/algorithms/mod.rs.

import { FastPaletteLUT } from '../../dither-engine/engine/palette.js';

export interface GlyphForgeAlgorithmParams {
  threshold?: number;
  scale?: number;
  diffusionStrength?: number;
  screenStrength?: number;
  noiseAmount?: number;
  cellSize?: number;
  angle?: number;
  chromaMode?: string;
  offsetX?: number;
  offsetY?: number;
  temporalSeed?: number;
  [key: string]: any;
}

export interface GlyphForgeAlgorithmDescriptor {
  id: string;
  name: string;
  category: 'ordered';
  description: string;
  complexity: 'simple' | 'moderate';
  features: {
    supportsColorPalettes: boolean;
    supportsColorDepth: boolean;
    supportsDpiScale: boolean;
    supportsLuminanceThreshold: boolean;
    isDeterministic: boolean;
    requiresMultiPass: boolean;
  };
  controls: any[];
}

// GlyphForge 8x8 clustered halftone threshold screen matrix
const GF_HALFTONE_8X8: number[][] = [
  [24, 10, 12, 26, 35, 47, 49, 37],
  [8, 0, 2, 14, 45, 59, 61, 51],
  [22, 6, 4, 16, 43, 57, 63, 53],
  [30, 20, 18, 28, 33, 41, 55, 39],
  [34, 46, 48, 36, 25, 11, 13, 27],
  [44, 58, 60, 50, 9, 1, 3, 15],
  [42, 56, 62, 52, 23, 7, 5, 17],
  [32, 40, 54, 38, 31, 21, 19, 29]
];

const CHROMA_MODE_CONTROL = {
  id: 'chromaMode',
  type: 'dropdown',
  label: 'Chroma Mode',
  defaultValue: 'standard',
  description: 'Standard palette quantization, 1-bit luminance, or independent R/G/B channel screen.',
  options: [
    { value: 'standard', label: 'Standard Palette' },
    { value: 'luminance', label: 'Luminance (Mono)' },
    { value: 'perChannel', label: 'Per-Channel RGB' }
  ]
};

const SCREEN_STRENGTH_CONTROL = {
  id: 'screenStrength',
  type: 'slider',
  label: 'Screen Strength',
  min: 0,
  max: 2,
  step: 0.05,
  defaultValue: 1,
  description: 'Modulates the screen contrast amplitude around mid-gray.'
};

const CELL_SIZE_CONTROL = {
  id: 'cellSize',
  type: 'slider',
  label: 'Cell Size',
  min: 2,
  max: 32,
  step: 1,
  defaultValue: 8,
  description: 'Halftone or line screen period in pixels.'
};

export const GLYPHFORGE_ALGORITHM_REGISTRY: GlyphForgeAlgorithmDescriptor[] = [
  {
    id: 'gf-halftone-8x8',
    name: 'Halftone 8x8 Screen (GlyphForge)',
    category: 'ordered',
    description: 'GlyphForge 8x8 clustered halftone screen with configurable cell period and chroma mode.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: false,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [CELL_SIZE_CONTROL, SCREEN_STRENGTH_CONTROL, CHROMA_MODE_CONTROL]
  },
  {
    id: 'gf-radial-screen',
    name: 'Radial Dot Screen (GlyphForge)',
    category: 'ordered',
    description: 'GlyphForge Euclidean radial dot halftone screen with arbitrary screen angle.',
    complexity: 'moderate',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: false,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [
      CELL_SIZE_CONTROL,
      {
        id: 'angle',
        type: 'slider',
        label: 'Screen Angle',
        min: -180,
        max: 180,
        step: 5,
        defaultValue: 0,
        description: 'Rotates the radial dot grid in degrees.'
      },
      SCREEN_STRENGTH_CONTROL,
      CHROMA_MODE_CONTROL
    ]
  },
  {
    id: 'gf-lines-h',
    name: 'Horizontal Line Screen (GlyphForge)',
    category: 'ordered',
    description: 'GlyphForge sawtooth horizontal scanline threshold ramp.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: false,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [CELL_SIZE_CONTROL, SCREEN_STRENGTH_CONTROL, CHROMA_MODE_CONTROL]
  },
  {
    id: 'gf-lines-v',
    name: 'Vertical Line Screen (GlyphForge)',
    category: 'ordered',
    description: 'GlyphForge sawtooth vertical line threshold ramp.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: false,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [CELL_SIZE_CONTROL, SCREEN_STRENGTH_CONTROL, CHROMA_MODE_CONTROL]
  },
  {
    id: 'gf-lines-d',
    name: 'Diagonal Line Screen (GlyphForge)',
    category: 'ordered',
    description: 'GlyphForge 45-degree diagonal engraving threshold ramp.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: false,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [CELL_SIZE_CONTROL, SCREEN_STRENGTH_CONTROL, CHROMA_MODE_CONTROL]
  },
  {
    id: 'gf-white-noise',
    name: 'White Noise Screen (GlyphForge)',
    category: 'ordered',
    description: 'GlyphForge deterministic integer-avalanche white noise threshold screen.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: true,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [SCREEN_STRENGTH_CONTROL, CHROMA_MODE_CONTROL]
  }
];

export const GLYPHFORGE_ALGORITHM_IDS = new Set<string>(
  GLYPHFORGE_ALGORITHM_REGISTRY.map((a) => a.id)
);

export function isGlyphForgeAlgorithm(id: string): boolean {
  if (!id) return false;
  if (GLYPHFORGE_ALGORITHM_IDS.has(id)) return true;
  const kebab = id.toLowerCase().replace(/_/g, '-');
  return GLYPHFORGE_ALGORITHM_IDS.has(kebab);
}

function gfHashNoise(x: number, y: number, seed: number): number {
  let e = (Math.imul(0x466f45d, x) ^ Math.imul(0x127409f, y) ^ Math.imul(0x27d4eb2f, seed)) | 0;
  e = Math.imul(e ^ (e >>> 13), 0x4bf19f61);
  return (((e ^ (e >>> 16)) >>> 0) & 255) / 255;
}

export function applyGlyphForgeAlgorithm(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  algorithmId: string,
  settings: GlyphForgeAlgorithmParams = {}
): Uint8ClampedArray {
  const normId = algorithmId.toLowerCase().replace(/_/g, '-');
  const lut = new FastPaletteLUT(palette, settings);
  const out = new Uint8ClampedArray(data.length);

  const rawThresh = settings.threshold ?? 0.5;
  const threshold = rawThresh > 1 ? rawThresh / 100 : rawThresh;
  const strength = Math.max(0, Number(settings.screenStrength ?? settings.strength ?? 1.0));
  const noiseAmount = Math.max(0, Number(settings.noiseAmount ?? settings.noise ?? 0));
  const cellSize = Number(settings.cellSize ?? 8);
  const angleDeg = Number(settings.angle ?? 0);
  const chromaMode = String(settings.chromaMode ?? 'standard');
  const ox = Math.trunc(Number(settings.offsetX ?? 0));
  const oy = Math.trunc(Number(settings.offsetY ?? 0));
  const seed = Math.trunc(Number(settings.temporalSeed ?? 0));
  const scale = Math.max(0.05, Number(settings.scale ?? 1.0));

  const fBias = (threshold - 0.5) * 254;
  const period = Math.max(2, Math.trunc(cellSize));
  const halfCell = period / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = rad ? Math.cos(rad) : 1;
  const sinA = rad ? Math.sin(rad) : 0;
  const step8 = Math.max(0.1, cellSize) / 8;

  for (let y = 0; y < height; y++) {
    const sy = y + oy;
    for (let x = 0; x < width; x++) {
      const sx = x + ox;
      let screen = 128;

      switch (normId) {
        case 'gf-halftone-8x8': {
          const cx = Math.floor(sx / step8);
          const cy = Math.floor(sy / step8);
          screen = ((GF_HALFTONE_8X8[cy & 7][cx & 7] + 0.5) / 64) * 255;
          break;
        }
        case 'gf-radial-screen': {
          const rx = rad ? sx * cosA - sy * sinA : sx;
          const ry = rad ? sx * sinA + sy * cosA : sy;
          const dx = (((rx % period) + period) % period) - halfCell;
          const dy = (((ry % period) + period) % period) - halfCell;
          screen = Math.min(255, (Math.hypot(dx, dy) / (0.707 * period)) * 255);
          break;
        }
        case 'gf-lines-h': {
          screen = ((((sy % period) + period) % period) * 255) / period;
          break;
        }
        case 'gf-lines-v': {
          screen = ((((sx % period) + period) % period) * 255) / period;
          break;
        }
        case 'gf-lines-d': {
          screen = (((((sx + sy) % period) + period) % period) * 255) / period;
          break;
        }
        case 'gf-white-noise': {
          const nx = Math.floor(sx / scale);
          const ny = Math.floor(sy / scale);
          let h = (Math.imul(0x466f45d, nx) ^ Math.imul(0x127409f, ny)) | 0;
          h = Math.imul(h ^ (h >>> 13), 0x4bf19f61);
          screen = ((h ^ (h >>> 16)) >>> 0) & 255;
          break;
        }
      }

      const noiseJitter = noiseAmount > 0 ? (gfHashNoise(x, y, seed) - 0.5) * noiseAmount * 128 : 0;
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      if (chromaMode === 'luminance') {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const cut = Math.max(0, Math.min(255, (screen - 128) * strength + 128 + fBias + noiseJitter));
        const v = lum > cut ? 255 : 0;
        lut.inlineMatch(v, v, v, out, idx);
      } else if (chromaMode === 'perChannel') {
        const cut = Math.max(0, Math.min(255, (screen - 128) * strength + 128 + fBias + noiseJitter));
        out[idx] = r > cut ? 255 : 0;
        out[idx + 1] = g > cut ? 255 : 0;
        out[idx + 2] = b > cut ? 255 : 0;
      } else {
        const l = Math.max(0, Math.min(255, (screen - 128) * strength + 128 - fBias + noiseJitter));
        const e = (l - 128) * 0.5;
        const tr = Math.max(0, Math.min(255, r + e));
        const tg = Math.max(0, Math.min(255, g + e));
        const tb = Math.max(0, Math.min(255, b + e));
        lut.inlineMatch(tr, tg, tb, out, idx);
      }

      out[idx + 3] = data[idx + 3];
    }
  }

  return out;
}
