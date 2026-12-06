import type { EffectDescriptor } from '../types';
import { pixelateEffect } from './pixelate';
import { jpegArtifactsEffect } from './jpegArtifacts';
import { halftoneEffect } from './halftone';
import { asciiRenderEffect, ASCII_RENDER_EFFECT_ID, effectParamsToAsciiSettings } from './asciiRender';
import {
  mosaicTilesEffect,
  legoBricksEffect,
  voxel3dEffect,
  hexMosaicEffect,
  geometricPatternEffect
} from './glyphforgeTexture';
import {
  crystallizeEffect,
  isoExtrudeEffect,
  lowPolyEffect,
  stainedGlassEffect,
  truchetEffect,
  discoTilesEffect,
  shapesGridEffect,
  reduceNoiseEffect
} from './glyphforgeTextureMore';
import {
  latticeEffect,
  marbleEffect,
  prismEffect,
  retroStitchEffect,
  topographyEffect,
  wavesEffect,
  formsHalftoneEffect,
  starburstKaleidoscopeEffect,
  forensicsScanEffect,
  specimenBoxesEffect
} from './glyphforgeMaterial';

export const textureEffects: EffectDescriptor[] = [
  pixelateEffect,
  jpegArtifactsEffect,
  halftoneEffect,
  asciiRenderEffect,
  mosaicTilesEffect,
  legoBricksEffect,
  voxel3dEffect,
  hexMosaicEffect,
  geometricPatternEffect,
  crystallizeEffect,
  isoExtrudeEffect,
  lowPolyEffect,
  stainedGlassEffect,
  truchetEffect,
  discoTilesEffect,
  shapesGridEffect,
  reduceNoiseEffect,
  latticeEffect,
  marbleEffect,
  prismEffect,
  retroStitchEffect,
  topographyEffect,
  wavesEffect,
  formsHalftoneEffect,
  starburstKaleidoscopeEffect,
  forensicsScanEffect,
  specimenBoxesEffect
];

export {
  pixelateEffect,
  jpegArtifactsEffect,
  halftoneEffect,
  asciiRenderEffect,
  ASCII_RENDER_EFFECT_ID,
  effectParamsToAsciiSettings,
  mosaicTilesEffect,
  legoBricksEffect,
  voxel3dEffect,
  hexMosaicEffect,
  geometricPatternEffect,
  crystallizeEffect,
  isoExtrudeEffect,
  lowPolyEffect,
  stainedGlassEffect,
  truchetEffect,
  discoTilesEffect,
  shapesGridEffect,
  reduceNoiseEffect,
  latticeEffect,
  marbleEffect,
  prismEffect,
  retroStitchEffect,
  topographyEffect,
  wavesEffect,
  formsHalftoneEffect,
  starburstKaleidoscopeEffect,
  forensicsScanEffect,
  specimenBoxesEffect
};
