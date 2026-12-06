// DitherForge Post-Effects Pipeline Execution & Ordering
import type { EffectDescriptor, EffectItem, EffectContext } from './types';
import { compositeEffectLayer } from './blendModes';
import { canonicalizeEffectId, toDescriptorId } from './presets';
import { clearFrameEchoHistory } from './glitch/frameEcho';

/**
 * Canonical default pipeline ordering.
 * Orders effects according to physical optical/electronic signal flow:
 * 1. Color mapping & tonality pre-pass
 * 2. Camera mechanics & optical pre-pass
 * 3. Print, ink & halftone
 * 4. Glitch & signal degradation
 * 5. Analog video / CRT signal & synthesis
 * 6. Glow, Halation & Beam Blooming
 * 7. Film emulsion, texture & compression artifacts
 * 8. Vignette falloff
 * 9. Physical CRT Glass (placed after Vignette in default chain)
 */
export const DEFAULT_PIPELINE_ORDER: string[] = [
  // 1. Color mapping & tonality
  'blueprint',
  'blueprint_cyanotype',
  'blueprint_gf',
  'cyanotype_print',
  'thermal_vision',
  'petrol_sheen',
  'heat_tint',
  'thin_film',
  'chrome',
  'molten',
  'beacon',
  'warhol',
  'starburst_kaleidoscope',
  'solarize',
  'threshold_gf',
  'posterize',
  'posterize_post',
  'posterize_gf',
  'gradient_map',
  'gradient_map_gf',
  'duotone',
  'duotone_gf',
  'anaglyph',
  'splitToning',
  'split_toning',
  'filmFade',
  'film_fade',
  'curves_levels',

  // 2. Camera mechanics & optical pre-pass
  'gate_weave',
  'exposure_flicker',
  'lens_ghost',
  'lens_aberration',
  'chromatic_aberration',
  'kaleidoscope_mirror',
  'swirl_distort',
  'droste',
  'fluted_glass',
  'liquid_glass',
  'vitrine',
  'shatter',
  'lens_refract',
  'glass_orb',
  'frosted_glass',
  'radial_blur',
  'tilt_shift',
  'gaussian_blur_gf',
  'motion_blur',
  'progressive_blur',
  'reduce_noise',
  'lofi',
  'lightwind',
  'warp_bloom',
  'dreamdust',

  // 3. Print, ink & halftone
  'risoMisreg',
  'risograph_misregistration',
  'risograph_gf',
  'rosetteAngles',
  'rosette_angles',
  'halftone',
  'hex_halftone',
  'halftone_cmyk_drops',
  'halftone_screen_gf',
  'forms_halftone',
  'photocopy',
  'photocopy_degradation',
  'emboss_relief',
  'comic',
  'crosshatch',
  'engraving',
  'mezzotint',
  'sketch',
  'ukiyoe',
  'paper_cutout',
  'flow_field',
  'oil_paint',
  'pointillize',
  'watercolor',
  'stippling',
  'smudge_flow',
  'lick',
  'stress_relief',
  'outline',
  'outline_overlay',
  'edge_glow',

  // 4. Glitch & signal degradation
  'bitCrush',
  'bit_crush',
  'sliceGlitch',
  'slice_glitch',
  'blockDisplacement',
  'block_displacement',
  'frameEcho',
  'frame_echo',
  'pixel_sort',
  'rgb_split_gf',
  'datamosh_gf',
  'digital_glitch',
  'fragment_echo',
  'diffuse_scatter',
  'forensics_scan',

  // 5. Analog Video / CRT Signal & Synthesis
  'vhs_tracking',
  'head_switching_noise',
  'scanline_jitter',
  'interlace_combing',
  'convergence_error',
  'phosphor_mask',
  'led_matrix_panel',
  'crt_screen',
  'scanlines',
  'scanline_gf',
  'neon_grid',
  'schematic',

  // 6. Glow, Halation & Beam Blooming
  'halation',
  'phosphor_bloom',
  'glow',
  'inverse_glow',

  // 7. Film emulsion, paper texture & compression artifacts
  'paperTexture',
  'paper_texture',
  'crumpled_paper',
  'light_leaks',
  'film_grain',
  'dust_scratches',
  'blur_sharpen',
  'pixelate',
  'mosaic_tiles',
  'lego_bricks',
  'voxel_3d',
  'hex_mosaic',
  'geometric_pattern',
  'crystallize',
  'iso_extrude',
  'low_poly',
  'stained_glass',
  'truchet',
  'disco_tiles',
  'shapes_grid',
  'lattice',
  'marble',
  'prism',
  'retro_stitch',
  'topography',
  'waves',
  'specimen_boxes',
  'ascii_render',
  'jpeg_artifacts',

  // 8. Vignette falloff
  'vignette',
  'inverse_vignette',

  // 9. Physical CRT Glass (placed after Vignette in default chain)
  'screen_curvature'
];

