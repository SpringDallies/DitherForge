/**
 * Dependency-free GIF89a Encoder with LZW compression and median-cut color quantization.
 * Supports multi-frame looping animated GIFs directly from canvas frames.
 * Optimized with reusable typed-array scratch buffers for low-end CPU/RAM hardware.
 */

export interface GifFrameOptions {
  /** Frame duration in milliseconds (e.g. 100 for 10 FPS, 33 for 30 FPS). Default: 100 */
  delay?: number;
  /** Disposal method: 1 = do not dispose, 2 = restore to background. Default: auto (1 when safe, 2 if alpha clears) */
  dispose?: number;
  /** Transparent color index if any (null if none). Default: null */
  transparent?: number | null;
  /** Allow using the constructor Global Color Table fast-path (default true when provided). */
  useGlobalPalette?: boolean;
  /** Force mapping all pixels onto the Global Color Table via 3D LUT without falling back to LCT Median Cut. */
  forceGlobalPalette?: boolean;
}

interface PendingGifFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  delayHundredths: number;
  explicitDispose?: number;
  transparentIndex: number | null;
  minCodeSize: number;
  lctPalette: [number, number, number][] | null;
  lctColorCount: number;
  lctFlagByte: number;
  indexed: Uint8Array;
}

interface QuantizedFrame {
  palette: [number, number, number][];
  indexed: Uint8Array;
  transparentIndex: number | null;
}

const HASH_BITS = 16;
const HASH_SIZE = 1 << HASH_BITS; // 65536
const HASH_MASK = HASH_SIZE - 1;

// LZW open-addressing hash table constants (prime-sized or power-of-two > 4096 * 2)
const LZW_HASH_SIZE = 16384;
const LZW_HASH_MASK = LZW_HASH_SIZE - 1;

export class GifEncoder {
  private width: number;
  private height: number;
  private loopCount: number;
  private chunks: Uint8Array[] = [];
  private currentChunk: Uint8Array = new Uint8Array(65536);
  private chunkPos: number = 0;
  private totalBytes: number = 0;

  // Global Color Table (fast-path when active dither palette has <= 256 colors)
  private globalPalette: [number, number, number][] | null = null;
  private gctPackedRgb: Uint32Array | null = null;
  private gctExactMap: Map<number, number> | null = null;
  private globalLut32: Uint8Array | null = null;
  private gctColorCount: number = 0;
  private gctSizeFlag: number = 0;
  private gctTransparentIndex: number | null = null;

  // Frame-to-frame dirty bounding box state + 1-frame lookahead for safe dispose=1
  private prevRgba: Uint8ClampedArray | null = null;
  private pendingFrame: PendingGifFrame | null = null;
  private cropRgbaScratch: Uint8ClampedArray = new Uint8ClampedArray(0);
  private cropIndexedScratch: Uint8Array = new Uint8Array(0);
  private frameCount: number = 0;

  // Reusable per-instance buffers to eliminate per-frame heap allocations
  private indexedBuffer: Uint8Array;
  private hashKeys: Int32Array;
  private hashCounts: Uint32Array;
  private hashIndices: Int32Array;
  private usedSlots: Uint32Array;

  // Reusable LZW dictionary & sub-block buffers
  private lzwKey: Int32Array = new Int32Array(LZW_HASH_SIZE);
  private lzwVal: Uint16Array = new Uint16Array(LZW_HASH_SIZE);
  private lzwStamp: Uint32Array = new Uint32Array(LZW_HASH_SIZE);
  private lzwGen: number = 1;
  private lzwSubBlock: Uint8Array = new Uint8Array(255);

  constructor(
    width: number,
    height: number,
    loopCount: number = 0,
    globalPalette?: number[][]
  ) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.loopCount = loopCount;

    const totalPixels = this.width * this.height;
    this.indexedBuffer = new Uint8Array(totalPixels);
    this.hashKeys = new Int32Array(HASH_SIZE);
    this.hashKeys.fill(-1);
    this.hashCounts = new Uint32Array(HASH_SIZE);
    this.hashIndices = new Int32Array(HASH_SIZE);
    this.usedSlots = new Uint32Array(HASH_SIZE);

    if (Array.isArray(globalPalette) && globalPalette.length > 0 && globalPalette.length <= 256) {
      this.initGlobalColorTable(globalPalette);
    }

