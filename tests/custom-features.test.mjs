import assert from 'node:assert';
import {
  CUSTOM_ALGORITHM_REGISTRY,
  isCustomAlgorithm,
  applyCustomAlgorithm,
} from '../src/algorithms/custom/index.ts';
import {
  BUILTIN_SHAPE_SETS,
  DEFAULT_SHAPE_SHIFTER_CONFIG,
  computeBandRanges,
  evalShapePrimitive,
} from '../src/algorithms/custom/shapeShifter.ts';
import { CUSTOM_BUILTIN_PALETTES, ALL_APP_PALETTES, findAppPaletteById } from '../src/utils/customPalettes.ts';
import {
  rgbToOklch,
  oklchToRgb,
  paletteToSwatches,
  swatchesToPalette,
  generateHarmonySwatches,
  equalizePaletteLightness,
  generateOklchRamp,
  shuffleUnlockedSwatchesForge,
  sortSwatchesForge,
  sampleSwatchesFromBuffer,
  renderGradientBuffer,
} from '../src/utils/colourForge.ts';
import { lickEffect, stressReliefEffect } from '../src/effects/print/mixedMedia.ts';
import { getEffectDescriptor } from '../src/effects/index.ts';
import { scaleAlgoParamsForPreview, scaleEffectsForPreview } from '../src/utils/previewScale.ts';
import {
  ALL_THEME_IDS,
  ALL_SKIN_IDS,
  RARE_THEME_COMBINATIONS,
  encodeThemeCode,
  decodeThemeCode,
  detectRareThemeCombo,
} from '../src/utils/themeCodes.ts';
import { ASCII_ALGORITHM_REGISTRY, ASCII_EFFECT_DESCRIPTORS, DEFAULT_ASCII_SETTINGS, renderAsciiFrame } from '../src/ascii/index.ts';
import { ALGORITHM_DISPATCH, dispatchDither } from '../src/dither-engine/engine/index.js';
import { LEGACY_ALGORITHM_REGISTRY, applyLegacyAlgorithm } from '../src/algorithms/legacy/index.ts';
import { GLYPHFORGE_ALGORITHM_REGISTRY, applyGlyphForgeAlgorithm } from '../src/algorithms/glyphforge/index.ts';
import { useAppStore } from '../src/state/useAppStore.ts';
import { buildProjectFileData } from '../src/utils/projectPersistence.ts';

console.log('==================================================================');
console.log('       CUSTOM DITHER / COLOURFORGE / ASCII VERIFICATION           ');
console.log('==================================================================');

const W = 40;
const H = 32;
const palette = [
  [18, 14, 12, 255],
  [96, 72, 54, 255],
  [184, 152, 118, 255],
  [244, 234, 210, 255],
];

function makeTestBuffer(w = W, h = H) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      buf[i] = Math.round((x / Math.max(1, w - 1)) * 255);
      buf[i + 1] = Math.round((y / Math.max(1, h - 1)) * 255);
      buf[i + 2] = Math.round(((x + y) / Math.max(1, w + h - 2)) * 255);
      buf[i + 3] = (x + y) % 5 === 0 ? 180 : 255;
    }
  }
  return buf;
}

function assertAlphaPreserved(orig, out, label) {
  for (let i = 3; i < orig.length; i += 4) {
    assert.strictEqual(out[i], orig[i], `${label}: alpha changed at byte ${i}`);
  }
}

// 1. Custom Algorithms (Shape Shifter + 5 Medieval Woodcut)
assert.strictEqual(CUSTOM_ALGORITHM_REGISTRY.length, 6, 'Expected 6 custom algorithms');
for (const desc of CUSTOM_ALGORITHM_REGISTRY) {
  assert.ok(isCustomAlgorithm(desc.id), `${desc.id} should pass isCustomAlgorithm`);
  assert.ok(isCustomAlgorithm(desc.id.replace(/-/g, '_')), `${desc.id} underscore alias should pass`);

  const src1 = makeTestBuffer();
  const src2 = makeTestBuffer();
  const params = desc.id === 'shape-shifter'
    ? { shapeShifterConfig: DEFAULT_SHAPE_SHIFTER_CONFIG, threshold: 0.5 }
    : { threshold: 0.5, scale: 1.0 };

  const out1 = applyCustomAlgorithm(W, H, src1, palette, desc.id, params);
  const out2 = applyCustomAlgorithm(W, H, src2, palette, desc.id, params);
  assert.strictEqual(out1.length, W * H * 4, `${desc.id}: length mismatch`);
  assert.deepStrictEqual(out1, out2, `${desc.id}: output must be deterministic`);
  assertAlphaPreserved(makeTestBuffer(), out1, desc.id);
}
console.log('  PASS: All 6 custom algorithms execute deterministically and preserve alpha');

