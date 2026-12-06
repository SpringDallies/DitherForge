import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  FastPaletteLUT,
  redmeanDistSq,
  fastEuclideanDistSq,
} from '../src/dither-engine/engine/palette.js';
import {
  clampTileBounds,
  ditherBlockTone,
} from '../src/dither-engine/engine/patterned.js';
import { GifEncoder } from '../src/utils/gifEncoder.ts';
import { muxMp4Packets, muxWebmPackets } from '../src/utils/webCodecsVideo.ts';
import {
  adjustPaletteVibranceContrast,
  autoBuildPaletteForge,
  paletteToSwatches,
  rgbToOklch,
} from '../src/utils/colourForge.ts';
import {
  snapToDevicePixel,
  snapPanForStageOrigin,
  computeZoomStepFactor,
  computeCursorZoomPan,
} from '../src/components/viewport/useViewportTransform.ts';

console.log('==================================================================');
console.log('      DITHERFORGE 5-PART OVERHAUL TARGETED VERIFICATION           ');
console.log('==================================================================');

// ------------------------------------------------------------------
// 1. FastPaletteLUT (3D 5-bit RGB indexTable + accurate/fast modes)
//    & Patterned Algorithm Bounds Safety
// ------------------------------------------------------------------
{
  const testPalette = [
    [0, 0, 0],
    [255, 255, 255],
    [220, 40, 40],
    [40, 80, 220],
  ];

  const lutAccurate = new FastPaletteLUT(testPalette, { colorMatching: 'accurate' });
  const lutFast = new FastPaletteLUT(testPalette, { colorMatching: 'fast' });

  assert.equal(lutAccurate.fastMode, false, 'accurate LUT should have fastMode=false');
  assert.equal(lutFast.fastMode, true, 'fast LUT should have fastMode=true');
  assert.equal(lutAccurate.indexTable.length, 32 * 32 * 32, 'LUT indexTable must be 32768');
  assert.equal(lutFast.indexTable.length, 32 * 32 * 32, 'fast LUT indexTable must be 32768');

  assert.equal(lutAccurate.inlineIndex(5, 5, 5), 0);
  assert.equal(lutAccurate.inlineIndex(250, 250, 250), 1);
  assert.equal(lutAccurate.inlineIndex(225, 35, 35), 2);
  assert.equal(lutFast.inlineIndex(35, 75, 225), 3);

  const dAcc = redmeanDistSq(120, 140, 100, 100, 120, 130);
  const dFast = fastEuclideanDistSq(120, 140, 100, 100, 120, 130);
  assert.notEqual(dAcc, dFast, 'redmean perceptual metric must differ from flat Euclidean metric');

  const bounds = clampTileBounds(-2, -1, 6, 6, 4, 4);
  assert.deepEqual(bounds, { minPx: 2, minPy: 1, maxPx: 6, maxPy: 5 });

  // Non-multiple dimensions (13x11) with edge pixels & alpha variation
  const w = 13;
  const h = 11;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      src[idx] = (x * 20) & 255;
      src[idx + 1] = (y * 23) & 255;
      src[idx + 2] = ((x + y) * 11) & 255;
      src[idx + 3] = x === w - 1 || y === h - 1 ? 128 : 255;
    }
  }
  const blockOut = ditherBlockTone(w, h, src, testPalette, { dotSize: 5, scale: 1 });
  assert.equal(blockOut.length, w * h * 4, 'patterned output must never write past buffer bounds');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const expectedAlpha = x === w - 1 || y === h - 1 ? 128 : 255;
      assert.equal(blockOut[idx + 3], expectedAlpha, `alpha preserved at (${x},${y})`);
    }
  }
  console.log('  PASS: FastPaletteLUT accurate/fast modes + clampTileBounds + edge alpha safety');
}