/**
 * Finds the index of an effect in the canonical pipeline order, checking canonical and descriptor IDs.
 */
function getPipelineOrderIndex(id: string): number {
  const directIdx = DEFAULT_PIPELINE_ORDER.indexOf(id);
  if (directIdx !== -1) return directIdx;
  const canonicalIdx = DEFAULT_PIPELINE_ORDER.indexOf(canonicalizeEffectId(id));
  if (canonicalIdx !== -1) return canonicalIdx;
  const descIdx = DEFAULT_PIPELINE_ORDER.indexOf(toDescriptorId(id));
  if (descIdx !== -1) return descIdx;
  return 999;
}

/**
 * Sorts an array of effect items by the canonical pipeline order.
 */
export function sortEffectsByPipelineOrder(effects: EffectItem[]): EffectItem[] {
  return [...effects].sort((a, b) => {
    const idA = a.type || a.id;
    const idB = b.type || b.id;
    const posA = getPipelineOrderIndex(idA);
    const posB = getPipelineOrderIndex(idB);
    return posA - posB;
  });
}

// Reusable scratch buffer for intermediate layer operations to prevent GC pressure
let pipelineLayerBuffer: Uint8ClampedArray | null = null;
let pipelineAlphaBuffer: Uint8ClampedArray | null = null;

// Reusable shared pipeline context for multi-effect chains (luminance cache, blur scratch buffers)
export interface PipelineSharedContext {
  luminance?: Uint8Array;
  blurScratch?: Float32Array;
  lutCache?: Map<string, Uint8Array>;
  scratchUint8?: Map<number, Uint8ClampedArray>;
  scratchFloat32?: Map<number, Float32Array>;
  getScratchUint8?: (minBytes: number, slot?: number) => Uint8ClampedArray;
  getScratchFloat32?: (minFloats: number, slot?: number) => Float32Array;
}

export function createPipelineSharedContext(): PipelineSharedContext {
  const scratchUint8 = new Map<number, Uint8ClampedArray>();
  const scratchFloat32 = new Map<number, Float32Array>();

  return {
    lutCache: new Map<string, Uint8Array>(),
    scratchUint8,
    scratchFloat32,
    getScratchUint8(minBytes: number, slot = 0): Uint8ClampedArray {
      const existing = scratchUint8.get(slot);
      if (!existing || existing.length !== minBytes) {
        const next = new Uint8ClampedArray(minBytes);
        scratchUint8.set(slot, next);
        return next;
      }
      return existing;
    },
    getScratchFloat32(minFloats: number, slot = 0): Float32Array {
      const existing = scratchFloat32.get(slot);
      if (!existing || existing.length !== minFloats) {
        const next = new Float32Array(minFloats);
        scratchFloat32.set(slot, next);
        return next;
      }
      return existing;
    }
  };
}

/**
 * Applies a stack of effects to an ImageData buffer with blend modes, opacity,
 * alpha preservation, deterministic frame context, and batched shared pass acceleration.
 */
