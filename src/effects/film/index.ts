import type { EffectDescriptor } from '../types';
import { lensAberrationEffect } from './lensAberration';
import { blurSharpenEffect } from './blurSharpen';
import { curvesLevelsEffect } from './curvesLevels';
import { vignetteEffect } from './vignette';
import { inverseVignetteEffect } from './inverseVignette';
import { halationEffect } from './halation';
import { filmGrainEffect } from './filmGrain';
import { gradientMapEffect } from './gradientMap';
import { dustScratchesEffect } from './dustScratches';
import { lightLeaksEffect } from './lightLeaks';
import { gateWeaveEffect } from './gateWeave';
import { exposureFlickerEffect } from './exposureFlicker';
import { lensGhostEffect } from './lensGhost';
import { flutedGlassEffect, glassOrbEffect, frostedGlassEffect, radialBlurEffect } from './glyphforgeGlass';
import {
  liquidGlassEffect,
  vitrineEffect,
  shatterEffect,
  lensRefractEffect
} from './glyphforgeLiquidGlass';
import {
  lightwindEffect,
  lofiEffect,
  warpBloomEffect,
  tiltShiftEffect,
  gaussianBlurGfEffect,
  motionBlurEffect,
  dreamdustEffect,
  progressiveBlurEffect
} from './glyphforgeOpticsBlur';

export const filmEffects: EffectDescriptor[] = [
  lensAberrationEffect,
  blurSharpenEffect,
  curvesLevelsEffect,
  vignetteEffect,
  inverseVignetteEffect,
  halationEffect,
  filmGrainEffect,
  gradientMapEffect,
  dustScratchesEffect,
  lightLeaksEffect,
  gateWeaveEffect,
  exposureFlickerEffect,
  lensGhostEffect,
  flutedGlassEffect,
  glassOrbEffect,
  frostedGlassEffect,
  radialBlurEffect,
  liquidGlassEffect,
  vitrineEffect,
  shatterEffect,
  lensRefractEffect,
  lightwindEffect,
  lofiEffect,
  warpBloomEffect,
  tiltShiftEffect,
  gaussianBlurGfEffect,
  motionBlurEffect,
  dreamdustEffect,
  progressiveBlurEffect
];

export {
  lensAberrationEffect,
  blurSharpenEffect,
  curvesLevelsEffect,
  vignetteEffect,
  inverseVignetteEffect,
  halationEffect,
  filmGrainEffect,
  gradientMapEffect,
  dustScratchesEffect,
  lightLeaksEffect,
  gateWeaveEffect,
  exposureFlickerEffect,
  lensGhostEffect,
  flutedGlassEffect,
  glassOrbEffect,
  frostedGlassEffect,
  radialBlurEffect,
  liquidGlassEffect,
  vitrineEffect,
  shatterEffect,
  lensRefractEffect,
  lightwindEffect,
  lofiEffect,
  warpBloomEffect,
  tiltShiftEffect,
  gaussianBlurGfEffect,
  motionBlurEffect,
  dreamdustEffect,
  progressiveBlurEffect
};