// 2. Shape Shifter presets, band ranges & primitive evaluation
assert.ok(!BUILTIN_SHAPE_SETS.some((s) => /halloween|studioaaa|dither\s*boy/i.test(s.id + s.name)), 'No banned preset names');
const gothic = BUILTIN_SHAPE_SETS.find((s) => s.id === 'gothic_crypt');
assert.ok(gothic, 'Expected gothic_crypt builtin shape set');
const ranges = computeBandRanges(gothic.bands);
assert.strictEqual(ranges[0].start, 0);
assert.strictEqual(ranges[ranges.length - 1].end, 255);
assert.strictEqual(evalShapePrimitive('square', 0, 0), true);
assert.strictEqual(evalShapePrimitive('empty', 0, 0), false);
assert.strictEqual(evalShapePrimitive('circle', 0.1, -0.1), true);

const ssGothic = applyCustomAlgorithm(W, H, makeTestBuffer(), palette, 'shape-shifter', {
  shapeShifterConfig: {
    ...DEFAULT_SHAPE_SHIFTER_CONFIG,
    shapeSetId: gothic.id,
    bands: gothic.bands,
    ...(gothic.defaults || {}),
    layout: 'offset',
    rotation: 22,
    invertTones: true,
  },
  threshold: 0.5,
});
assertAlphaPreserved(makeTestBuffer(), ssGothic, 'shape-shifter(gothic_crypt)');
console.log('  PASS: Shape Shifter presets, band ranges, and gothic_crypt preset verified');

// 3. Mixed Media Effects (Lick & Stress Relief)
for (const eff of [lickEffect, stressReliefEffect]) {
  assert.ok(getEffectDescriptor(eff.id), `${eff.id} must be registered in effect registry`);
  const b1 = makeTestBuffer();
  const b2 = makeTestBuffer();
  eff.apply(b1, W, H, eff.defaultParams);
  eff.apply(b2, W, H, eff.defaultParams);
  assert.deepStrictEqual(b1, b2, `${eff.id} must be deterministic`);
  assertAlphaPreserved(makeTestBuffer(), b1, eff.id);
}
console.log('  PASS: Lick & Stress Relief mixed media effects verified');

// 4. Medieval Palettes (no Halloween palettes)
assert.strictEqual(CUSTOM_BUILTIN_PALETTES.length, 6, 'Expected 6 medieval builtin palettes');
assert.ok(!ALL_APP_PALETTES.some((p) => /halloween|spooky/i.test(p.id + p.name)), 'Halloween palettes must be absent');
assert.ok(findAppPaletteById('ye_olde_vellum_ink'), 'findAppPaletteById should find ye_olde_vellum_ink');
console.log('  PASS: Built-in Medieval palettes present and Halloween palettes removed');

// 5. ColourForge OKLCH math, harmonies, sorting, locking & 4K canvas generator
for (const [r, g, b] of [[24, 32, 48], [218, 92, 44], [64, 196, 130], [240, 240, 232]]) {
  const { L, C, H: hue } = rgbToOklch(r, g, b);
  const [rr, gg, bb] = oklchToRgb(L, C, hue);
  assert.ok(Math.abs(rr - r) <= 2 && Math.abs(gg - g) <= 2 && Math.abs(bb - b) <= 2, `OKLCH roundtrip drift on (${r},${g},${b}) -> (${rr},${gg},${bb})`);
}

const seedSwatches = paletteToSwatches(palette);
seedSwatches[0].locked = true;
const harmonies = generateHarmonySwatches([210, 90, 50], 'tetradic', 6);
assert.strictEqual(harmonies.length, 6);
const equalized = equalizePaletteLightness(seedSwatches);
assert.strictEqual(equalized[0].hex, seedSwatches[0].hex, 'Locked swatch must stay unchanged during equalization');
const ramp = generateOklchRamp(seedSwatches);
assert.strictEqual(ramp.length, seedSwatches.length);
const shuffled = shuffleUnlockedSwatchesForge(seedSwatches, 123);
assert.strictEqual(shuffled[0].hex, seedSwatches[0].hex, 'Locked index 0 must stay locked after shuffle');
const sorted = sortSwatchesForge(seedSwatches, 'luminance_asc');
assert.strictEqual(sorted.length, seedSwatches.length);
const sampled = sampleSwatchesFromBuffer(makeTestBuffer(), W, H, 5);
assert.strictEqual(sampled.length, 5);
const grad = renderGradientBuffer(seedSwatches, 64, 48, {
  mode: 'linear',
  blendMode: 'oklch',
  angleDeg: 45,
  seed: 42,
});
assert.strictEqual(grad.length, 64 * 48 * 4);
assert.strictEqual(swatchesToPalette(seedSwatches).length, seedSwatches.length);
console.log('  PASS: ColourForge OKLCH roundtrip, harmonies, lock-safe ops, sampling & gradient verified');