export function applyEffectPipeline(
  imageData: ImageData,
  effects: EffectItem[] = [],
  context: EffectContext = { frameIndex: 0, time: 0, fps: 30 },
  registryLookup?: (id: string) => EffectDescriptor | undefined
): void {
  if (!effects || effects.length === 0) return;

  const width = imageData.width;
  const height = imageData.height;
  const data = imageData.data;
  const len = data.length;
  const numPixels = width * height;

  // Clear temporal buffer histories on sequence start (frame 0) for strict determinism
  if (context.frameIndex === 0) {
    try {
      clearFrameEchoHistory();
    } catch {
      // ignore
    }
  }

  // Pre-scan active effects for metadata (alpha mutation)
  let requiresAlphaRestoration = false;
  for (let i = 0; i < effects.length; i++) {
    const item = effects[i];
    if (!item.enabled) continue;
    const effId = item.type || item.id;
    const descriptor = registryLookup ? registryLookup(effId) : undefined;
    if (descriptor && descriptor.mutatesAlpha === true) {
      requiresAlphaRestoration = true;
      break;
    }
  }

  // Snapshot original alpha channel only if an active effect mutates alpha
  if (requiresAlphaRestoration) {
    if (!pipelineAlphaBuffer || pipelineAlphaBuffer.length !== numPixels) {
      pipelineAlphaBuffer = new Uint8ClampedArray(numPixels);
    }
    for (let i = 0, a = 3; i < numPixels; i++, a += 4) {
      pipelineAlphaBuffer[i] = data[a];
    }
  }

  // Shared execution context across this stack
  const shared: PipelineSharedContext = (context as any)?.shared || createPipelineSharedContext();
  const enrichedContext = { ...context, shared };

  for (let i = 0; i < effects.length; i++) {
    const item = effects[i];
    if (!item.enabled) continue;

    const effId = item.type || item.id;
    const descriptor = registryLookup ? registryLookup(effId) : undefined;
    if (!descriptor) continue;

    const opacity = item.opacity !== undefined ? Number(item.opacity) : 1.0;
    if (opacity <= 0.001) continue;

    const blendMode = item.blendMode || descriptor.defaultBlendMode || 'normal';

    // Fast-path: operate directly in-place on data when opacity is 100%, blendMode is normal,
    // and effect does not forbid in-place operation. Skips layer buffer copy and compositeEffectLayer.
    const canInPlace =
      opacity >= 0.999 &&
      blendMode === 'normal' &&
      descriptor.canOperateInPlace !== false;

    let targetBuffer: Uint8ClampedArray;
    if (canInPlace) {
      targetBuffer = data;
    } else {
      if (!pipelineLayerBuffer || pipelineLayerBuffer.length !== len) {
        pipelineLayerBuffer = new Uint8ClampedArray(len);
      }
      pipelineLayerBuffer.set(data);
      targetBuffer = pipelineLayerBuffer;
    }

    const enrichedContext: EffectContext = { ...context, effectItemId: item.id, shared };

    // Apply the effect onto the target buffer
    try {
      if (typeof descriptor.applyFrame === 'function') {
        descriptor.applyFrame({ data: targetBuffer, width, height }, item.params, context.frameIndex);
      } else if (descriptor.apply.length <= 2) {
        descriptor.apply({ data: targetBuffer, width, height }, item.params);
      } else {
        descriptor.apply(targetBuffer, width, height, item.params, enrichedContext);
      }
    } catch (e) {
      try {
        descriptor.apply({ data: targetBuffer, width, height }, item.params);
      } catch (err) {
        console.error(`Failed to apply effect ${effId}:`, err);
      }
    }

    // Composite layer onto base data when not using in-place fast-path
    if (!canInPlace) {
      compositeEffectLayer(data, targetBuffer, len, opacity, blendMode);
    }
  }

  // Restore exact incoming alpha if an effect mutated it
  if (requiresAlphaRestoration && pipelineAlphaBuffer) {
    for (let i = 0, a = 3; i < numPixels; i++, a += 4) {
      data[a] = pipelineAlphaBuffer[i];
    }
  }
}
