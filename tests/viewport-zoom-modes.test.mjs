import assert from 'node:assert/strict';
import {
  VIEWPORT_ZOOM_MODES,
  FIXED_ZOOM_STOPS,
  normalizeViewportZoomMode,
  normalizeViewportZoomAnchor,
  normalizeViewportPixelHandling,
  computeWheelZoom,
  computeStepZoom,
  resolveViewportCanvasStyle,
  resampleBilinear,
  resampleBicubic,
  resampleViewportImageData,
} from '../src/utils/viewportZoom.ts';

console.log('==================================================================');
console.log('       VIEWPORT ZOOM MODES INDEPENDENT VERIFICATION               ');
console.log('==================================================================');

// 1. All 5 modes registered & normalized safely (default: smooth)
assert.equal(VIEWPORT_ZOOM_MODES.length, 5);
assert.equal(normalizeViewportZoomMode('unknown'), 'smooth');
assert.equal(normalizeViewportZoomAnchor('unknown'), 'auto');
assert.equal(normalizeViewportPixelHandling('unknown'), 'area');
for (const m of VIEWPORT_ZOOM_MODES) {
  assert.equal(normalizeViewportZoomMode(m.id), m.id);
}

// 2. Dynamic: pointer-anchored, proportional to deltaY
{
  const small = computeWheelZoom(100, -40, 'dynamic');
  const large = computeWheelZoom(100, -200, 'dynamic');
  assert.equal(small.anchor, 'cursor');
  assert.equal(small.eased, false);
  assert.ok(small.newZoom > 100);
  assert.ok(large.newZoom > small.newZoom);
  assert.ok(computeStepZoom(100, 1, 'dynamic') > 100);
  assert.ok(computeStepZoom(100, -1, 'dynamic') < 100);
}

// 3. Fixed: snaps strictly to FIXED_ZOOM_STOPS
{
  let z = 100;
  const up = computeWheelZoom(z, -100, 'fixed');
  assert.equal(up.newZoom, 125);
  assert.equal(up.anchor, 'cursor');
  assert.equal(up.eased, false);

  const down = computeWheelZoom(100, 100, 'fixed');
  assert.equal(down.newZoom, 75);

  // Step through entire stop list up and back down
  z = FIXED_ZOOM_STOPS[0];
  for (let i = 1; i < FIXED_ZOOM_STOPS.length; i++) {
    z = computeStepZoom(z, 1, 'fixed');
    assert.equal(z, FIXED_ZOOM_STOPS[i]);
  }
  assert.equal(computeStepZoom(3200, 1, 'fixed'), 3200);
  assert.equal(computeStepZoom(10, -1, 'fixed'), 10);
}

// 4. Hybrid: smooth below 100%, 25%/50%/100% steps above 100%, 100% magnetic detent
{
  const detent = computeWheelZoom(94, -100, 'hybrid');
  assert.equal(detent.newZoom, 100);
  assert.equal(detent.anchor, 'cursor');

  const above100 = computeWheelZoom(100, -100, 'hybrid');
  assert.equal(above100.newZoom, 125);

  const above200 = computeWheelZoom(200, -100, 'hybrid');
  assert.equal(above200.newZoom, 250);

  const above400 = computeWheelZoom(400, -100, 'hybrid');
  assert.equal(above400.newZoom, 500);
}

// 5. Simple: linear ±10% steps, center-anchored
{
  const up = computeWheelZoom(100, -120, 'simple');
  assert.equal(up.newZoom, 110);
  assert.equal(up.anchor, 'center');
  assert.equal(up.eased, false);

  const down = computeWheelZoom(100, 120, 'simple');
  assert.equal(down.newZoom, 90);
  assert.equal(down.anchor, 'center');

  assert.equal(computeStepZoom(100, 1, 'simple'), 110);
  assert.equal(computeStepZoom(100, -1, 'simple'), 90);
  assert.equal(computeStepZoom(10, -1, 'simple'), 10);
  assert.equal(computeStepZoom(3200, 1, 'simple'), 3200);
}

// 6. Smooth: pointer-anchored + eased flag
{
  const up = computeWheelZoom(100, -100, 'smooth');
  assert.ok(up.newZoom > 100);
  assert.equal(up.anchor, 'cursor');
  assert.equal(up.eased, true);

  const down = computeWheelZoom(100, 100, 'smooth');
  assert.ok(down.newZoom < 100);
  assert.equal(down.eased, true);
}

// 7. Speed scaling & anchor override
{
  const slow = computeWheelZoom(100, -120, 'simple', { speed: 0.5, anchorOverride: 'cursor' });
  assert.equal(slow.newZoom, 105);
  assert.equal(slow.anchor, 'cursor');

  const fast = computeWheelZoom(100, -120, 'simple', { speed: 2.0, anchorOverride: 'center' });
  assert.equal(fast.newZoom, 120);
  assert.equal(fast.anchor, 'center');
}

// 8. Pixel handling & resampling algorithms
{
  assert.equal(resolveViewportCanvasStyle('nearest', true, 50, false).imageRendering, 'pixelated');
  assert.equal(resolveViewportCanvasStyle('bilinear', false, 400, false).imageRendering, 'auto');
  assert.equal(resolveViewportCanvasStyle('bicubic', false, 400, false).imageRendering, 'auto');
  assert.equal(resolveViewportCanvasStyle('area', true, 50, false).imageRendering, 'auto');
  assert.equal(resolveViewportCanvasStyle('area', true, 200, false).imageRendering, 'pixelated');
  assert.equal(resolveViewportCanvasStyle('auto', true, 50, false).imageRendering, 'auto');
  assert.equal(resolveViewportCanvasStyle('auto', true, 200, false).imageRendering, 'pixelated');

  // Test actual Bilinear & Bicubic & Area resampling buffers
  const src = new Uint8ClampedArray([
    0, 0, 0, 255,       255, 255, 255, 255,
    255, 255, 255, 255, 0, 0, 0, 255,
  ]);
  const bil = resampleBilinear(src, 2, 2, 4, 4);
  assert.equal(bil.length, 4 * 4 * 4);
  const bic = resampleBicubic(src, 2, 2, 4, 4);
  assert.equal(bic.length, 4 * 4 * 4);
  const near = resampleViewportImageData(src, 2, 2, 200, 1, 'nearest', true);
  assert.equal(near.width, 2);
  assert.equal(near.height, 2);
  const bilZoom = resampleViewportImageData(src, 2, 2, 200, 1, 'bilinear', true);
  assert.equal(bilZoom.width, 4);
  assert.equal(bilZoom.height, 4);
}

console.log('  PASS: All 5 viewport zoom modes, config options & pixel handling verified');
