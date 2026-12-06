// DitherForge Phase 4 - Print / Analog Media Effects Index
import type { EffectDescriptor } from '../types';
import { risographEffect } from './risograph';
import { photocopyEffect } from './photocopy';
import { paperTextureEffect } from './paperTexture';
import { rosetteAnglesEffect } from './rosetteAngles';

export * from './risograph';
export * from './photocopy';
export * from './paperTexture';
export * from './rosetteAngles';

import {
  hexHalftoneEffect,
  crumpledPaperEffect,
  cyanotypePrintEffect,
  embossReliefEffect
} from './glyphforgePrint';
import {
  comicEffect,
  crosshatchEffect,
  engravingEffect,
  mezzotintEffect,
  sketchEffect,
  ukiyoeEffect,
  halftoneCmykDropsEffect,
  halftoneScreenGfEffect,
  risographGfEffect,
  paperCutoutEffect
} from './glyphforgePrintMore';
import {
  flowFieldEffect,
  oilPaintEffect,
  pointillizeEffect,
  watercolorEffect,
  stipplingEffect,
  smudgeFlowEffect
} from './glyphforgePaint';
import { lickEffect, stressReliefEffect } from './mixedMedia';

export const printEffects: EffectDescriptor[] = [
  risographEffect,
  photocopyEffect,
  paperTextureEffect,
  rosetteAnglesEffect,
  hexHalftoneEffect,
  crumpledPaperEffect,
  cyanotypePrintEffect,
  embossReliefEffect,
  comicEffect,
  crosshatchEffect,
  engravingEffect,
  mezzotintEffect,
  sketchEffect,
  ukiyoeEffect,
  halftoneCmykDropsEffect,
  halftoneScreenGfEffect,
  risographGfEffect,
  paperCutoutEffect,
  flowFieldEffect,
  oilPaintEffect,
  pointillizeEffect,
  watercolorEffect,
  stipplingEffect,
  smudgeFlowEffect,
  lickEffect,
  stressReliefEffect
];

export {
  risographEffect,
  photocopyEffect,
  paperTextureEffect,
  rosetteAnglesEffect,
  hexHalftoneEffect,
  crumpledPaperEffect,
  cyanotypePrintEffect,
  embossReliefEffect,
  comicEffect,
  crosshatchEffect,
  engravingEffect,
  mezzotintEffect,
  sketchEffect,
  ukiyoeEffect,
  halftoneCmykDropsEffect,
  halftoneScreenGfEffect,
  risographGfEffect,
  paperCutoutEffect,
  flowFieldEffect,
  oilPaintEffect,
  pointillizeEffect,
  watercolorEffect,
  stipplingEffect,
  smudgeFlowEffect,
  lickEffect,
  stressReliefEffect
};

export default printEffects;
