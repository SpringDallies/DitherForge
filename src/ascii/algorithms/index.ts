import type { AsciiAlgorithmDescriptor, AsciiAlgorithmId } from '../types';
import { registerAsciiAlgorithm } from '../pipeline';
import {
  asciiClassicRamp,
  asciiInvertedRamp,
  asciiAdaptiveDensity,
  asciiLocalContrast,
  asciiThreshold,
  asciiPosterized,
  asciiGammaWeighted,
  asciiEdgeEnhanced,
  asciiBrightnessMatched
} from './tonal';
import {
  asciiBayer,
  asciiFloydSteinberg,
  asciiAtkinson,
  asciiStochastic,
  asciiBlueNoise,
  asciiErrorDiffusionBraille
} from './dithering';
import {
  asciiBraille2x4,
  asciiHalfBlock,
  asciiQuadrantBlocks,
  asciiSextantOctant,
  asciiGeometricGlyphs,
  asciiDirectionalGlyphs
} from './geometry';
import {
  asciiContourOutline,
  asciiHalftoneGlyphs,
  asciiTextMosaic,
  asciiSilhouette
} from './artistic';
import {
  asciiForensicBitmap,
  asciiKeycap,
  asciiStudioPalette,
  asciiSpecimen,
  asciiFormsHalftone,
  asciiMixedPools
} from './glyphforgeAscii';

const BASE_FEATURES = {
  supportsColorPalettes: true,
  supportsColorDepth: false,
  supportsDpiScale: false,
  supportsLuminanceThreshold: false,
  isDeterministic: true,
  requiresMultiPass: false
};