// 6. Preview scaling helpers
const origParams = { shapeShifterConfig: { ...DEFAULT_SHAPE_SHIFTER_CONFIG, cellSize: 16 }, cellSize: 12 };
const scaledMid = scaleAlgoParamsForPreview('shape-shifter', origParams, 0.5);
assert.strictEqual(scaledMid.shapeShifterConfig.cellSize, 8);
assert.strictEqual(origParams.shapeShifterConfig.cellSize, 16, 'scaleAlgoParamsForPreview must not mutate input');
const effInput = [{ id: 'halation', type: 'halation', enabled: true, opacity: 1, blendMode: 'normal', params: { radius: 20, intensity: 0.6 } }];
const scaledEffs = scaleEffectsForPreview(effInput, 0.5);
assert.strictEqual(scaledEffs[0].params.radius, 10, 'Pixel effect unit scaled to 0.5x');
assert.strictEqual(effInput[0].params.radius, 20, 'scaleEffectsForPreview must not mutate input');
console.log('  PASS: Preview scaling scales px params cleanly without mutation');

// 7. Theme codes & skin list (no Halloween)
assert.strictEqual(ALL_SKIN_IDS.includes('halloween'), false, 'Halloween skin must be removed');
assert.deepStrictEqual(ALL_SKIN_IDS, ['default', 'terminal']);
assert.strictEqual(ALL_THEME_IDS.includes('halloween'), false, 'Halloween theme must be removed');
assert.strictEqual(ALL_THEME_IDS.length, 14);
const amberRare = RARE_THEME_COMBINATIONS.find((r) => r.id === 'amber_anvil_forge');
assert.ok(amberRare, 'Expected amber_anvil_forge rare combination');
const code = encodeThemeCode(amberRare.bundle);
const decoded = decodeThemeCode(code);
assert.deepStrictEqual(decoded, amberRare.bundle, 'Theme code roundtrip failed');
assert.strictEqual(detectRareThemeCombo(decoded)?.id, 'amber_anvil_forge');
console.log('  PASS: Theme codes, skin validation, and rare combos verified (no Halloween)');

// 8. ASCII v6.7 modes (Brightness Matched + Neo Glow)
assert.ok(ASCII_ALGORITHM_REGISTRY.some((a) => a.id === 'ascii-brightness-matched'), 'ascii-brightness-matched must exist');
const neoGlowMeta = ASCII_EFFECT_DESCRIPTORS.find((e) => e.id === 'ascii_neo_glow');
assert.ok(neoGlowMeta, 'ascii_neo_glow effect descriptor must exist');
const asciiBuf = makeTestBuffer(32, 32);
const asciiOut = renderAsciiFrame(
  asciiBuf,
  {
    ...DEFAULT_ASCII_SETTINGS,
    enabled: true,
    algorithmId: 'ascii-brightness-matched',
    asciiEffects: [
      { id: 'ascii_neo_glow', enabled: true, stage: 'pixel', params: { ...neoGlowMeta.defaultParams, intensity: 0.7 } },
    ],
  },
  { width: 32, height: 32, palette }
);
assert.strictEqual(asciiOut.rgba.length, 32 * 32 * 4);
console.log('  PASS: ASCII Brightness Matched & Neo Glow pipeline verified');

// 9. Project persistence keeps disabled-but-modified effects
const baseState = useAppStore.getState();
const mockState = {
  ...baseState,
  sourceImageData: null,
  imageWidth: 0,
  imageHeight: 0,
  effects: [
    { id: 'bloom', type: 'bloom', enabled: false, opacity: 0.42, blendMode: 'normal', params: { radius: 18 } },
    { id: 'vignette', type: 'vignette', enabled: false, opacity: 1.0, blendMode: 'normal', params: getEffectDescriptor('vignette')?.defaultParams || {} },
  ],
};
const proj = buildProjectFileData(mockState, 'Persistence Check');
assert.ok(proj.snapshot.effects.some((e) => e.id === 'bloom' && e.enabled === false), 'Disabled modified effect must be retained in project file');
assert.ok(!proj.snapshot.effects.some((e) => e.id === 'vignette'), 'Unmodified disabled default effect should be pruned');
console.log('  PASS: Project persistence preserves customized disabled effects');

