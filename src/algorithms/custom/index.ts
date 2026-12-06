// Master Registry and Dispatcher for Custom Vector & Woodcut Dithering Algorithms
// - Shape Shifter (Custom Vector-Shape Band Dithering)
// - Medieval Woodcut Dithering (Block, Contour, Crosshatch, Outline, Parallel)

import { applyShapeShifterDither, DEFAULT_SHAPE_SHIFTER_CONFIG } from './shapeShifter';
import {
  applyMedievalBlock,
  applyMedievalContour,
  applyMedievalCrosshatch,
  applyMedievalOutline,
  applyMedievalParallel
} from './medievalWoodcut';

export * from './shapeShifter';
export * from './medievalWoodcut';

export interface CustomAlgorithmDescriptor {
  id: string;
  name: string;
  category: 'shape_shifter' | 'medieval_woodcut';
  description: string;
  complexity: 'simple' | 'moderate' | 'complex';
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

export const CUSTOM_ALGORITHM_REGISTRY: CustomAlgorithmDescriptor[] = [
  {
    id: 'shape-shifter',
    name: 'Shape Shifter',
    category: 'shape_shifter',
    description: 'Custom band-mapped vector shape dithering with shape sets, feathering, offset/square grids, and custom shapes.',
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
      { id: 'shapeShifterConfig', label: 'Shape Shifter Config', type: 'custom', defaultValue: DEFAULT_SHAPE_SHIFTER_CONFIG }
    ]
  },
  {
    id: 'medieval-block',
    name: 'Medieval Block',
    category: 'medieval_woodcut',
    description: 'Carved woodblock relief dithering with hand-gouged grain seams and chisel texture.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: true,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [
      { id: 'carveDepth', label: 'Carve Depth', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.65 },
      { id: 'woodGrain', label: 'Wood Grain', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.55 },
      { id: 'roughness', label: 'Chisel Roughness', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.45 }
    ]
  },
  {
    id: 'medieval-contour',
    name: 'Medieval Contour',
    category: 'medieval_woodcut',
    description: 'Woodcut topographic elevation contour engraving with weighted ink bands.',
    complexity: 'moderate',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: true,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [
      { id: 'contourFreq', label: 'Contour Rings', type: 'slider', min: 2, max: 28, step: 1, defaultValue: 10 },
      { id: 'lineWeight', label: 'Line Weight', type: 'slider', min: 0.1, max: 1, step: 0.05, defaultValue: 0.55 },
      { id: 'organicDrift', label: 'Organic Drift', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.35 }
    ]
  },
  {
    id: 'medieval-crosshatch',
    name: 'Medieval Crosshatch',
    category: 'medieval_woodcut',
    description: 'Four-stage progressive medieval woodcut/etching crosshatch with organic hand-carved wobble.',
    complexity: 'moderate',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: true,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [
      { id: 'angle', label: 'Hatch Angle', type: 'slider', min: -90, max: 90, step: 5, defaultValue: 45 },
      { id: 'hatchDensity', label: 'Hatch Density', type: 'slider', min: 0.1, max: 1, step: 0.05, defaultValue: 0.65 },
      { id: 'wobble', label: 'Line Wobble', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.35 }
    ]
  },
  {
    id: 'medieval-outline',
    name: 'Medieval Outline',
    category: 'medieval_woodcut',
    description: 'Woodblock silhouette edge extraction with engraved dark shadow fill.',
    complexity: 'moderate',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: true,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [
      { id: 'edgeStrength', label: 'Edge Sensitivity', type: 'slider', min: 0.1, max: 1, step: 0.05, defaultValue: 0.65 },
      { id: 'strokeWidth', label: 'Stroke Width', type: 'slider', min: 0.1, max: 1, step: 0.05, defaultValue: 0.5 },
      { id: 'innerFill', label: 'Shadow Hatch Fill', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.35 }
    ]
  },
  {
    id: 'medieval-parallel',
    name: 'Medieval Parallel',
    category: 'medieval_woodcut',
    description: 'Classic parallel burin line-width woodcut engraving scaled by local brightness.',
    complexity: 'simple',
    features: {
      supportsColorPalettes: true,
      supportsColorDepth: false,
      supportsDpiScale: true,
      supportsLuminanceThreshold: true,
      isDeterministic: true,
      requiresMultiPass: false
    },
    controls: [
      { id: 'angle', label: 'Line Angle', type: 'slider', min: -180, max: 180, step: 5, defaultValue: 15 },
      { id: 'lineSpacing', label: 'Line Spacing', type: 'slider', min: 2, max: 20, step: 0.5, defaultValue: 6 },
      { id: 'engraveContrast', label: 'Engrave Contrast', type: 'slider', min: 0, max: 1, step: 0.05, defaultValue: 0.65 }
    ]
  }
];

export const CUSTOM_ALGORITHM_IDS = new Set<string>(
  CUSTOM_ALGORITHM_REGISTRY.map((a) => a.id)
);

export function isCustomAlgorithm(id: string): boolean {
  if (!id) return false;
  if (CUSTOM_ALGORITHM_IDS.has(id)) return true;
  return CUSTOM_ALGORITHM_IDS.has(id.toLowerCase().replace(/_/g, '-'));
}

export function applyCustomAlgorithm(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  palette: number[][],
  algorithmId: string,
  params: Record<string, any> = {}
): Uint8ClampedArray {
  const norm = algorithmId.toLowerCase().replace(/_/g, '-');
  switch (norm) {
    case 'shape-shifter':
      return applyShapeShifterDither(width, height, data, palette, params);
    case 'medieval-block':
      return applyMedievalBlock(width, height, data, palette, params);
    case 'medieval-contour':
      return applyMedievalContour(width, height, data, palette, params);
    case 'medieval-crosshatch':
      return applyMedievalCrosshatch(width, height, data, palette, params);
    case 'medieval-outline':
      return applyMedievalOutline(width, height, data, palette, params);
    case 'medieval-parallel':
      return applyMedievalParallel(width, height, data, palette, params);
    default:
      return new Uint8ClampedArray(data);
  }
}
