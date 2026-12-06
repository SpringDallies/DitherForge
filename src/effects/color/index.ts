// DitherForge Phase 6 - Color / Stylization Effects Index
import type { EffectDescriptor } from '../types';
import { splitToningEffect, splitToningDescriptor } from './splitToning';
import { filmFadeEffect, filmFadeDescriptor } from './filmFade';
import { posterizeEffect, posterizeDescriptor } from './posterize';
import { outlineEffect, outlineDescriptor } from './outline';
import { solarizeEffect, solarizeDescriptor } from './solarize';
import { blueprintEffect, blueprintDescriptor } from './blueprint';

export * from './splitToning';
export * from './filmFade';
export * from './posterize';
export * from './outline';
export * from './solarize';
export * from './blueprint';

import {
  thermalVisionEffect,
  petrolSheenEffect,
  heatTintEffect,
  edgeGlowEffect,
  kaleidoscopeMirrorEffect
} from './glyphforgeColor';
import {
  anaglyphEffect,
  chromeEffect,
  duotoneGfEffect,
  gradientMapGfEffect,
  posterizeGfEffect,
  thinFilmEffect,
  warholEffect,
  thresholdGfEffect
} from './glyphforgeColorMore';
import {
  moltenEffect,
  blueprintGfEffect,
  beaconEffect
} from './glyphforgeShadersColor';

export const colorEffects: EffectDescriptor[] = [
  splitToningEffect,
  filmFadeEffect,
  posterizeEffect,
  outlineEffect,
  solarizeEffect,
  blueprintEffect,
  thermalVisionEffect,
  petrolSheenEffect,
  heatTintEffect,
  edgeGlowEffect,
  kaleidoscopeMirrorEffect,
  anaglyphEffect,
  chromeEffect,
  duotoneGfEffect,
  gradientMapGfEffect,
  posterizeGfEffect,
  thinFilmEffect,
  warholEffect,
  thresholdGfEffect,
  moltenEffect,
  blueprintGfEffect,
  beaconEffect
];

export {
  splitToningEffect,
  splitToningDescriptor,
  filmFadeEffect,
  filmFadeDescriptor,
  posterizeEffect,
  posterizeDescriptor,
  outlineEffect,
  outlineDescriptor,
  solarizeEffect,
  solarizeDescriptor,
  blueprintEffect,
  blueprintDescriptor
};

export default colorEffects;
