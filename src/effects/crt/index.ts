import type { EffectDescriptor } from '../types';
import { glowEffect } from './glow';
import { inverseGlowEffect } from './inverseGlow';
import { scanlinesEffect } from './scanlines';
import { phosphorMaskEffect } from './phosphorMask';
import { vhsTrackingEffect } from './vhsTracking';
import { screenCurvatureEffect } from './screenCurvature';
import { convergenceErrorEffect } from './convergenceError';
import { scanlineJitterEffect } from './scanlineJitter';
import { interlaceCombingEffect } from './interlaceCombing';
import { phosphorBloomEffect } from './phosphorBloom';
import { headSwitchingNoiseEffect } from './headSwitchingNoise';
import { ledMatrixPanelEffect } from './ledMatrixPanel';
import {
  crtScreenEffect,
  scanlineGfEffect,
  neonGridEffect,
  schematicEffect
} from './glyphforgeCrt';

export const crtEffects: EffectDescriptor[] = [
  glowEffect,
  inverseGlowEffect,
  scanlinesEffect,
  phosphorMaskEffect,
  vhsTrackingEffect,
  screenCurvatureEffect,
  convergenceErrorEffect,
  scanlineJitterEffect,
  interlaceCombingEffect,
  phosphorBloomEffect,
  headSwitchingNoiseEffect,
  ledMatrixPanelEffect,
  crtScreenEffect,
  scanlineGfEffect,
  neonGridEffect,
  schematicEffect
];

export {
  glowEffect,
  inverseGlowEffect,
  scanlinesEffect,
  phosphorMaskEffect,
  vhsTrackingEffect,
  screenCurvatureEffect,
  convergenceErrorEffect,
  scanlineJitterEffect,
  interlaceCombingEffect,
  phosphorBloomEffect,
  headSwitchingNoiseEffect,
  ledMatrixPanelEffect,
  crtScreenEffect,
  scanlineGfEffect,
  neonGridEffect,
  schematicEffect
};