export const ASCII_ALGORITHM_REGISTRY: AsciiAlgorithmDescriptor[] = [
  // Family 1: Brightness & tonal mapping (1–8)
  {
    id: 'ascii-classic-ramp',
    name: 'Classic Density Ramp',
    category: 'ascii',
    family: 'tonal',
    description: 'Linear luminance-to-character density ramp mapping.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'contrastCurve', label: 'Tone Curve', type: 'slider', min: 0.4, max: 2.2, step: 0.05, defaultValue: 1.0 }
    ]
  },
  {
    id: 'ascii-inverted-ramp',
    name: 'Inverted Density Ramp',
    category: 'ascii',
    family: 'tonal',
    description: 'Paper-ink dot-gain curve optimized for dark characters on light backgrounds.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'inkWeight', label: 'Ink Weight', type: 'slider', min: 0.5, max: 2.5, step: 0.05, defaultValue: 1.15 },
      { id: 'paperFloor', label: 'Paper Floor', type: 'slider', min: 0.0, max: 0.4, step: 0.02, defaultValue: 0.08 }
    ]
  },
  {
    id: 'ascii-adaptive-density',
    name: 'Adaptive Density',
    category: 'ascii',
    family: 'tonal',
    description: 'Clipped CDF histogram equalization stretching low-contrast frames across the full charset.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'adaptationStrength', label: 'Adaptation', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.75 },
      { id: 'clipLimit', label: 'Clip Limit', type: 'slider', min: 1.0, max: 8.0, step: 0.25, defaultValue: 3.0 }
    ]
  },
  {
    id: 'ascii-local-contrast',
    name: 'Local Contrast Mapping',
    category: 'ascii',
    family: 'tonal',
    description: 'Integral-image local neighborhood contrast enhancement for crisp micro-detail.',
    complexity: 'moderate',
    heavyForLiveVideo: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'windowRadius', label: 'Window Radius', type: 'slider', min: 1, max: 8, step: 1, defaultValue: 3 },
      { id: 'localGain', label: 'Local Gain', type: 'slider', min: 0.0, max: 2.5, step: 0.05, defaultValue: 1.1 },
      { id: 'noiseFloor', label: 'Noise Floor', type: 'slider', min: 0.01, max: 0.2, step: 0.01, defaultValue: 0.05 }
    ]
  },
  {
    id: 'ascii-threshold',
    name: 'Threshold ASCII',
    category: 'ascii',
    family: 'tonal',
    description: 'High-contrast binary or multi-band stencil character cutoff.',
    complexity: 'simple',
    features: { ...BASE_FEATURES, supportsLuminanceThreshold: true },
    controls: [
      { id: 'threshold', label: 'Threshold', type: 'slider', min: 0.05, max: 0.95, step: 0.02, defaultValue: 0.5 },
      { id: 'bandWidth', label: 'Transition Band', type: 'slider', min: 0.0, max: 0.4, step: 0.02, defaultValue: 0.05 },
      { id: 'levels', label: 'Bands', type: 'slider', min: 2, max: 4, step: 1, defaultValue: 2 }
    ]
  },
  {
    id: 'ascii-posterized',
    name: 'Posterized ASCII',
    category: 'ascii',
    family: 'tonal',
    description: 'Quantizes luminance into flat cel-shaded glyph bands.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'posterLevels', label: 'Poster Levels', type: 'slider', min: 2, max: 16, step: 1, defaultValue: 5 },
      { id: 'stepBias', label: 'Step Bias', type: 'slider', min: -0.4, max: 0.4, step: 0.02, defaultValue: 0.0 }
    ]
  },
  {
    id: 'ascii-gamma-weighted',
    name: 'Gamma-Weighted Mapping',
    category: 'ascii',
    family: 'tonal',
    description: 'Matches linear luminance against calibrated per-font glyph ink coverage.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'gamma', label: 'Gamma', type: 'slider', min: 0.3, max: 3.0, step: 0.05, defaultValue: 1.2 },
      { id: 'coverageMatchWeight', label: 'Calibration Match', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 1.0 }
    ]
  },
  {
    id: 'ascii-edge-enhanced',
    name: 'Edge-Enhanced ASCII',
    category: 'ascii',
    family: 'tonal',
    description: 'Blends Sobel edge magnitude with optional directional stroke glyph overrides.',
    complexity: 'moderate',
    heavyForLiveVideo: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'edgeStrength', label: 'Edge Boost', type: 'slider', min: 0.0, max: 2.0, step: 0.05, defaultValue: 0.85 },
      { id: 'edgeThreshold', label: 'Edge Threshold', type: 'slider', min: 0.1, max: 0.9, step: 0.02, defaultValue: 0.35 },
      { id: 'structuralOverride', label: 'Stroke Override', type: 'toggle', defaultValue: true }
    ]
  },
  {
    id: 'ascii-brightness-matched',
    name: 'Brightness Matched',
    category: 'ascii',
    family: 'tonal',
    description: 'Brightness-matched ASCII mode selecting glyphs by true rendered foreground/background luminance with optional diffusion.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'brightnessWeight', label: 'Color Brightness Match', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 1.0 },
      { id: 'errorDiffusion', label: 'Error Diffusion', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.35 }
    ]
  },

  // Family 2: Dithering-based ASCII (9–14)
  {
    id: 'ascii-bayer',
    name: 'Ordered Bayer ASCII',
    category: 'ascii',
    family: 'dithering',
    description: 'Structured Bayer threshold matrix character alternation for clean gradients.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      {
        id: 'matrixSize',
        label: 'Matrix Size',
        type: 'dropdown',
        defaultValue: '4x4',
        options: [
          { value: '2x2', label: '2×2' },
          { value: '4x4', label: '4×4' },
          { value: '8x8', label: '8×8' }
        ]
      },
      { id: 'ditherStrength', label: 'Dither Strength', type: 'slider', min: 0.0, max: 1.5, step: 0.05, defaultValue: 1.0 }
    ]
  },
  {
    id: 'ascii-floyd-steinberg',
    name: 'Floyd-Steinberg ASCII',
    category: 'ascii',
    family: 'dithering',
    description: 'Serpentine Floyd-Steinberg diffusion of calibrated glyph-coverage quantization error.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'diffusionStrength', label: 'Diffusion Strength', type: 'slider', min: 0.0, max: 1.2, step: 0.05, defaultValue: 0.9 },
      { id: 'serpentine', label: 'Serpentine Scan', type: 'toggle', defaultValue: true }
    ]
  },
  {
    id: 'ascii-atkinson',
    name: 'Atkinson ASCII',
    category: 'ascii',
    family: 'dithering',
    description: 'High-contrast 75%-retention Atkinson error diffusion across character cells.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'diffusionStrength', label: 'Diffusion Strength', type: 'slider', min: 0.0, max: 1.2, step: 0.05, defaultValue: 1.0 },
      { id: 'serpentine', label: 'Serpentine Scan', type: 'toggle', defaultValue: false }
    ]
  },
  {
    id: 'ascii-stochastic',
    name: 'Stochastic ASCII',
    category: 'ascii',
    family: 'dithering',
    description: 'Deterministic TPDF noise dithering eliminating contour banding.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'noiseSpread', label: 'Noise Spread', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.35 },
      { id: 'temporal', label: 'Animate Grain', type: 'toggle', defaultValue: false }
    ]
  },
  {
    id: 'ascii-blue-noise',
    name: 'Blue-Noise ASCII',
    category: 'ascii',
    family: 'dithering',
    description: '32×32 tileable blue-noise mask providing organic clumpless character dispersion.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'blueNoiseStrength', label: 'Blue-Noise Strength', type: 'slider', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.9 },
      { id: 'tileOffset', label: 'Tile Phase', type: 'slider', min: 0, max: 31, step: 1, defaultValue: 0 }
    ]
  },
  {
    id: 'ascii-error-diffusion-braille',
    name: 'Error-Diffusion Braille',
    category: 'ascii',
    family: 'dithering',
    description: '2×4 sub-cell Floyd-Steinberg dot diffusion packed into Unicode Braille (U+2800..U+28FF).',
    complexity: 'complex',
    heavyForLiveVideo: true,
    usesSubCellSampling: true,
    features: { ...BASE_FEATURES, supportsLuminanceThreshold: true },
    controls: [
      { id: 'threshold', label: 'Dot Threshold', type: 'slider', min: 0.1, max: 0.9, step: 0.02, defaultValue: 0.5 },
      { id: 'diffusionStrength', label: 'Diffusion Strength', type: 'slider', min: 0.0, max: 1.2, step: 0.05, defaultValue: 1.0 },
      { id: 'serpentine', label: 'Serpentine Scan', type: 'toggle', defaultValue: true },
      { id: 'invertDots', label: 'Invert Dots', type: 'toggle', defaultValue: false }
    ]
  },

  // Family 3: Character geometry (15–20)
  {
    id: 'ascii-braille-2x4',
    name: 'Braille 2×4',
    category: 'ascii',
    family: 'geometry',
    description: 'High-resolution 2×4 sub-pixel Unicode Braille threshold matrix.',
    complexity: 'moderate',
    usesSubCellSampling: true,
    features: { ...BASE_FEATURES, supportsLuminanceThreshold: true },
    controls: [
      { id: 'threshold', label: 'Dot Threshold', type: 'slider', min: 0.05, max: 0.95, step: 0.02, defaultValue: 0.5 },
      { id: 'subDotDither', label: 'Sub-Dot Ordered Dither', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.0 },
      { id: 'invertDots', label: 'Invert Dots', type: 'toggle', defaultValue: false }
    ]
  },
  {
    id: 'ascii-half-block',
    name: 'Half-Block',
    category: 'ascii',
    family: 'geometry',
    description: 'True dual-color 2× vertical resolution using Upper Half Block (▀) fg/bg pairs.',
    complexity: 'simple',
    usesSubCellSampling: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'mergeThreshold', label: 'Solid Merge Threshold', type: 'slider', min: 0, max: 40, step: 1, defaultValue: 6 }
    ]
  },
  {
    id: 'ascii-quadrant-blocks',
    name: 'Quadrant Blocks',
    category: 'ascii',
    family: 'geometry',
    description: '2×2 sub-cell geometric edge fitting using all 16 Unicode quadrant blocks.',
    complexity: 'moderate',
    usesSubCellSampling: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'dualColor', label: 'Dual-Color Per Cell', type: 'toggle', defaultValue: true },
      { id: 'threshold', label: 'Mono Split Threshold', type: 'slider', min: 0.1, max: 0.9, step: 0.02, defaultValue: 0.5 }
    ]
  },
  {
    id: 'ascii-sextant-octant',
    name: 'Sextant & Octant Blocks',
    category: 'ascii',
    family: 'geometry',
    description: '2×3 sub-cell Unicode Legacy Computing sextants (U+1FB00..U+1FB3B) with dual color.',
    complexity: 'complex',
    heavyForLiveVideo: true,
    usesSubCellSampling: true,
    features: { ...BASE_FEATURES },
    controls: [
      {
        id: 'mode',
        label: 'Block Mode',
        type: 'dropdown',
        defaultValue: 'auto',
        options: [
          { value: 'auto', label: 'Sextant (2×3)' },
          { value: 'quadrant-fallback', label: 'Quadrant (2×2)' }
        ]
      },
      { id: 'dualColor', label: 'Dual-Color Per Cell', type: 'toggle', defaultValue: true },
      { id: 'thresholdBias', label: 'Split Bias', type: 'slider', min: -0.3, max: 0.3, step: 0.02, defaultValue: 0.0 }
    ]
  },
  {
    id: 'ascii-geometric-glyphs',
    name: 'Geometric Glyphs',
    category: 'ascii',
    family: 'geometry',
    description: 'Matches 6-zone sub-cell luminance shapes against calibrated 2D glyph ink vectors.',
    complexity: 'complex',
    heavyForLiveVideo: true,
    usesSubCellSampling: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'shapeWeight', label: 'Shape vs Luma', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.75 },
      { id: 'contrastBoost', label: 'Shape Contrast', type: 'slider', min: 0.5, max: 2.5, step: 0.05, defaultValue: 1.25 }
    ]
  },
  {
    id: 'ascii-directional-glyphs',
    name: 'Directional Glyphs',
    category: 'ascii',
    family: 'geometry',
    description: 'Aligns slashes, box diagonals, or arrows tangentially along image contours.',
    complexity: 'moderate',
    heavyForLiveVideo: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'edgeThreshold', label: 'Edge Threshold', type: 'slider', min: 0.05, max: 0.8, step: 0.02, defaultValue: 0.22 },
      {
        id: 'directionalSet',
        label: 'Stroke Style',
        type: 'dropdown',
        defaultValue: 'ascii-slashes',
        options: [
          { value: 'ascii-slashes', label: 'ASCII (- / | \\)' },
          { value: 'box-diagonals', label: 'Box (─ ╱ │ ╲)' },
          { value: 'arrows', label: '8-Way Arrows' }
        ]
      },
      { id: 'interiorFill', label: 'Interior Fill', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.5 }
    ]
  },

  // Family 4: Artistic rendering (21–24)
  {
    id: 'ascii-contour-outline',
    name: 'Contour / Outline ASCII',
    category: 'ascii',
    family: 'artistic',
    description: 'Thinned 1-cell non-maximum-suppressed hysteresis edge contours.',
    complexity: 'complex',
    heavyForLiveVideo: true,
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'highThreshold', label: 'High Threshold', type: 'slider', min: 0.1, max: 0.9, step: 0.02, defaultValue: 0.35 },
      { id: 'lowThreshold', label: 'Low Threshold', type: 'slider', min: 0.02, max: 0.5, step: 0.02, defaultValue: 0.15 },
      { id: 'fillOpacity', label: 'Interior Shading', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.0 },
      { id: 'useBoxChars', label: 'Box Drawing Strokes', type: 'toggle', defaultValue: true }
    ]
  },
  {
    id: 'ascii-halftone-glyphs',
    name: 'Halftone Glyphs',
    category: 'ascii',
    family: 'artistic',
    description: 'Rotated print-screen spot function mapped onto progressive dot/symbol glyphs.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'screenAngle', label: 'Screen Angle', type: 'slider', min: 0, max: 90, step: 1, defaultValue: 45, unit: '°' },
      { id: 'screenFreq', label: 'Screen Frequency', type: 'slider', min: 0.2, max: 4.0, step: 0.1, defaultValue: 1.0 },
      { id: 'dotGain', label: 'Dot Gain', type: 'slider', min: -0.4, max: 0.4, step: 0.02, defaultValue: 0.1 }
    ]
  },
  {
    id: 'ascii-text-mosaic',
    name: 'Text Mosaic',
    category: 'ascii',
    family: 'artistic',
    description: 'Tiles custom phrases or messages across the frame modulated by image luminance and color.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'customText', label: 'Mosaic Text', type: 'text', defaultValue: 'DITHERFORGE ' },
      { id: 'minLuminance', label: 'Min Luminance Cutoff', type: 'slider', min: 0.0, max: 0.8, step: 0.02, defaultValue: 0.08 },
      { id: 'rowStagger', label: 'Row Stagger', type: 'slider', min: 0, max: 16, step: 1, defaultValue: 0 },
      { id: 'scaleByLuma', label: 'Luminance Boost', type: 'toggle', defaultValue: false }
    ]
  },
  {
    id: 'ascii-silhouette',
    name: 'Silhouette ASCII',
    category: 'ascii',
    family: 'artistic',
    description: 'Automatic Otsu subject isolation carving shaded ASCII silhouettes against clean backgrounds.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'autoOtsu', label: 'Auto Otsu Cutoff', type: 'toggle', defaultValue: true },
      { id: 'cutoff', label: 'Manual Cutoff', type: 'slider', min: 0.05, max: 0.95, step: 0.02, defaultValue: 0.5 },
      { id: 'invertMask', label: 'Invert Silhouette', type: 'toggle', defaultValue: false },
      { id: 'softEdge', label: 'Edge Softness', type: 'slider', min: 0.0, max: 0.3, step: 0.01, defaultValue: 0.05 }
    ]
  },
  // Family 5: GlyphForge Verbatim ASCII Modes (25–30)
  {
    id: 'ascii-forensic-bitmap',
    name: 'Forensic 5×5 Bitmap',
    category: 'ascii',
    family: 'geometry',
    description: 'GlyphForge Forensics hardware 5x5 bitmap glyph matrix with S-curve X-ray contrast, scanlines, and corner marks.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'xContrast', label: 'X-Ray Contrast', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.6 },
      { id: 'coverage', label: 'Coverage Hatch', type: 'slider', min: 0.1, max: 1.0, step: 0.02, defaultValue: 1.0 },
      { id: 'overlay', label: 'Diagnostic Overlay', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.55 },
      { id: 'scanlines', label: 'Monitor Scanlines', type: 'toggle', defaultValue: true }
    ]
  },
  {
    id: 'ascii-keycap',
    name: 'Keycap ASCII',
    category: 'ascii',
    family: 'artistic',
    description: 'GlyphForge 3D molded mechanical keycaps with bevel lighting, hollow highlight caps, matrix grid, and accent legends.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'keySize', label: 'Key Size', type: 'slider', min: 10, max: 95, step: 1, defaultValue: 35 },
      { id: 'gap', label: 'Key Gap', type: 'slider', min: 0.05, max: 0.65, step: 0.02, defaultValue: 0.24 },
      { id: 'radius', label: 'Corner Radius', type: 'slider', min: 0.0, max: 0.85, step: 0.05, defaultValue: 0.28 },
      { id: 'bevel', label: 'Keycap Bevel', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.4 },
      { id: 'cutoff', label: 'Dark Cutoff', type: 'slider', min: 0.0, max: 0.6, step: 0.02, defaultValue: 0.16 },
      { id: 'invertKeys', label: 'Highlight Glass Caps', type: 'slider', min: 0.0, max: 0.8, step: 0.05, defaultValue: 0.2 },
      { id: 'accent', label: 'Accent Keys', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.18 },
      { id: 'grid', label: 'Plate Grid', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.22 },
      {
        id: 'kcChars',
        label: 'Keycap Legends',
        type: 'dropdown',
        defaultValue: 'classic',
        options: [
          { value: 'classic', label: 'Classic Legends' },
          { value: 'hex', label: 'Hexadecimal' },
          { value: 'binary', label: 'Binary 01' },
          { value: 'letters', label: 'Letter Keys' },
          { value: 'blocks', label: 'Block Shades' }
        ]
      },
      { id: 'keyColor', label: 'Keycap Base Color', type: 'color', defaultValue: '#4a9e96' },
      { id: 'accentColor', label: 'Accent Key Color', type: 'color', defaultValue: '#f2ce4a' }
    ]
  },
  {
    id: 'ascii-studio-palette',
    name: 'ASCII Studio Bands',
    category: 'ascii',
    family: 'artistic',
    description: 'GlyphForge ASCII Studio quantized luminance bands across 15 curated neon/studio palettes.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      {
        id: 'studioPalette',
        label: 'Studio Palette',
        type: 'dropdown',
        defaultValue: 'acidPop',
        options: [
          { value: 'acidPop', label: 'Acid Pop' },
          { value: 'cmykShock', label: 'CMYK Shock' },
          { value: 'yvesDots', label: 'Yves Dots' },
          { value: 'candyDots', label: 'Candy Dots' },
          { value: 'toxicGreen', label: 'Toxic Green' },
          { value: 'purplePop', label: 'Purple Pop' },
          { value: 'nightDots', label: 'Night Dots' },
          { value: 'lemonade', label: 'Lemonade' },
          { value: 'neonSunset', label: 'Neon Sunset' },
          { value: 'cottonCandy', label: 'Cotton Candy' },
          { value: 'laserGrid', label: 'Laser Grid' },
          { value: 'vapor', label: 'Vapor' },
          { value: 'heat', label: 'Heat' },
          { value: 'blueprint', label: 'Blueprint' },
          { value: 'mono', label: 'Studio Mono' }
        ]
      },
      { id: 'bandSpread', label: 'Band Spread', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.2 },
      { id: 'confetti', label: 'Color Confetti', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.05 },
      { id: 'seed', label: 'Seed', type: 'slider', min: 1, max: 99, step: 1, defaultValue: 1 }
    ]
  },
  {
    id: 'ascii-specimen',
    name: 'Specimen Inspector',
    category: 'ascii',
    family: 'geometry',
    description: 'GlyphForge Sobel-saliency Specimen Inspector with 6-quadrant callout boxes, coordinate tags, and dashed Bezier connectors.',
    complexity: 'moderate',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'gridLines', label: 'Grid Lines', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.35 },
      { id: 'boxDensity', label: 'Specimen Boxes', type: 'slider', min: 0.1, max: 1.0, step: 0.05, defaultValue: 0.67 },
      { id: 'boxSize', label: 'Box Scale', type: 'slider', min: 0.4, max: 2.0, step: 0.05, defaultValue: 1.0 },
      { id: 'connectors', label: 'Bezier Connectors', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.55 },
      { id: 'asciiMix', label: 'ASCII Underlay', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.1 },
      { id: 'seed', label: 'Seed', type: 'slider', min: 1, max: 99, step: 1, defaultValue: 1 },
      { id: 'boxColor', label: 'Box Highlight Color', type: 'color', defaultValue: '#b4dc64' }
    ]
  },
  {
    id: 'ascii-forms-halftone',
    name: 'Forms Matrix',
    category: 'ascii',
    family: 'artistic',
    description: 'GlyphForge geometric form matrix (flower, ring, diamond, hourglass, dot) scaled by cell luminance.',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      {
        id: 'formShape',
        label: 'Form Shape',
        type: 'dropdown',
        defaultValue: 'flower',
        options: [
          { value: 'flower', label: 'Flower Petals' },
          { value: 'ring', label: 'Ring' },
          { value: 'diamond', label: 'Diamond' },
          { value: 'hourglass', label: 'Hourglass' },
          { value: 'dot', label: 'Circle Dot' }
        ]
      },
      { id: 'power', label: 'Size Power', type: 'slider', min: 0.3, max: 2.5, step: 0.05, defaultValue: 1.0 },
      { id: 'rays', label: 'Petal Rays', type: 'slider', min: 3, max: 12, step: 1, defaultValue: 6 },
      { id: 'jitter', label: 'Cell Jitter', type: 'slider', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.0 }
    ]
  },
  {
    id: 'ascii-mixed-pools',
    name: 'Mixed Style Pools',
    category: 'ascii',
    family: 'tonal',
    description: 'GlyphForge multi-pool deterministic hash character mixer (shades, vertical lines, diagonals, crosses, diamonds).',
    complexity: 'simple',
    features: { ...BASE_FEATURES },
    controls: [
      { id: 'coverage', label: 'Coverage Hatch', type: 'slider', min: 0.1, max: 1.0, step: 0.02, defaultValue: 1.0 }
    ]
  }
];