    this.writeHeader();
  }

  private initGlobalColorTable(rawPalette: number[][]): void {
    const unique: [number, number, number][] = [];
    const seen = new Map<number, number>();

    for (let i = 0; i < rawPalette.length && unique.length < 256; i++) {
      const c = rawPalette[i];
      if (!c || c.length < 3) continue;
      const r = Math.max(0, Math.min(255, c[0] | 0));
      const g = Math.max(0, Math.min(255, c[1] | 0));
      const b = Math.max(0, Math.min(255, c[2] | 0));
      const rgb = (r << 16) | (g << 8) | b;
      if (!seen.has(rgb)) {
        seen.set(rgb, unique.length);
        unique.push([r, g, b]);
      }
    }

    if (unique.length === 0) return;

    this.globalPalette = unique;
    this.gctExactMap = seen;
    this.gctPackedRgb = new Uint32Array(unique.length);
    for (let i = 0; i < unique.length; i++) {
      const [r, g, b] = unique[i];
      this.gctPackedRgb[i] = (r << 16) | (g << 8) | b;
    }

    // Reserve one slot at the end of GCT for transparency whenever <= 255 colors are used
    if (unique.length <= 255) {
      this.gctTransparentIndex = unique.length;
    } else {
      this.gctTransparentIndex = null;
    }

    const totalEntriesNeeded = unique.length + (this.gctTransparentIndex !== null ? 1 : 0);
    let n = 0;
    while ((1 << (n + 1)) < totalEntriesNeeded && n < 7) {
      n++;
    }
    this.gctSizeFlag = n;
    this.gctColorCount = 1 << (n + 1);

    // Build 5-bit 3D RGB LUT (32x32x32 = 32,768 entries) once per GIF
    const lut = new Uint8Array(32 * 32 * 32);
    const palLen = unique.length;
    let cursor = 0;
    for (let r5 = 0; r5 < 32; r5++) {
      const r = (r5 << 3) | (r5 >> 2);
      for (let g5 = 0; g5 < 32; g5++) {
        const g = (g5 << 3) | (g5 >> 2);
        for (let b5 = 0; b5 < 32; b5++) {
          const b = (b5 << 3) | (b5 >> 2);
          let bestIdx = 0;
          let minD = Infinity;
          for (let p = 0; p < palLen; p++) {
            const dr = r - unique[p][0];
            const dg = g - unique[p][1];
            const db = b - unique[p][2];
            const d = dr * dr + dg * dg + db * db;
            if (d < minD) {
              minD = d;
              bestIdx = p;
              if (d === 0) break;
            }
          }
          lut[cursor++] = bestIdx;
        }
      }
    }
    this.globalLut32 = lut;
  }

  private writeByte(b: number): void {
    if (this.chunkPos === this.currentChunk.length) {
      this.chunks.push(this.currentChunk);
      this.currentChunk = new Uint8Array(65536);
      this.chunkPos = 0;
    }
    this.currentChunk[this.chunkPos++] = b & 0xFF;
    this.totalBytes++;
  }

  private writeBytes(arr: number[] | Uint8Array): void {
    const len = arr.length;
    let srcOffset = 0;
    while (srcOffset < len) {
      if (this.chunkPos === this.currentChunk.length) {
        this.chunks.push(this.currentChunk);
        this.currentChunk = new Uint8Array(65536);
        this.chunkPos = 0;
      }
      const space = this.currentChunk.length - this.chunkPos;
      const toCopy = Math.min(space, len - srcOffset);
      if (arr instanceof Uint8Array) {
        this.currentChunk.set(arr.subarray(srcOffset, srcOffset + toCopy), this.chunkPos);
      } else {
        for (let i = 0; i < toCopy; i++) {
          this.currentChunk[this.chunkPos + i] = arr[srcOffset + i] & 0xFF;
        }
      }
      this.chunkPos += toCopy;
      srcOffset += toCopy;
      this.totalBytes += toCopy;
    }
  }

  private writeUint16(val: number): void {
    this.writeByte(val & 0xFF);
    this.writeByte((val >> 8) & 0xFF);
  }

  private writeHeader(): void {
    // 1. Signature & Version: "GIF89a"
    this.writeBytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

    // 2. Logical Screen Descriptor
    this.writeUint16(this.width);
    this.writeUint16(this.height);
    if (this.globalPalette && this.globalPalette.length > 0) {
      // Packed byte: Global Color Table present (0x80) | 8-bit resolution (0x70) | Table size (N)
      this.writeByte(0x80 | 0x70 | (this.gctSizeFlag & 0x07));
      this.writeByte(0); // Background color index
      this.writeByte(0); // Pixel aspect ratio
      for (let i = 0; i < this.gctColorCount; i++) {
        if (i < this.globalPalette.length) {
          this.writeByte(this.globalPalette[i][0]);
          this.writeByte(this.globalPalette[i][1]);
          this.writeByte(this.globalPalette[i][2]);
        } else {
          this.writeByte(0);
          this.writeByte(0);
          this.writeByte(0);
        }
      }
    } else {
      // Packed byte: No Global Color Table, 8 bits/pixel color resolution
      this.writeByte(0x70);
      this.writeByte(0); // Background color index
      this.writeByte(0); // Pixel aspect ratio
    }

    // 3. Netscape 2.0 Application Extension for looping
    this.writeBytes([0x21, 0xFF, 0x0B]); // Introducer, label, block size (11)
    const netscape = 'NETSCAPE2.0';
    for (let i = 0; i < netscape.length; i++) {
      this.writeByte(netscape.charCodeAt(i));
    }
    this.writeByte(0x03); // Sub-block length
    this.writeByte(0x01); // Sub-block index
    this.writeUint16(this.loopCount); // 0 = loop forever
    this.writeByte(0x00); // Block terminator
  }

  /**
   * Quantize RGBA pixels to an indexed palette of up to 256 colors.
   * Always inspects actual frame pixels so post-processing effect colors are preserved.
   */
  private quantize(pixelsRgba: Uint8ClampedArray, pixelCount?: number): QuantizedFrame {
    const totalPixels = pixelCount ?? (this.width * this.height);
    if (this.indexedBuffer.length < totalPixels) {
      this.indexedBuffer = new Uint8Array(totalPixels);
    }
    const indexed = this.indexedBuffer;
    const hashKeys = this.hashKeys;
    const hashCounts = this.hashCounts;
    const hashIndices = this.hashIndices;
    const usedSlots = this.usedSlots;

    let usedCount = 0;
    let hasTransparent = false;
    let overflowedHash = false;

    // 1. Scan unique colors and transparency using open-addressing hash table
    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      const a = pixelsRgba[idx + 3];
      if (a < 128) {
        hasTransparent = true;
      } else {
        const rgb = (pixelsRgba[idx] << 16) | (pixelsRgba[idx + 1] << 8) | pixelsRgba[idx + 2];
        let slot = ((rgb * 2654435761) >>> 16) & HASH_MASK;
        let probes = 0;
        while (true) {
          const k = hashKeys[slot];
          if (k === rgb) {
            hashCounts[slot]++;
            break;
          }
          if (k === -1) {
            hashKeys[slot] = rgb;
            hashCounts[slot] = 1;
            usedSlots[usedCount++] = slot;
            break;
          }
          slot = (slot + 1) & HASH_MASK;
          if (++probes >= 128 || usedCount >= 49152) {
            overflowedHash = true;
            break;
          }
        }
        if (overflowedHash) break;
      }
    }

    // Fallback to Map only if frame has >49k distinct colors or hash probe cap hit
    if (overflowedHash) {
      for (let i = 0; i < usedCount; i++) {
        hashKeys[usedSlots[i]] = -1;
      }
      return this.quantizeFallbackMap(pixelsRgba, totalPixels, indexed);
    }

    const maxColors = hasTransparent ? 255 : 256;

    // 2. Fast path: distinct colors fit in GIF palette directly
    if (usedCount <= maxColors) {
      const palette: [number, number, number][] = [];
      let transparentIndex: number | null = null;

      if (hasTransparent) {
        transparentIndex = 0;
        palette.push([0, 0, 0]);
      }

      for (let i = 0; i < usedCount; i++) {
        const slot = usedSlots[i];
        const rgb = hashKeys[slot];
        hashIndices[slot] = palette.length;
        palette.push([(rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF]);
      }

      for (let i = 0; i < totalPixels; i++) {
        const idx = i * 4;
        if (hasTransparent && pixelsRgba[idx + 3] < 128) {
          indexed[i] = transparentIndex!;
        } else {
          const rgb = (pixelsRgba[idx] << 16) | (pixelsRgba[idx + 1] << 8) | pixelsRgba[idx + 2];
          let slot = ((rgb * 2654435761) >>> 16) & HASH_MASK;
          while (hashKeys[slot] !== rgb) {
            slot = (slot + 1) & HASH_MASK;
          }
          indexed[i] = hashIndices[slot];
        }
      }

      for (let i = 0; i < usedCount; i++) {
        hashKeys[usedSlots[i]] = -1;
      }

      return { palette, indexed, transparentIndex };
    }

    // 3. Median Cut Quantization for frames with >maxColors unique colors
    const uniqueList: { r: number; g: number; b: number; rgb: number; count: number }[] = new Array(usedCount);
    for (let i = 0; i < usedCount; i++) {
      const slot = usedSlots[i];
      const rgb = hashKeys[slot];
      const count = hashCounts[slot];
      hashIndices[slot] = -1; // mark as unmapped for nearest-color lookup
      uniqueList[i] = {
        r: (rgb >> 16) & 0xFF,
        g: (rgb >> 8) & 0xFF,
        b: rgb & 0xFF,
        rgb,
        count
      };
    }

    const palette = this.runMedianCut(uniqueList, maxColors, hasTransparent);
    const transparentIndex: number | null = hasTransparent ? 0 : null;
    const startIdx = hasTransparent ? 1 : 0;
    const palLen = palette.length;

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      if (hasTransparent && pixelsRgba[idx + 3] < 128) {
        indexed[i] = transparentIndex!;
      } else {
        const r = pixelsRgba[idx];
        const g = pixelsRgba[idx + 1];
        const b = pixelsRgba[idx + 2];
        const rgb = (r << 16) | (g << 8) | b;

        let slot = ((rgb * 2654435761) >>> 16) & HASH_MASK;
        while (hashKeys[slot] !== rgb) {
          slot = (slot + 1) & HASH_MASK;
        }

        let match = hashIndices[slot];
        if (match === -1) {
          let minD = Infinity;
          match = startIdx;
          for (let p = startIdx; p < palLen; p++) {
            const pr = palette[p][0];
            const pg = palette[p][1];
            const pb = palette[p][2];
            const d = (r - pr) * (r - pr) + (g - pg) * (g - pg) + (b - pb) * (b - pb);
            if (d < minD) {
              minD = d;
              match = p;
              if (d === 0) break;
            }
          }
          hashIndices[slot] = match;
        }
        indexed[i] = match;
      }
    }

    for (let i = 0; i < usedCount; i++) {
      hashKeys[usedSlots[i]] = -1;
    }

    return { palette, indexed, transparentIndex };
  }

  private runMedianCut(
    uniqueList: { r: number; g: number; b: number; rgb: number; count: number }[],
    maxColors: number,
    hasTransparent: boolean
  ): [number, number, number][] {
    class ColorBox {
      colors: typeof uniqueList;
      minR = 255; maxR = 0;
      minG = 255; maxG = 0;
      minB = 255; maxB = 0;
      total = 0;
      rRange = 0; gRange = 0; bRange = 0; maxRange = 0;

      constructor(colors: typeof uniqueList) {
        this.colors = colors;
        this.recalculate();
      }

      recalculate(): void {
        let minR = 255, maxR = 0;
        let minG = 255, maxG = 0;
        let minB = 255, maxB = 0;
        let total = 0;

        for (let i = 0; i < this.colors.length; i++) {
          const c = this.colors[i];
          if (c.r < minR) minR = c.r;
          if (c.r > maxR) maxR = c.r;
          if (c.g < minG) minG = c.g;
          if (c.g > maxG) maxG = c.g;
          if (c.b < minB) minB = c.b;
          if (c.b > maxB) maxB = c.b;
          total += c.count;
        }
        this.minR = minR; this.maxR = maxR;
        this.minG = minG; this.maxG = maxG;
        this.minB = minB; this.maxB = maxB;
        this.total = total;
        this.rRange = maxR - minR;
        this.gRange = maxG - minG;
        this.bRange = maxB - minB;
        this.maxRange = Math.max(this.rRange, this.gRange, this.bRange);
      }

      split(): [ColorBox, ColorBox] | null {
        if (this.colors.length <= 1) return null;
        let sortKey: 'r' | 'g' | 'b' = 'r';
        if (this.gRange >= this.rRange && this.gRange >= this.bRange) sortKey = 'g';
        else if (this.bRange >= this.rRange && this.bRange >= this.gRange) sortKey = 'b';

        this.colors.sort((a, b) => a[sortKey] - b[sortKey]);

        const half = this.total / 2;
        let accum = 0;
        let splitIdx = 0;
        for (let i = 0; i < this.colors.length - 1; i++) {
          accum += this.colors[i].count;
          if (accum >= half) {
            splitIdx = i + 1;
            break;
          }
        }
        if (splitIdx === 0) splitIdx = Math.floor(this.colors.length / 2);

        return [
          new ColorBox(this.colors.slice(0, splitIdx)),
          new ColorBox(this.colors.slice(splitIdx))
        ];
      }

      averageColor(): [number, number, number] {
        let rSum = 0, gSum = 0, bSum = 0, count = 0;
        for (let i = 0; i < this.colors.length; i++) {
          const c = this.colors[i];
          rSum += c.r * c.count;
          gSum += c.g * c.count;
          bSum += c.b * c.count;
          count += c.count;
        }
        if (count === 0) return [0, 0, 0];
        return [Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count)];
      }
    }

    const boxes: ColorBox[] = [new ColorBox(uniqueList)];
    while (boxes.length < maxColors) {
      let bestIdx = -1;
      let bestRange = -1;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].colors.length > 1 && boxes[i].maxRange > bestRange) {
          bestRange = boxes[i].maxRange;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;

      const box = boxes.splice(bestIdx, 1)[0];
      const result = box.split();
      if (result) {
        boxes.push(result[0], result[1]);
      } else {
        boxes.push(box);
        break;
      }
    }

    const palette: [number, number, number][] = [];
    if (hasTransparent) {
      palette.push([0, 0, 0]);
    }
    for (let i = 0; i < boxes.length; i++) {
      palette.push(boxes[i].averageColor());
    }
    return palette;
  }

  private quantizeFallbackMap(
    pixelsRgba: Uint8ClampedArray,
    totalPixels: number,
    indexed: Uint8Array
  ): QuantizedFrame {
    const colorCounts = new Map<number, number>();
    let hasTransparent = false;

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      if (pixelsRgba[idx + 3] < 128) {
        hasTransparent = true;
      } else {
        const rgb = (pixelsRgba[idx] << 16) | (pixelsRgba[idx + 1] << 8) | pixelsRgba[idx + 2];
        colorCounts.set(rgb, (colorCounts.get(rgb) || 0) + 1);
      }
    }

    const maxColors = hasTransparent ? 255 : 256;
    const uniqueList: { r: number; g: number; b: number; rgb: number; count: number }[] = [];
    for (const [rgb, count] of colorCounts.entries()) {
      uniqueList.push({
        r: (rgb >> 16) & 0xFF,
        g: (rgb >> 8) & 0xFF,
        b: rgb & 0xFF,
        rgb,
        count
      });
    }

    const palette = this.runMedianCut(uniqueList, maxColors, hasTransparent);
    const transparentIndex: number | null = hasTransparent ? 0 : null;
    const startIdx = hasTransparent ? 1 : 0;
    const lookupCache = new Map<number, number>();

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      if (hasTransparent && pixelsRgba[idx + 3] < 128) {
        indexed[i] = transparentIndex!;
      } else {
        const r = pixelsRgba[idx];
        const g = pixelsRgba[idx + 1];
        const b = pixelsRgba[idx + 2];
        const rgb = (r << 16) | (g << 8) | b;
        let match = lookupCache.get(rgb);
        if (match === undefined) {
          let minD = Infinity;
          match = startIdx;
          for (let p = startIdx; p < palette.length; p++) {
            const pr = palette[p][0];
            const pg = palette[p][1];
            const pb = palette[p][2];
            const d = (r - pr) * (r - pr) + (g - pg) * (g - pg) + (b - pb) * (b - pb);
            if (d < minD) {
              minD = d;
              match = p;
              if (d === 0) break;
            }
          }
          lookupCache.set(rgb, match);
        }
        indexed[i] = match;
      }
    }

    return { palette, indexed, transparentIndex };
  }

  private mapGlobalPaletteCrop(
    fullRgba: Uint8ClampedArray,
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    forceGlobal: boolean
  ): { indexed: Uint8Array; transparentIndex: number | null } | null {
    const globalPalette = this.globalPalette;
    const lut32 = this.globalLut32;
    const packedRgb = this.gctPackedRgb;
    const exactMap = this.gctExactMap;
    if (!globalPalette || !lut32 || !packedRgb || !exactMap) return null;

    const cropPixels = cropW * cropH;
    if (this.indexedBuffer.length < cropPixels) {
      this.indexedBuffer = new Uint8Array(cropPixels);
    }
    const out = this.indexedBuffer.subarray(0, cropPixels);
    const fullW = this.width;
    const palLen = globalPalette.length;
    let hasTransparent = false;
    let outIdx = 0;

    for (let cy = 0; cy < cropH; cy++) {
      const rowOffset = (cropY + cy) * fullW + cropX;
      for (let cx = 0; cx < cropW; cx++) {
        const pxIdx = (rowOffset + cx) << 2;
        if (fullRgba[pxIdx + 3] < 128) {
          if (this.gctTransparentIndex === null) {
            return null;
          }
          hasTransparent = true;
          out[outIdx++] = this.gctTransparentIndex;
        } else {
          const r = fullRgba[pxIdx];
          const g = fullRgba[pxIdx + 1];
          const b = fullRgba[pxIdx + 2];
          const rgb = (r << 16) | (g << 8) | b;
          let palIdx = lut32[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)];
          if (packedRgb[palIdx] !== rgb) {
            const exact = exactMap.get(rgb);
            if (exact !== undefined) {
              palIdx = exact;
            } else if (!forceGlobal) {
              const pr = (packedRgb[palIdx] >> 16) & 0xff;
              const pg = (packedRgb[palIdx] >> 8) & 0xff;
              const pb = packedRgb[palIdx] & 0xff;
              const distSq = (r - pr) * (r - pr) + (g - pg) * (g - pg) + (b - pb) * (b - pb);
              if (distSq > 16) {
                let bestD = distSq;
                for (let p = 0; p < palLen; p++) {
                  const cr = globalPalette[p][0];
                  const cg = globalPalette[p][1];
                  const cb = globalPalette[p][2];
                  const d = (r - cr) * (r - cr) + (g - cg) * (g - cg) + (b - cb) * (b - cb);
                  if (d < bestD) {
                    bestD = d;
                    palIdx = p;
                    if (d === 0) break;
                  }
                }
                if (bestD > 16) {
                  return null;
                }
              }
            }
          }
          out[outIdx++] = palIdx;
        }
      }
    }

    return {
      indexed: out,
      transparentIndex: hasTransparent ? this.gctTransparentIndex : null,
    };
  }

  private extractCropRgba(
    fullRgba: Uint8ClampedArray,
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number
  ): Uint8ClampedArray {
    if (cropX === 0 && cropY === 0 && cropW === this.width && cropH === this.height) {
      return fullRgba;
    }
    const needed = cropW * cropH * 4;
    if (this.cropRgbaScratch.length < needed) {
      this.cropRgbaScratch = new Uint8ClampedArray(needed);
    }
    const rowBytes = cropW * 4;
    const srcStride = this.width * 4;
    for (let cy = 0; cy < cropH; cy++) {
      const srcStart = (cropY + cy) * srcStride + cropX * 4;
      this.cropRgbaScratch.set(fullRgba.subarray(srcStart, srcStart + rowBytes), cy * rowBytes);
    }
    return this.cropRgbaScratch;
  }

  private flushPendingFrame(autoDispose: number): void {
    const frame = this.pendingFrame;
    if (!frame) return;
    this.pendingFrame = null;

    const disposal = frame.explicitDispose !== undefined ? frame.explicitDispose : autoDispose;

    // Graphic Control Extension
    this.writeBytes([0x21, 0xf9, 0x04]);
    const hasTrans = frame.transparentIndex !== null && frame.transparentIndex !== undefined;
    const packedGce = ((disposal & 0x07) << 2) | (hasTrans ? 0x01 : 0x00);
    this.writeByte(packedGce);
    this.writeUint16(frame.delayHundredths);
    this.writeByte(hasTrans ? frame.transparentIndex! & 0xff : 0);
    this.writeByte(0x00); // Block terminator

    // Image Descriptor
    this.writeByte(0x2c);
    this.writeUint16(frame.x);
    this.writeUint16(frame.y);
    this.writeUint16(frame.w);
    this.writeUint16(frame.h);

    if (frame.lctPalette && frame.lctColorCount > 0) {
      this.writeByte(0x80 | (frame.lctFlagByte & 0x07));
      const pal = frame.lctPalette;
      for (let i = 0; i < frame.lctColorCount; i++) {
        if (i < pal.length) {
          this.writeByte(pal[i][0]);
          this.writeByte(pal[i][1]);
          this.writeByte(pal[i][2]);
        } else {
          this.writeByte(0);
          this.writeByte(0);
          this.writeByte(0);
        }
      }
    } else {
      // Use Global Color Table directly
      this.writeByte(0x00);
    }

    this.writeByte(frame.minCodeSize);
    this.writeLzwData(frame.indexed, frame.minCodeSize);
  }

  /**
   * Add a pre-indexed frame directly using the configured Global Color Table.
   */
  public addIndexedFrame(
    indexedPixels: Uint8Array,
    options: GifFrameOptions & { x?: number; y?: number; cropW?: number; cropH?: number } = {}
  ): void {
    if (!this.globalPalette || this.globalPalette.length === 0) {
      throw new Error('addIndexedFrame requires a Global Color Table passed to GifEncoder constructor');
    }
    this.flushPendingFrame(1);

    const x = Math.max(0, options.x ?? 0);
    const y = Math.max(0, options.y ?? 0);
    const w = Math.max(1, Math.min(this.width - x, options.cropW ?? this.width));
    const h = Math.max(1, Math.min(this.height - y, options.cropH ?? this.height));
    const pixelCount = w * h;

    if (this.indexedBuffer.length < pixelCount) {
      this.indexedBuffer = new Uint8Array(pixelCount);
    }
    this.indexedBuffer.set(indexedPixels.subarray(0, pixelCount));

    const delayMs = options.delay ?? 100;
    const delayHundredths = Math.max(2, Math.round(delayMs / 10));
    const minCodeSize = Math.max(2, this.gctSizeFlag + 1);

    this.pendingFrame = {
      x,
      y,
      w,
      h,
      delayHundredths,
      explicitDispose: options.dispose,
      transparentIndex: options.transparent !== undefined ? options.transparent : null,
      minCodeSize,
      lctPalette: null,
      lctColorCount: 0,
      lctFlagByte: 0,
      indexed: this.indexedBuffer.subarray(0, pixelCount),
    };
    this.frameCount++;
  }

  /**
   * Add a frame to the animated GIF.
   */
  public addFrame(
    frameSource: ImageData | Uint8ClampedArray | Uint8Array | HTMLCanvasElement,
    options: GifFrameOptions = {}
  ): void {
    let rgbaData: Uint8ClampedArray;

    if (typeof HTMLCanvasElement !== 'undefined' && frameSource instanceof HTMLCanvasElement) {
      const ctx = frameSource.getContext('2d');
      if (!ctx) throw new Error('Cannot acquire 2D context from canvas');
      rgbaData = ctx.getImageData(0, 0, this.width, this.height).data;
    } else if (typeof ImageData !== 'undefined' && frameSource instanceof ImageData) {
      rgbaData = frameSource.data;
    } else if (frameSource instanceof Uint8ClampedArray) {
      rgbaData = frameSource;
    } else if (frameSource instanceof Uint8Array) {
      rgbaData = new Uint8ClampedArray(frameSource.buffer, frameSource.byteOffset, frameSource.byteLength);
    } else {
      throw new Error('Unsupported frame source passed to GifEncoder');
    }

    const totalPixels = this.width * this.height;
    let cropX = 0;
    let cropY = 0;
    let cropW = this.width;
    let cropH = this.height;

    if (this.frameCount > 0 && this.prevRgba) {
      const prev = this.prevRgba;
      const prevForcedClear = this.pendingFrame?.explicitDispose === 2;
      let minX = this.width;
      let minY = this.height;
      let maxX = -1;
      let maxY = -1;
      let opaqueToTransparent = false;
      const w = this.width;
      const h = this.height;

      for (let y = 0; y < h; y++) {
        const rowStart = y * w * 4;
        for (let x = 0; x < w; x++) {
          const i = rowStart + (x << 2);
          const prevTrans = prev[i + 3] < 128;
          const curTrans = rgbaData[i + 3] < 128;
          if (!prevTrans && curTrans) {
            opaqueToTransparent = true;
          }
          if (
            prevTrans !== curTrans ||
            (!curTrans &&
              (prev[i] !== rgbaData[i] ||
                prev[i + 1] !== rgbaData[i + 1] ||
                prev[i + 2] !== rgbaData[i + 2]))
          ) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      this.flushPendingFrame(opaqueToTransparent ? 2 : 1);

      if (opaqueToTransparent || prevForcedClear) {
        cropX = 0;
        cropY = 0;
        cropW = w;
        cropH = h;
      } else if (maxX < minX || maxY < minY) {
        cropX = 0;
        cropY = 0;
        cropW = 1;
        cropH = 1;
      } else {
        cropX = minX;
        cropY = minY;
        cropW = maxX - minX + 1;
        cropH = maxY - minY + 1;
      }
    } else {
      this.flushPendingFrame(1);
    }

    if (!this.prevRgba || this.prevRgba.length !== totalPixels * 4) {
      this.prevRgba = new Uint8ClampedArray(totalPixels * 4);
    }
    this.prevRgba.set(rgbaData.subarray(0, totalPixels * 4));

    const delayMs = options.delay ?? 100;
    const delayHundredths = Math.max(2, Math.round(delayMs / 10));
    const cropPixels = cropW * cropH;

    let pending: PendingGifFrame | null = null;
    if (this.globalPalette && options.useGlobalPalette !== false) {
      const fastRes = this.mapGlobalPaletteCrop(
        rgbaData,
        cropX,
        cropY,
        cropW,
        cropH,
        Boolean(options.forceGlobalPalette)
      );
      if (fastRes) {
        const effectiveTrans =
          options.transparent !== undefined ? options.transparent : fastRes.transparentIndex;
        const minCodeSize = Math.max(2, this.gctSizeFlag + 1);
        pending = {
          x: cropX,
          y: cropY,
          w: cropW,
          h: cropH,
          delayHundredths,
          explicitDispose: options.dispose,
          transparentIndex: effectiveTrans,
          minCodeSize,
          lctPalette: null,
          lctColorCount: 0,
          lctFlagByte: 0,
          indexed: fastRes.indexed,
        };
      }
    }

    if (!pending) {
      const cropRgba = this.extractCropRgba(rgbaData, cropX, cropY, cropW, cropH);
      const { palette, indexed, transparentIndex } = this.quantize(cropRgba, cropPixels);
      const effectiveTrans =
        options.transparent !== undefined ? options.transparent : transparentIndex;

      let n = 1;
      while ((1 << (n + 1)) < palette.length && n < 7) {
        n++;
      }
      const colorCount = 1 << (n + 1);
      const minCodeSize = Math.max(2, n + 1);

      pending = {
        x: cropX,
        y: cropY,
        w: cropW,
        h: cropH,
        delayHundredths,
        explicitDispose: options.dispose,
        transparentIndex: effectiveTrans,
        minCodeSize,
        lctPalette: palette,
        lctColorCount: colorCount,
        lctFlagByte: n,
        indexed: indexed.subarray(0, cropPixels),
      };
    }

    this.pendingFrame = pending;
    this.frameCount++;
  }

  private writeLzwData(pixels: Uint8Array, minCodeSize: number): void {
    const clearCode = 1 << minCodeSize;
    const eofCode = clearCode + 1;

    let codeSize = minCodeSize + 1;
    let nextCode = eofCode + 1;

    // Advance generation counter for O(1) dictionary reset
    let gen = ++this.lzwGen;
    if (gen >= 0xFFFFFFFF) {
      this.lzwStamp.fill(0);
      gen = this.lzwGen = 1;
    }

    const lzwKey = this.lzwKey;
    const lzwVal = this.lzwVal;
    const lzwStamp = this.lzwStamp;
    const subBlock = this.lzwSubBlock;

    let curBits = 0;
    let curAccum = 0;
    let subBlockLen = 0;

    const emitByte = (b: number): void => {
      subBlock[subBlockLen++] = b;
      if (subBlockLen === 255) {
        this.writeByte(255);
        this.writeBytes(subBlock);
        subBlockLen = 0;
      }
    };

    const emitCode = (code: number): void => {
      curAccum |= (code << curBits);
      curBits += codeSize;
      while (curBits >= 8) {
        emitByte(curAccum & 0xFF);
        curAccum >>= 8;
        curBits -= 8;
      }
    };

    const flushBits = (): void => {
      if (curBits > 0) {
        emitByte(curAccum & 0xFF);
        curAccum = 0;
        curBits = 0;
      }
      if (subBlockLen > 0) {
        this.writeByte(subBlockLen);
        this.writeBytes(subBlock.subarray(0, subBlockLen));
        subBlockLen = 0;
      }
      this.writeByte(0); // Terminator
    };

    emitCode(clearCode);

    const len = pixels.length;
    if (len > 0) {
      let prefix = pixels[0];

      for (let i = 1; i < len; i++) {
        const c = pixels[i];
        const key = (prefix << 8) | c;
        let slot = ((key * 2654435761) >>> 18) & LZW_HASH_MASK;

        let found = false;
        while (lzwStamp[slot] === gen) {
          if (lzwKey[slot] === key) {
            prefix = lzwVal[slot];
            found = true;
            break;
          }
          slot = (slot + 1) & LZW_HASH_MASK;
        }

        if (!found) {
          emitCode(prefix);

          if (nextCode < 4096) {
            lzwStamp[slot] = gen;
            lzwKey[slot] = key;
            lzwVal[slot] = nextCode++;
            if (nextCode === (1 << codeSize) + 1 && codeSize < 12) {
              codeSize++;
            }
          } else {
            emitCode(clearCode);
            gen = ++this.lzwGen;
            if (gen >= 0xFFFFFFFF) {
              this.lzwStamp.fill(0);
              gen = this.lzwGen = 1;
            }
            codeSize = minCodeSize + 1;
            nextCode = eofCode + 1;
          }
          prefix = c;
        }
      }

      emitCode(prefix);
    }

    emitCode(eofCode);
    flushBits();
  }

  /**
   * Finalize the GIF stream and return the complete binary byte array.
   */
  public finish(): Uint8Array {
    this.flushPendingFrame(1);
    this.writeByte(0x3B); // GIF Trailer
    if (this.chunkPos > 0) {
      this.chunks.push(this.currentChunk.subarray(0, this.chunkPos));
      this.chunkPos = 0;
    }
    const result = new Uint8Array(this.totalBytes);
    let offset = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }
}