// ------------------------------------------------------------------
// 2. GifEncoder Global Color Table, Delta Cropping & Lookahead Dispose
// ------------------------------------------------------------------
{
  const w = 64;
  const h = 64;
  const palette = [
    [16, 18, 28],
    [245, 246, 250],
    [232, 68, 82],
    [64, 184, 212],
  ];

  const makeSolidFrame = (bg, patchRect, patchColor) => {
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const inPatch =
          patchRect &&
          x >= patchRect.x &&
          x < patchRect.x + patchRect.w &&
          y >= patchRect.y &&
          y < patchRect.y + patchRect.h;
        const col = inPatch ? patchColor : bg;
        buf[i] = col[0];
        buf[i + 1] = col[1];
        buf[i + 2] = col[2];
        buf[i + 3] = col[3] ?? 255;
      }
    }
    return buf;
  };

  // Global Color Table + tiny 4x4 delta vs full-frame encoding
  const encDelta = new GifEncoder(w, h, 0, palette);
  const frame1 = makeSolidFrame([16, 18, 28, 255], null, [0, 0, 0, 255]);
  const frame2 = makeSolidFrame([16, 18, 28, 255], { x: 20, y: 20, w: 6, h: 6 }, [232, 68, 82, 255]);
  encDelta.addFrame(frame1, { delay: 50, forceGlobalPalette: true });
  encDelta.addFrame(frame2, { delay: 50, forceGlobalPalette: true });
  encDelta.addFrame(frame2, { delay: 50, forceGlobalPalette: true }); // identical frame delta
  const gifBytes = encDelta.finish();

  assert.equal(String.fromCharCode(...gifBytes.slice(0, 6)), 'GIF89a', 'valid GIF89a header');
  // Logical Screen Descriptor packed byte at offset 10 must have GCT flag (0x80) set
  assert.notEqual(gifBytes[10] & 0x80, 0, 'Global Color Table flag (0x80) must be set');

  const encFull = new GifEncoder(w, h, 0);
  encFull.addFrame(frame1, { delay: 50, dispose: 2, useGlobalPalette: false });
  encFull.addFrame(frame2, { delay: 50, dispose: 2, useGlobalPalette: false });
  encFull.addFrame(frame2, { delay: 50, dispose: 2, useGlobalPalette: false });
  const fullGifBytes = encFull.finish();
  assert.ok(
    gifBytes.length < fullGifBytes.length,
    `GCT + delta crop GIF (${gifBytes.length}B) should be smaller than uncropped LCT GIF (${fullGifBytes.length}B)`
  );

  // Verify opaque -> transparent pixel transition automatically forces dispose=2 (prevents ghosting)
  const encAlpha = new GifEncoder(w, h, 0, palette);
  const fOpaquePatch = makeSolidFrame([16, 18, 28, 0], { x: 8, y: 8, w: 12, h: 12 }, [245, 246, 250, 255]);
  const fClearedPatch = makeSolidFrame([16, 18, 28, 0], null, [0, 0, 0, 0]);
  encAlpha.addFrame(fOpaquePatch, { delay: 60, forceGlobalPalette: true });
  encAlpha.addFrame(fClearedPatch, { delay: 60, forceGlobalPalette: true });
  const alphaGifBytes = encAlpha.finish();

  // First Graphic Control Extension appears right after 13-byte header + 8*3 GCT + 19-byte Netscape loop block
  const gceOffset = 13 + 8 * 3 + 19;
  assert.equal(alphaGifBytes[gceOffset], 0x21, 'first frame GCE introducer');
  assert.equal(alphaGifBytes[gceOffset + 1], 0xf9, 'first frame GCE label');
  assert.equal((alphaGifBytes[gceOffset + 3] >> 2) & 0x07, 2, 'lookahead must promote Frame 1 dispose to 2');

  // Verify generated GIFs decode cleanly via system ffprobe / ffmpeg if present
  const ffprobePath = '/usr/bin/ffprobe';
  const ffmpegPath = '/usr/bin/ffmpeg';
  if (fs.existsSync(ffprobePath) && fs.existsSync(ffmpegPath)) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-overhaul-'));
    try {
      const deltaPath = path.join(tmpDir, 'delta.gif');
      const alphaPath = path.join(tmpDir, 'alpha.gif');
      fs.writeFileSync(deltaPath, gifBytes);
      fs.writeFileSync(alphaPath, alphaGifBytes);

      const probeJson = execFileSync(ffprobePath, [
        '-v', 'error',
        '-count_frames',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=nb_read_frames,width,height,codec_name',
        '-of', 'json',
        deltaPath,
      ], { encoding: 'utf8' });
      const parsed = JSON.parse(probeJson);
      assert.equal(parsed.streams[0].codec_name, 'gif');
      assert.equal(parsed.streams[0].width, w);
      assert.equal(parsed.streams[0].height, h);
      assert.equal(Number(parsed.streams[0].nb_read_frames), 3, 'delta GIF must decode all 3 frames');

      // Decode frame 2 of alpha.gif to RGBA and assert pixel (10,10) is cleared to transparent (alpha === 0)
      const outRaw = execFileSync(ffmpegPath, [
        '-v', 'error',
        '-i', alphaPath,
        '-vf', 'select=eq(n\\,1)',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-',
      ]);
      const pxOffset = (10 * w + 10) * 4;
      assert.equal(
        outRaw[pxOffset + 3],
        0,
        'lookahead auto dispose=2 must clear previously opaque pixel to alpha=0 on frame 2'
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
  console.log('  PASS: GifEncoder GCT + delta crop + lookahead dispose=2 + ffprobe/ffmpeg verification');
}

// ------------------------------------------------------------------
// 3. WebCodecs Muxers (MP4/MOV & WebM) & ColourForge Tune Helpers
// ------------------------------------------------------------------
{
  const fakeAvcC = new Uint8Array([
    0x01, 0x42, 0xe0, 0x1e, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x42, 0x00, 0x1e, 0x01, 0x00, 0x04, 0x68, 0xce, 0x3c, 0x80,
  ]);
  const packets = [
    { data: new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]), timestampUs: 0, durationUs: 33333, isKey: true },
    { data: new Uint8Array([0, 0, 0, 4, 0x41, 4, 5, 6]), timestampUs: 33333, durationUs: 33333, isKey: false },
  ];

  const mp4 = muxMp4Packets(packets, fakeAvcC, 640, 480, 30, 'mp4');
  assert.equal(String.fromCharCode(...mp4.slice(4, 8)), 'ftyp', 'MP4 starts with ftyp box');
  assert.equal(String.fromCharCode(...mp4.slice(8, 12)), 'isom', 'MP4 brand is isom');
  const mp4Str = Buffer.from(mp4).toString('latin1');
  assert.ok(mp4Str.includes('mdat') && mp4Str.includes('moov') && mp4Str.includes('avcC'), 'MP4 has moov/mdat/avcC');

  const mov = muxMp4Packets(packets, fakeAvcC, 640, 480, 30, 'mov');
  assert.equal(String.fromCharCode(...mov.slice(8, 12)), 'qt  ', 'MOV brand is qt  ');

  const webm = muxWebmPackets(packets, 640, 480, 30, 'V_VP9');
  assert.deepEqual(Array.from(webm.slice(0, 4)), [0x1a, 0x45, 0xdf, 0xa3], 'WebM starts with EBML header');
  const webmStr = Buffer.from(webm).toString('latin1');
  assert.ok(webmStr.includes('webm') && webmStr.includes('V_VP9'), 'WebM includes webm DocType & V_VP9 CodecID');

  const swatches = paletteToSwatches([
    [60, 70, 85],
    [130, 120, 115],
    [210, 215, 225],
  ]);
  swatches[0].locked = true;
  const tuned = adjustPaletteVibranceContrast(swatches, 60, 40);
  assert.equal(tuned[0].r, swatches[0].r, 'locked swatch R unchanged');
  assert.equal(tuned[0].g, swatches[0].g, 'locked swatch G unchanged');
  assert.equal(tuned[0].b, swatches[0].b, 'locked swatch B unchanged');
  const origChroma = rgbToOklch(swatches[1].r, swatches[1].g, swatches[1].b).C;
  const tunedChroma = rgbToOklch(tuned[1].r, tuned[1].g, tuned[1].b).C;
  assert.ok(tunedChroma > origChroma, 'positive vibrance increases OKLCH chroma on unlocked swatch');

  for (const preset of ['warm', 'cool', 'high_contrast', 'retro']) {
    const built = autoBuildPaletteForge(preset, 7, swatches);
    assert.equal(built.length, 7, `${preset} generates exact requested swatch count`);
    assert.equal(built[0].locked, true, `${preset} preserves locked swatch slot 0`);
    assert.equal(built[0].r, swatches[0].r);
  }
  console.log('  PASS: muxMp4Packets (MP4/MOV) + muxWebmPackets + ColourForge vibrance/contrast/autoBuild');
}