export const ASCII_ALGORITHM_IDS = new Set<string>(ASCII_ALGORITHM_REGISTRY.map((a) => a.id));

/** ASCII modes whose artwork is produced pixel-for-pixel via customCellRasterizer rather than vector text */
export const CUSTOM_RASTER_ASCII_IDS = new Set<string>([
  'ascii-forensic-bitmap',
  'ascii-keycap',
  'ascii-specimen',
  'ascii-forms-halftone'
]);

export function usesCustomAsciiRasterizer(id?: string): boolean {
  return Boolean(id && CUSTOM_RASTER_ASCII_IDS.has(id));
}

export function isAsciiAlgorithmId(id: string): id is AsciiAlgorithmId {
  return ASCII_ALGORITHM_IDS.has(id);
}

let registered = false;

export function registerAllAsciiAlgorithms(): void {
  if (registered) return;
  registered = true;

  // Family 1
  registerAsciiAlgorithm('ascii-classic-ramp', asciiClassicRamp);
  registerAsciiAlgorithm('ascii-inverted-ramp', asciiInvertedRamp);
  registerAsciiAlgorithm('ascii-adaptive-density', asciiAdaptiveDensity);
  registerAsciiAlgorithm('ascii-local-contrast', asciiLocalContrast);
  registerAsciiAlgorithm('ascii-threshold', asciiThreshold);
  registerAsciiAlgorithm('ascii-posterized', asciiPosterized);
  registerAsciiAlgorithm('ascii-gamma-weighted', asciiGammaWeighted);
  registerAsciiAlgorithm('ascii-edge-enhanced', asciiEdgeEnhanced);
  registerAsciiAlgorithm('ascii-brightness-matched', asciiBrightnessMatched);

  // Family 2
  registerAsciiAlgorithm('ascii-bayer', asciiBayer);
  registerAsciiAlgorithm('ascii-floyd-steinberg', asciiFloydSteinberg);
  registerAsciiAlgorithm('ascii-atkinson', asciiAtkinson);
  registerAsciiAlgorithm('ascii-stochastic', asciiStochastic);
  registerAsciiAlgorithm('ascii-blue-noise', asciiBlueNoise);
  registerAsciiAlgorithm('ascii-error-diffusion-braille', asciiErrorDiffusionBraille);

  // Family 3
  registerAsciiAlgorithm('ascii-braille-2x4', asciiBraille2x4);
  registerAsciiAlgorithm('ascii-half-block', asciiHalfBlock);
  registerAsciiAlgorithm('ascii-quadrant-blocks', asciiQuadrantBlocks);
  registerAsciiAlgorithm('ascii-sextant-octant', asciiSextantOctant);
  registerAsciiAlgorithm('ascii-geometric-glyphs', asciiGeometricGlyphs);
  registerAsciiAlgorithm('ascii-directional-glyphs', asciiDirectionalGlyphs);

  // Family 4
  registerAsciiAlgorithm('ascii-contour-outline', asciiContourOutline);
  registerAsciiAlgorithm('ascii-halftone-glyphs', asciiHalftoneGlyphs);
  registerAsciiAlgorithm('ascii-text-mosaic', asciiTextMosaic);
  registerAsciiAlgorithm('ascii-silhouette', asciiSilhouette);

  // Family 5: GlyphForge Verbatim ASCII Modes
  registerAsciiAlgorithm('ascii-forensic-bitmap', asciiForensicBitmap);
  registerAsciiAlgorithm('ascii-keycap', asciiKeycap);
  registerAsciiAlgorithm('ascii-studio-palette', asciiStudioPalette);
  registerAsciiAlgorithm('ascii-specimen', asciiSpecimen);
  registerAsciiAlgorithm('ascii-forms-halftone', asciiFormsHalftone);
  registerAsciiAlgorithm('ascii-mixed-pools', asciiMixedPools);
}