// 10. Zero transparent-pixel (alpha === 0) clipping leaks across ALL algorithms
function makeIslandBuffer(w = 64, h = 64) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inIsland = x >= 12 && x < w - 12 && y >= 10 && y < h - 10;
      if (!inIsland) {
        buf[i] = 0;
        buf[i + 1] = 0;
        buf[i + 2] = 0;
        buf[i + 3] = 0;
      } else {
        const dx = (x - w * 0.5) / (w * 0.3);
        const dy = (y - h * 0.5) / (h * 0.3);
        const inDisc = dx * dx + dy * dy < 0.45;
        const checker = (((x >> 2) + (y >> 2)) & 1) === 0;
        const v = inDisc ? 235 : checker ? 165 : 42;
        buf[i] = Math.min(255, Math.round(v * 0.9 + ((x * 3) % 45)));
        buf[i + 1] = v;
        buf[i + 2] = Math.min(255, Math.round(v * 0.75 + ((y * 4) % 55)));
        buf[i + 3] = 255;
      }
    }
  }
  return buf;
}

function assertNoTransparentLeak(orig, out, label) {
  let leaks = 0;
  for (let i = 3; i < orig.length; i += 4) {
    if (orig[i] === 0 && out[i] !== 0) leaks++;
  }
  assert.strictEqual(leaks, 0, `${label}: leaked ${leaks} opaque pixel(s) outside transparent border`);
}

const islandW = 64;
const islandH = 64;
const islandSrc = makeIslandBuffer(islandW, islandH);

for (const coreId of Object.keys(ALGORITHM_DISPATCH)) {
  const res = dispatchDither(coreId, islandW, islandH, new Uint8ClampedArray(islandSrc), {
    palette,
    scale: 1,
    threshold: 0.5,
  });
  assertNoTransparentLeak(islandSrc, new Uint8ClampedArray(res.buffer), `core:${coreId}`);
}
for (const leg of LEGACY_ALGORITHM_REGISTRY) {
  const out = applyLegacyAlgorithm(islandW, islandH, new Uint8ClampedArray(islandSrc), palette, leg.id, {
    threshold: 0.5,
    scale: 1,
  });
  assertNoTransparentLeak(islandSrc, out, `legacy:${leg.id}`);
}
for (const gf of GLYPHFORGE_ALGORITHM_REGISTRY) {
  const out = applyGlyphForgeAlgorithm(islandW, islandH, new Uint8ClampedArray(islandSrc), palette, gf.id, {
    threshold: 0.5,
    scale: 1,
  });
  assertNoTransparentLeak(islandSrc, out, `glyphforge:${gf.id}`);
}
for (const cust of CUSTOM_ALGORITHM_REGISTRY) {
  const params = cust.id === 'shape-shifter'
    ? { shapeShifterConfig: DEFAULT_SHAPE_SHIFTER_CONFIG, threshold: 0.5 }
    : { threshold: 0.5, scale: 1 };
  const out = applyCustomAlgorithm(islandW, islandH, new Uint8ClampedArray(islandSrc), palette, cust.id, params);
  assertNoTransparentLeak(islandSrc, out, `custom:${cust.id}`);
}
for (const asc of ASCII_ALGORITHM_REGISTRY) {
  const res = renderAsciiFrame(
    islandSrc,
    {
      ...DEFAULT_ASCII_SETTINGS,
      enabled: true,
      algorithmId: asc.id,
      preserveAlpha: true,
    },
    { width: islandW, height: islandH, palette }
  );
  assertNoTransparentLeak(islandSrc, res.rgba, `ascii:${asc.id}`);
  assert.doesNotThrow(() => structuredClone(res.grid), `ascii:${asc.id}: grid must be structured-cloneable for Worker postMessage`);
}
console.log(
  `  PASS: Zero alpha=0 border leaks across all algorithms (core=${Object.keys(ALGORITHM_DISPATCH).length}, legacy=${LEGACY_ALGORITHM_REGISTRY.length}, glyphforge=${GLYPHFORGE_ALGORITHM_REGISTRY.length}, custom=${CUSTOM_ALGORITHM_REGISTRY.length}, ascii=${ASCII_ALGORITHM_REGISTRY.length})`
);