// ------------------------------------------------------------------
// 4. Viewport Device-Pixel Alignment & Zoom Anchor Precision
// ------------------------------------------------------------------
{
  const dprs = [1, 1.25, 1.5, 2];
  const unpannedEdges = [0, 100.5, 243.37, 319.8, 512.25];
  const rawPans = [0, 13.4, -27.7, 142.38, -87.61];

  for (const dpr of dprs) {
    const snapped = snapToDevicePixel(142.38, dpr);
    const physSnapped = snapped * dpr;
    assert.ok(
      Math.abs(physSnapped - Math.round(physSnapped)) < 1e-9,
      `snapToDevicePixel(${142.38}, ${dpr}) must land on exact device pixel`
    );

    for (const edge of unpannedEdges) {
      for (const pan of rawPans) {
        const adjPan = snapPanForStageOrigin(pan, edge, dpr);
        const stagePhysicalPos = (edge + adjPan) * dpr;
        assert.ok(
          Math.abs(stagePhysicalPos - Math.round(stagePhysicalPos)) < 1e-6,
          `stage origin (${edge} + ${adjPan}) * ${dpr} = ${stagePhysicalPos} must be an integer physical pixel`
        );
      }
    }

    const zoomPan = computeCursorZoomPan(120, 14.5, 100, 115, dpr);
    assert.ok(
      Math.abs(zoomPan * dpr - Math.round(zoomPan * dpr)) < 1e-9,
      `computeCursorZoomPan must stay snapped to physical pixel grid at dpr=${dpr}`
    );
  }

  assert.equal(computeZoomStepFactor(-100), 1.15);
  assert.equal(computeZoomStepFactor(100), 0.85);
  console.log('  PASS: snapToDevicePixel + snapPanForStageOrigin + computeCursorZoomPan across fractional DPRs');
}

console.log('==================================================================');
console.log('✅ ALL 5-PART OVERHAUL TARGETED VERIFICATION TESTS PASSED          ');
console.log('==================================================================');
