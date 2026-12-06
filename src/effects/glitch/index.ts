// DitherForge Phase 5 - Digital / Glitch Effects Index
import type { EffectDescriptor } from '../types';
import { bitCrushEffect } from './bitCrush';
import { sliceGlitchEffect } from './sliceGlitch';
import { blockDisplacementEffect } from './blockDisplacement';
import { frameEchoEffect } from './frameEcho';
import { swirlDistortEffect } from './swirlDistort';
import {
  drosteEffect,
  pixelSortEffect,
  rgbSplitGfEffect,
  datamoshGfEffect,
  digitalGlitchEffect,
  fragmentEchoEffect,
  diffuseScatterEffect
} from './glyphforgeGlitch';

export * from './bitCrush';
export * from './sliceGlitch';
export * from './blockDisplacement';
export * from './frameEcho';
export * from './swirlDistort';
export * from './glyphforgeGlitch';

export const glitchEffects: EffectDescriptor[] = [
  bitCrushEffect,
  sliceGlitchEffect,
  blockDisplacementEffect,
  frameEchoEffect,
  swirlDistortEffect,
  drosteEffect,
  pixelSortEffect,
  rgbSplitGfEffect,
  datamoshGfEffect,
  digitalGlitchEffect,
  fragmentEchoEffect,
  diffuseScatterEffect
];

export {
  bitCrushEffect,
  sliceGlitchEffect,
  blockDisplacementEffect,
  frameEchoEffect,
  swirlDistortEffect
};

export default glitchEffects;