// 11. Deep functional checks for Keycap ASCII & Specimen Inspector
function countUniqueColors(buf) {
  const seen = new Set();
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] === 0) continue;
    seen.add((buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2]);
  }
  return seen.size;
}

const kc1 = renderAsciiFrame(
  islandSrc,
  { ...DEFAULT_ASCII_SETTINGS, enabled: true, algorithmId: 'ascii-keycap', preserveAlpha: true },
  { width: islandW, height: islandH, palette }
);
const kc2 = renderAsciiFrame(
  islandSrc,
  { ...DEFAULT_ASCII_SETTINGS, enabled: true, algorithmId: 'ascii-keycap', preserveAlpha: true },
  { width: islandW, height: islandH, palette }
);
assert.deepStrictEqual(kc1.rgba, kc2.rgba, 'ascii-keycap must be deterministic');
assert.ok(countUniqueColors(kc1.rgba) >= 12, 'ascii-keycap should render multi-level keycaps, bevels, and legends');
const kcLarge = renderAsciiFrame(
  islandSrc,
  { ...DEFAULT_ASCII_SETTINGS, enabled: true, algorithmId: 'ascii-keycap', preserveAlpha: true, algoParams: { keySize: 65, accent: 0.45 } },
  { width: islandW, height: islandH, palette }
);
assert.notDeepStrictEqual(kc1.rgba, kcLarge.rgba, 'ascii-keycap params keySize/accent must alter rendered output');

const sp1 = renderAsciiFrame(
  islandSrc,
  { ...DEFAULT_ASCII_SETTINGS, enabled: true, algorithmId: 'ascii-specimen', preserveAlpha: true, algoParams: { boxColor: '#ff3355', boxDensity: 0.85, seed: 1 } },
  { width: islandW, height: islandH, palette }
);
const sp2 = renderAsciiFrame(
  islandSrc,
  { ...DEFAULT_ASCII_SETTINGS, enabled: true, algorithmId: 'ascii-specimen', preserveAlpha: true, algoParams: { boxColor: '#ff3355', boxDensity: 0.85, seed: 1 } },
  { width: islandW, height: islandH, palette }
);
assert.deepStrictEqual(sp1.rgba, sp2.rgba, 'ascii-specimen must be deterministic');
let boxColorPixels = 0;
for (let i = 0; i < sp1.rgba.length; i += 4) {
  if (sp1.rgba[i + 3] > 0 && sp1.rgba[i] > 200 && sp1.rgba[i + 1] < 90 && sp1.rgba[i + 2] < 120) {
    boxColorPixels++;
  }
}
assert.ok(boxColorPixels >= 24, `ascii-specimen should draw visible callout frames/labels (saw ${boxColorPixels} accent pixels)`);
const spSeed = renderAsciiFrame(
  islandSrc,
  { ...DEFAULT_ASCII_SETTINGS, enabled: true, algorithmId: 'ascii-specimen', preserveAlpha: true, algoParams: { boxColor: '#ff3355', boxDensity: 0.85, seed: 17 } },
  { width: islandW, height: islandH, palette }
);
assert.notDeepStrictEqual(sp1.rgba, spSeed.rgba, 'ascii-specimen seed should shift callout selection');
console.log('  PASS: Keycap ASCII & Specimen Inspector functional, determinism, and parameter checks passed');

// 12. ShapeShifter star & heart upright geometry orientation checks (in [-0.5, 0.5] normalized cell coords)
assert.strictEqual(evalShapePrimitive('star', 0, -0.44), true, 'star top point must be filled');
assert.strictEqual(evalShapePrimitive('star', 0, 0.44), false, 'star bottom cleft must be empty (upright 5-point)');
assert.strictEqual(evalShapePrimitive('heart', 0, 0.36), true, 'heart bottom point must be filled');
assert.strictEqual(evalShapePrimitive('heart', 0, -0.34), false, 'heart top cleft must be curved inward');
assert.strictEqual(evalShapePrimitive('heart', -0.22, -0.18), true, 'heart left lobe must be filled');
assert.strictEqual(evalShapePrimitive('heart', 0.22, -0.18), true, 'heart right lobe must be filled');
console.log('  PASS: ShapeShifter star & heart vector SDF orientation checks verified');

console.log('\nALL CUSTOM FEATURE TESTS PASSED!');
