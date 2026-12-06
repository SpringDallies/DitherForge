/**
 * Browser-native WebCodecs VideoDecoder (MP4 ISO-BMFF demuxer + sequential reader)
 * and VideoEncoder (MP4/MOV & WebM muxer) with automatic graceful fallback.
 */

export type VideoContainerFormat = 'mp4' | 'mov' | 'webm';

function createAbortError(message = 'Export cancelled'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export interface DecodedVideoSample {
  offset: number;
  size: number;
  dtsUs: number;
  ptsUs: number;
  durationUs: number;
  isKey: boolean;
}

interface ParsedMp4VideoTrack {
  codec: string;
  description: Uint8Array;
  width: number;
  height: number;
  timescale: number;
  durationSec: number;
  samples: DecodedVideoSample[];
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function findBoxes(
  view: DataView,
  start: number,
  end: number
): Array<{ type: string; start: number; dataStart: number; end: number }> {
  const boxes: Array<{ type: string; start: number; dataStart: number; end: number }> = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = readFourCC(view, pos + 4);
    let headerLen = 8;
    if (size === 1 && pos + 16 <= end) {
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      size = hi * 4294967296 + lo;
      headerLen = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerLen || pos + size > end) break;
    boxes.push({ type, start: pos, dataStart: pos + headerLen, end: pos + size });
    pos += size;
  }
  return boxes;
}

function parseMp4VideoTrack(buffer: ArrayBuffer): ParsedMp4VideoTrack | null {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const topBoxes = findBoxes(view, 0, bytes.byteLength);
  const hasFtyp = topBoxes.some((b) => b.type === 'ftyp');
  const moov = topBoxes.find((b) => b.type === 'moov');
  if (!hasFtyp || !moov) return null;

  const moovChildren = findBoxes(view, moov.dataStart, moov.end);
  for (const trak of moovChildren) {
    if (trak.type !== 'trak') continue;
    const trakChildren = findBoxes(view, trak.dataStart, trak.end);
    const mdia = trakChildren.find((b) => b.type === 'mdia');
    if (!mdia) continue;

    const mdiaChildren = findBoxes(view, mdia.dataStart, mdia.end);
    const hdlr = mdiaChildren.find((b) => b.type === 'hdlr');
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
    const handlerType = readFourCC(view, hdlr.dataStart + 8);
    if (handlerType !== 'vide') continue;

    const mdhd = mdiaChildren.find((b) => b.type === 'mdhd');
    if (!mdhd || mdhd.dataStart + 20 > mdhd.end) continue;
    const mdhdVer = view.getUint8(mdhd.dataStart);
    let timescale = 1000;
    let durationUnits = 0;
    if (mdhdVer === 1 && mdhd.dataStart + 32 <= mdhd.end) {
      timescale = view.getUint32(mdhd.dataStart + 20, false) || 1000;
      const hi = view.getUint32(mdhd.dataStart + 24, false);
      const lo = view.getUint32(mdhd.dataStart + 28, false);
      durationUnits = hi * 4294967296 + lo;
    } else {
      timescale = view.getUint32(mdhd.dataStart + 12, false) || 1000;
      durationUnits = view.getUint32(mdhd.dataStart + 16, false);
    }

    const minf = mdiaChildren.find((b) => b.type === 'minf');
    if (!minf) continue;
    const minfChildren = findBoxes(view, minf.dataStart, minf.end);
    const stbl = minfChildren.find((b) => b.type === 'stbl');
    if (!stbl) continue;
    const stblChildren = findBoxes(view, stbl.dataStart, stbl.end);

    const stsd = stblChildren.find((b) => b.type === 'stsd');
    const stts = stblChildren.find((b) => b.type === 'stts');
    const ctts = stblChildren.find((b) => b.type === 'ctts');
    const stsc = stblChildren.find((b) => b.type === 'stsc');
    const stsz = stblChildren.find((b) => b.type === 'stsz');
    const stco = stblChildren.find((b) => b.type === 'stco');
    const co64 = stblChildren.find((b) => b.type === 'co64');
    const stss = stblChildren.find((b) => b.type === 'stss');

    if (!stsd || !stts || !stsc || !stsz || (!stco && !co64)) continue;

    // Parse sample description (stsd)
    if (stsd.dataStart + 16 > stsd.end) continue;
    const entryStart = stsd.dataStart + 8;
    const entrySize = view.getUint32(entryStart, false);
    const entryType = readFourCC(view, entryStart + 4);
    const entryEnd = Math.min(stsd.end, entryStart + entrySize);
    if (entryStart + 86 > entryEnd) continue;

    const width = view.getUint16(entryStart + 32, false);
    const height = view.getUint16(entryStart + 34, false);
    const childBoxes = findBoxes(view, entryStart + 86, entryEnd);

    let codec = '';
    let description = new Uint8Array(0);

    if (entryType === 'avc1' || entryType === 'avc3') {
      const avcC = childBoxes.find((b) => b.type === 'avcC');
      if (!avcC || avcC.dataStart + 4 > avcC.end) continue;
      description = bytes.slice(avcC.dataStart, avcC.end);
      const profile = description[1] ?? 0x42;
      const compat = description[2] ?? 0x00;
      const level = description[3] ?? 0x1e;
      codec = `avc1.${profile.toString(16).padStart(2, '0')}${compat
        .toString(16)
        .padStart(2, '0')}${level.toString(16).padStart(2, '0')}`;
    } else if (entryType === 'hvc1' || entryType === 'hev1') {
      const hvcC = childBoxes.find((b) => b.type === 'hvcC');
      if (!hvcC) continue;
      description = bytes.slice(hvcC.dataStart, hvcC.end);
      codec = `${entryType}.1.6.L93.B0`;
    } else if (entryType === 'vp09') {
      const vpcC = childBoxes.find((b) => b.type === 'vpcC');
      if (!vpcC || vpcC.dataStart + 6 > vpcC.end) continue;
      description = bytes.slice(vpcC.dataStart, vpcC.end);
      const prof = (bytes[vpcC.dataStart + 4] ?? 0).toString().padStart(2, '0');
      const lvl = (bytes[vpcC.dataStart + 5] ?? 10).toString().padStart(2, '0');
      codec = `vp09.${prof}.${lvl}.08`;
    } else if (entryType === 'av01') {
      const av1C = childBoxes.find((b) => b.type === 'av1C');
      if (!av1C || av1C.dataStart + 4 > av1C.end) continue;
      description = bytes.slice(av1C.dataStart, av1C.end);
      const seqProfile = (bytes[av1C.dataStart + 1] >> 5) & 0x07;
      const seqLevel = bytes[av1C.dataStart + 1] & 0x1f;
      codec = `av01.${seqProfile}.${seqLevel.toString().padStart(2, '0')}M.08`;
    } else {
      continue;
    }

    // Parse sample sizes (stsz)
    if (stsz.dataStart + 12 > stsz.end) continue;
    const uniformSize = view.getUint32(stsz.dataStart + 4, false);
    const sampleCount = view.getUint32(stsz.dataStart + 8, false);
    if (sampleCount === 0) continue;

    const sizes = new Uint32Array(sampleCount);
    if (uniformSize !== 0) {
      sizes.fill(uniformSize);
    } else {
      for (let i = 0; i < sampleCount; i++) {
        const off = stsz.dataStart + 12 + i * 4;
        if (off + 4 > stsz.end) break;
        sizes[i] = view.getUint32(off, false);
      }
    }

    // Parse chunk offsets (stco or co64)
    const chunkOffsets: number[] = [];
    if (stco && stco.dataStart + 8 <= stco.end) {
      const cnt = view.getUint32(stco.dataStart + 4, false);
      for (let i = 0; i < cnt; i++) {
        const off = stco.dataStart + 8 + i * 4;
        if (off + 4 > stco.end) break;
        chunkOffsets.push(view.getUint32(off, false));
      }
    } else if (co64 && co64.dataStart + 8 <= co64.end) {
      const cnt = view.getUint32(co64.dataStart + 4, false);
      for (let i = 0; i < cnt; i++) {
        const off = co64.dataStart + 8 + i * 8;
        if (off + 8 > co64.end) break;
        const hi = view.getUint32(off, false);
        const lo = view.getUint32(off + 4, false);
        chunkOffsets.push(hi * 4294967296 + lo);
      }
    }

    // Parse stsc (sample-to-chunk) to get exact byte offset of each sample
    const stscCount = view.getUint32(stsc.dataStart + 4, false);
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    for (let i = 0; i < stscCount; i++) {
      const off = stsc.dataStart + 8 + i * 12;
      if (off + 12 > stsc.end) break;
      stscEntries.push({
        firstChunk: view.getUint32(off, false),
        samplesPerChunk: view.getUint32(off + 4, false),
      });
    }

    const sampleOffsets = new Float64Array(sampleCount);
    let sampleIdx = 0;
    for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < sampleCount; chunkIdx++) {
      const chunkNum1 = chunkIdx + 1;
      let spc = 1;
      for (let e = stscEntries.length - 1; e >= 0; e--) {
        if (chunkNum1 >= stscEntries[e].firstChunk) {
          spc = stscEntries[e].samplesPerChunk;
          break;
        }
      }
      let cursor = chunkOffsets[chunkIdx];
      for (let k = 0; k < spc && sampleIdx < sampleCount; k++) {
        sampleOffsets[sampleIdx] = cursor;
        cursor += sizes[sampleIdx];
        sampleIdx++;
      }
    }

    // Parse stts (decode durations)
    const sttsCount = view.getUint32(stts.dataStart + 4, false);
    const sampleDurations = new Uint32Array(sampleCount);
    let dtCursor = 0;
    for (let i = 0; i < sttsCount && dtCursor < sampleCount; i++) {
      const off = stts.dataStart + 8 + i * 8;
      if (off + 8 > stts.end) break;
      const sc = view.getUint32(off, false);
      const sd = view.getUint32(off + 4, false);
      for (let k = 0; k < sc && dtCursor < sampleCount; k++) {
        sampleDurations[dtCursor++] = sd;
      }
    }

    // Parse ctts (composition time offset for B-frames) if present
    const cto = new Int32Array(sampleCount);
    if (ctts && ctts.dataStart + 8 <= ctts.end) {
      const cttsVer = view.getUint8(ctts.dataStart);
      const cttsCount = view.getUint32(ctts.dataStart + 4, false);
      let cCursor = 0;
      for (let i = 0; i < cttsCount && cCursor < sampleCount; i++) {
        const off = ctts.dataStart + 8 + i * 8;
        if (off + 8 > ctts.end) break;
        const sc = view.getUint32(off, false);
        const co = cttsVer === 1 ? view.getInt32(off + 4, false) : view.getUint32(off + 4, false);
        for (let k = 0; k < sc && cCursor < sampleCount; k++) {
          cto[cCursor++] = co;
        }
      }
    }

    // Parse sync sample keyframes (stss). If absent, all frames are keyframes.
    const keySet = new Set<number>();
    if (stss && stss.dataStart + 8 <= stss.end) {
      const keyCount = view.getUint32(stss.dataStart + 4, false);
      for (let i = 0; i < keyCount; i++) {
        const off = stss.dataStart + 8 + i * 4;
        if (off + 4 > stss.end) break;
        keySet.add(view.getUint32(off, false) - 1);
      }
    }

    const samples: DecodedVideoSample[] = [];
    let dtsUnits = 0;
    const usPerUnit = 1_000_000 / timescale;
    for (let i = 0; i < sampleCount; i++) {
      const dur = sampleDurations[i] || 1;
      const ptsUnits = dtsUnits + cto[i];
      samples.push({
        offset: sampleOffsets[i],
        size: sizes[i],
        dtsUs: Math.round(dtsUnits * usPerUnit),
        ptsUs: Math.round(ptsUnits * usPerUnit),
        durationUs: Math.max(1, Math.round(dur * usPerUnit)),
        isKey: keySet.size === 0 ? true : keySet.has(i),
      });
      dtsUnits += dur;
    }

    return {
      codec,
      description,
      width,
      height,
      timescale,
      durationSec: durationUnits / timescale,
      samples,
    };
  }

  return null;
}

export class WebCodecsSequentialVideoExtractor {
  private buffer: ArrayBuffer;
  private track: ParsedMp4VideoTrack;
  private targetW: number;
  private targetH: number;
  private canvas: OffscreenCanvas | HTMLCanvasElement;
  private ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

  private decoder: VideoDecoder | null = null;
  private decodedFrames: VideoFrame[] = [];
  private nextSampleIdx = 0;
  private lastSubmittedTargetUs = -1;
  private currentCachedTimeUs = -1;
  private cachedPixels: Uint8ClampedArray;
  private decoderError: Error | null = null;
  private waiters: Array<() => void> = [];

  private constructor(
    buffer: ArrayBuffer,
    track: ParsedMp4VideoTrack,
    targetW: number,
    targetH: number
  ) {
    this.buffer = buffer;
    this.track = track;
    this.targetW = targetW;
    this.targetH = targetH;
    this.cachedPixels = new Uint8ClampedArray(targetW * targetH * 4);

    if (typeof OffscreenCanvas !== 'undefined') {
      this.canvas = new OffscreenCanvas(targetW, targetH);
    } else {
      const c = document.createElement('canvas');
      c.width = targetW;
      c.height = targetH;
      this.canvas = c;
    }
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;
    if (!ctx) {
      throw new Error('Failed to create 2D canvas context for WebCodecs extractor');
    }
    this.ctx = ctx;
  }

  public static async tryCreate(
    videoUrl: string,
    targetW: number,
    targetH: number
  ): Promise<WebCodecsSequentialVideoExtractor | null> {
    if (
      typeof VideoDecoder === 'undefined' ||
      typeof EncodedVideoChunk === 'undefined' ||
      typeof fetch === 'undefined'
    ) {
      return null;
    }
    try {
      const res = await fetch(videoUrl);
      if (!res.ok) return null;
      const buffer = await res.arrayBuffer();
      const track = parseMp4VideoTrack(buffer);
      if (!track || track.samples.length === 0) return null;

      const support = await VideoDecoder.isConfigSupported({
        codec: track.codec,
        description: track.description.byteLength > 0 ? track.description : undefined,
        codedWidth: track.width || targetW,
        codedHeight: track.height || targetH,
      });
      if (!support.supported) return null;

      return new WebCodecsSequentialVideoExtractor(buffer, track, targetW, targetH);
    } catch {
      return null;
    }
  }

  private notifyWaiters(): void {
    const list = this.waiters;
    this.waiters = [];
    for (let i = 0; i < list.length; i++) list[i]();
  }

  private async ensureDecoderAtSample(startKeyIdx: number): Promise<void> {
    this.resetDecoderOnly();
    this.decoderError = null;
    this.nextSampleIdx = startKeyIdx;

    const decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        // Keep sorted by presentation timestamp in case of B-frames
        let inserted = false;
        for (let i = this.decodedFrames.length - 1; i >= 0; i--) {
          if (this.decodedFrames[i].timestamp <= frame.timestamp) {
            this.decodedFrames.splice(i + 1, 0, frame);
            inserted = true;
            break;
          }
        }
        if (!inserted) {
          this.decodedFrames.unshift(frame);
        }
        this.notifyWaiters();
      },
      error: (err: DOMException) => {
        this.decoderError = new Error(err?.message || 'WebCodecs VideoDecoder error');
        this.notifyWaiters();
      },
    });

    decoder.configure({
      codec: this.track.codec,
      description:
        this.track.description.byteLength > 0 ? this.track.description : undefined,
      codedWidth: this.track.width || this.targetW,
      codedHeight: this.track.height || this.targetH,
      optimizeForLatency: false,
    });
    this.decoder = decoder;
  }

  private resetDecoderOnly(): void {
    for (let i = 0; i < this.decodedFrames.length; i++) {
      try {
        this.decodedFrames[i].close();
      } catch {}
    }
    this.decodedFrames = [];
    if (this.decoder) {
      try {
        if (this.decoder.state !== 'closed') {
          this.decoder.close();
        }
      } catch {}
      this.decoder = null;
    }
  }

  public get videoDuration(): number {
    return this.track.durationSec;
  }

  public async extractFrameAtTime(
    timeSec: number,
    signal?: AbortSignal
  ): Promise<Uint8ClampedArray> {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const dur = Math.max(0.001, this.track.durationSec || 1);
    const clampedSec = Math.max(0, Math.min(dur - 0.0005, timeSec));
    const targetUs = Math.round(clampedSec * 1_000_000);

    // Same decoded timestamp repeat hit
    if (
      this.currentCachedTimeUs >= 0 &&
      Math.abs(targetUs - this.currentCachedTimeUs) < 4000
    ) {
      return this.cachedPixels;
    }

    const samples = this.track.samples;
    // Find sample index whose PTS is closest at or before targetUs
    let desiredIdx = 0;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].ptsUs <= targetUs + 1000) {
        desiredIdx = i;
      }
    }

    const seekingBackwards =
      !this.decoder ||
      this.lastSubmittedTargetUs < 0 ||
      targetUs < this.lastSubmittedTargetUs - 2000;

    if (seekingBackwards) {
      // Find nearest keyframe <= desiredIdx
      let keyIdx = 0;
      for (let i = desiredIdx; i >= 0; i--) {
        if (samples[i].isKey) {
          keyIdx = i;
          break;
        }
      }
      await this.ensureDecoderAtSample(keyIdx);
      this.currentCachedTimeUs = -1;
    }

    this.lastSubmittedTargetUs = targetUs;

    const decoder = this.decoder!;
    // Feed sequential samples until we pass targetUs (decode-order buffer allows B-frames)
    const feedUntilIdx = Math.min(samples.length - 1, desiredIdx + 6);
    while (this.nextSampleIdx <= feedUntilIdx && decoder.state === 'configured') {
      const s = samples[this.nextSampleIdx++];
      const chunkBytes = new Uint8Array(this.buffer, s.offset, s.size);
      decoder.decode(
        new EncodedVideoChunk({
          type: s.isKey ? 'key' : 'delta',
          timestamp: s.ptsUs,
          duration: s.durationUs,
          data: chunkBytes,
        })
      );
      if (decoder.decodeQueueSize >= 8) {
        await new Promise<void>((res) => setTimeout(res, 0));
      }
    }

    if (this.nextSampleIdx >= samples.length && decoder.state === 'configured') {
      await decoder.flush();
    } else {
      // Wait for at least one frame >= desired sample PTS (or drain when near end)
      while (
        !this.decoderError &&
        this.decodedFrames.length === 0 &&
        decoder.decodeQueueSize > 0
      ) {
        await new Promise<void>((res) => {
          this.waiters.push(res);
          setTimeout(res, 15);
        });
      }
      // Also briefly wait until frame matching target timestamp arrives if still queued
      const targetSamplePts = samples[desiredIdx].ptsUs;
      let waitLoops = 0;
      while (
        !this.decoderError &&
        decoder.decodeQueueSize > 0 &&
        (this.decodedFrames.length === 0 ||
          this.decodedFrames[this.decodedFrames.length - 1].timestamp < targetSamplePts) &&
        waitLoops < 40
      ) {
        waitLoops++;
        await new Promise<void>((res) => {
          this.waiters.push(res);
          setTimeout(res, 10);
        });
      }
    }

    if (this.decoderError) {
      throw this.decoderError;
    }

    // Consume frames up to targetUs, keeping the best match <= targetUs (or nearest)
    let chosen: VideoFrame | null = null;
    while (this.decodedFrames.length > 0) {
      const head = this.decodedFrames[0];
      if (head.timestamp <= targetUs + 1500 || !chosen) {
        if (chosen) chosen.close();
        chosen = this.decodedFrames.shift()!;
        if (chosen.timestamp >= targetUs - 1500) {
          break;
        }
      } else {
        break;
      }
    }

    if (chosen) {
      this.ctx.clearRect(0, 0, this.targetW, this.targetH);
      this.ctx.drawImage(chosen, 0, 0, this.targetW, this.targetH);
      const imgData = this.ctx.getImageData(0, 0, this.targetW, this.targetH);
      this.cachedPixels.set(imgData.data);
      this.currentCachedTimeUs = chosen.timestamp;
      chosen.close();
    }

    return this.cachedPixels;
  }

  public dispose(): void {
    this.resetDecoderOnly();
  }
}

// ---------------------------------------------------------------------------
// Zero-Dependency ISO-BMFF MP4/MOV Muxer & EBML WebM Muxer for WebCodecs
// ---------------------------------------------------------------------------

interface EncodedPacketRecord {
  data: Uint8Array;
  timestampUs: number;
  durationUs: number;
  isKey: boolean;
}

function makeBox(type: string, ...parts: Uint8Array[]): Uint8Array {
  let total = 8;
  for (let i = 0; i < parts.length; i++) total += parts[i].byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, total, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  let off = 8;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].byteLength;
  }
  return out;
}

function makeFullBox(
  type: string,
  version: number,
  flags: number,
  payload: Uint8Array
): Uint8Array {
  const vf = new Uint8Array(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >> 16) & 0xff;
  vf[2] = (flags >> 8) & 0xff;
  vf[3] = flags & 0xff;
  return makeBox(type, vf, payload);
}

export function muxMp4Packets(
  packets: EncodedPacketRecord[],
  avcC: Uint8Array,
  width: number,
  height: number,
  fps: number,
  brandFormat: 'mp4' | 'mov'
): Uint8Array {
  const isMov = brandFormat === 'mov';
  const ftyp = isMov
    ? (() => {
        const b = new Uint8Array(12);
        b.set([0x71, 0x74, 0x20, 0x20], 0); // 'qt  '
        new DataView(b.buffer).setUint32(4, 0x00000200, false);
        b.set([0x71, 0x74, 0x20, 0x20], 8);
        return makeBox('ftyp', b);
      })()
    : (() => {
        const b = new Uint8Array(20);
        b.set([0x69, 0x73, 0x6f, 0x6d], 0); // 'isom'
        new DataView(b.buffer).setUint32(4, 0x200, false);
        b.set([0x69, 0x73, 0x6f, 0x6d], 8);
        b.set([0x69, 0x73, 0x6f, 0x32], 12);
        b.set([0x61, 0x76, 0x63, 0x31], 16);
        return makeBox('ftyp', b);
      })();

  let mdatDataSize = 0;
  for (let i = 0; i < packets.length; i++) {
    mdatDataSize += packets[i].data.byteLength;
  }
  const mdatHeader = new Uint8Array(8);
  const mdatView = new DataView(mdatHeader.buffer);
  mdatView.setUint32(0, 8 + mdatDataSize, false);
  mdatHeader.set([0x6d, 0x64, 0x61, 0x74], 4); // 'mdat'

  const baseDataOffset = ftyp.byteLength + 8;
  const chunkOffsets: number[] = [];
  let cursor = baseDataOffset;
  for (let i = 0; i < packets.length; i++) {
    chunkOffsets.push(cursor);
    cursor += packets[i].data.byteLength;
  }

  const timescale = 90000;
  const sampleDelta = Math.max(1, Math.round(timescale / Math.max(1, fps)));
  const totalMediaDur = packets.length * sampleDelta;
  const movieTimescale = 1000;
  const totalMovieDur = Math.max(1, Math.round((packets.length / Math.max(1, fps)) * movieTimescale));

  // mvhd
  const mvhdPayload = new Uint8Array(96);
  const mvhdV = new DataView(mvhdPayload.buffer);
  mvhdV.setUint32(8, movieTimescale, false);
  mvhdV.setUint32(12, totalMovieDur, false);
  mvhdV.setUint32(16, 0x00010000, false); // rate 1.0
  mvhdV.setUint16(20, 0x0100, false); // volume 1.0
  mvhdV.setUint32(32, 0x00010000, false); // matrix identity
  mvhdV.setUint32(48, 0x00010000, false);
  mvhdV.setUint32(64, 0x40000000, false);
  mvhdV.setUint32(92, 2, false); // next_track_ID
  const mvhd = makeFullBox('mvhd', 0, 0, mvhdPayload);

  // tkhd
  const tkhdPayload = new Uint8Array(80);
  const tkhdV = new DataView(tkhdPayload.buffer);
  tkhdV.setUint32(8, 1, false); // track_ID
  tkhdV.setUint32(16, totalMovieDur, false);
  tkhdV.setUint32(36, 0x00010000, false);
  tkhdV.setUint32(52, 0x00010000, false);
  tkhdV.setUint32(68, 0x40000000, false);
  tkhdV.setUint32(72, width << 16, false);
  tkhdV.setUint32(76, height << 16, false);
  const tkhd = makeFullBox('tkhd', 0, 3, tkhdPayload);

  // mdhd
  const mdhdPayload = new Uint8Array(20);
  const mdhdV = new DataView(mdhdPayload.buffer);
  mdhdV.setUint32(8, timescale, false);
  mdhdV.setUint32(12, totalMediaDur, false);
  mdhdV.setUint16(16, 0x55c4, false); // 'und'
  const mdhd = makeFullBox('mdhd', 0, 0, mdhdPayload);

  // hdlr
  const hdlrPayload = new Uint8Array(24);
  hdlrPayload.set([0x76, 0x69, 0x64, 0x65], 4); // 'vide'
  const hdlr = makeFullBox('hdlr', 0, 0, hdlrPayload);

  // vmhd
  const vmhd = makeFullBox('vmhd', 0, 1, new Uint8Array(8));

  // dinf -> dref -> url
  const drefUrl = makeFullBox('url ', 0, 1, new Uint8Array(0));
  const drefHead = new Uint8Array(4);
  new DataView(drefHead.buffer).setUint32(0, 1, false);
  const dref = makeFullBox('dref', 0, 0, concatArrays([drefHead, drefUrl]));
  const dinf = makeBox('dinf', dref);

  // stsd -> avc1 -> avcC
  const avcCBox = makeBox('avcC', avcC);
  const avc1Body = new Uint8Array(78);
  const avc1V = new DataView(avc1Body.buffer);
  avc1V.setUint16(6, 1, false); // data_reference_index
  avc1V.setUint16(24, width, false);
  avc1V.setUint16(26, height, false);
  avc1V.setUint32(28, 0x00480000, false);
  avc1V.setUint32(32, 0x00480000, false);
  avc1V.setUint16(40, 1, false); // frame_count
  avc1V.setUint16(74, 0x0018, false);
  avc1V.setInt16(76, -1, false);
  const avc1Box = makeBox('avc1', avc1Body, avcCBox);
  const stsdCount = new Uint8Array(4);
  new DataView(stsdCount.buffer).setUint32(0, 1, false);
  const stsd = makeFullBox('stsd', 0, 0, concatArrays([stsdCount, avc1Box]));

  // stts
  const sttsPayload = new Uint8Array(12);
  const sttsV = new DataView(sttsPayload.buffer);
  sttsV.setUint32(0, 1, false);
  sttsV.setUint32(4, packets.length, false);
  sttsV.setUint32(8, sampleDelta, false);
  const stts = makeFullBox('stts', 0, 0, sttsPayload);

  // stsc (1 sample per chunk for exact stco 1:1 mapping)
  const stscPayload = new Uint8Array(16);
  const stscV = new DataView(stscPayload.buffer);
  stscV.setUint32(0, 1, false);
  stscV.setUint32(4, 1, false);
  stscV.setUint32(8, 1, false);
  stscV.setUint32(12, 1, false);
  const stsc = makeFullBox('stsc', 0, 0, stscPayload);

  // stsz
  const stszPayload = new Uint8Array(8 + packets.length * 4);
  const stszV = new DataView(stszPayload.buffer);
  stszV.setUint32(0, 0, false);
  stszV.setUint32(4, packets.length, false);
  for (let i = 0; i < packets.length; i++) {
    stszV.setUint32(8 + i * 4, packets[i].data.byteLength, false);
  }
  const stsz = makeFullBox('stsz', 0, 0, stszPayload);

  // stco
  const stcoPayload = new Uint8Array(4 + packets.length * 4);
  const stcoV = new DataView(stcoPayload.buffer);
  stcoV.setUint32(0, packets.length, false);
  for (let i = 0; i < packets.length; i++) {
    stcoV.setUint32(4 + i * 4, chunkOffsets[i], false);
  }
  const stco = makeFullBox('stco', 0, 0, stcoPayload);

  // stss
  const keyIndices: number[] = [];
  for (let i = 0; i < packets.length; i++) {
    if (packets[i].isKey) keyIndices.push(i + 1);
  }
  const stssPayload = new Uint8Array(4 + keyIndices.length * 4);
  const stssV = new DataView(stssPayload.buffer);
  stssV.setUint32(0, keyIndices.length, false);
  for (let i = 0; i < keyIndices.length; i++) {
    stssV.setUint32(4 + i * 4, keyIndices[i], false);
  }
  const stss = makeFullBox('stss', 0, 0, stssPayload);

  const stbl = makeBox('stbl', stsd, stts, stsc, stsz, stco, stss);
  const minf = makeBox('minf', vmhd, dinf, stbl);
  const mdia = makeBox('mdia', mdhd, hdlr, minf);
  const trak = makeBox('trak', tkhd, mdia);
  const moov = makeBox('moov', mvhd, trak);

  const out = new Uint8Array(ftyp.byteLength + 8 + mdatDataSize + moov.byteLength);
  let p = 0;
  out.set(ftyp, p);
  p += ftyp.byteLength;
  out.set(mdatHeader, p);
  p += 8;
  for (let i = 0; i < packets.length; i++) {
    out.set(packets[i].data, p);
    p += packets[i].data.byteLength;
  }
  out.set(moov, p);
  return out;
}

function concatArrays(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (let i = 0; i < parts.length; i++) len += parts[i].byteLength;
  const out = new Uint8Array(len);
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].byteLength;
  }
  return out;
}

function ebmlVintSize(val: number): Uint8Array {
  if (val < 0x7f) return new Uint8Array([0x80 | val]);
  if (val < 0x3fff) {
    return new Uint8Array([0x40 | (val >> 8), val & 0xff]);
  }
  if (val < 0x1fffff) {
    return new Uint8Array([0x20 | (val >> 16), (val >> 8) & 0xff, val & 0xff]);
  }
  return new Uint8Array([
    0x10 | ((val >> 24) & 0x0f),
    (val >> 16) & 0xff,
    (val >> 8) & 0xff,
    val & 0xff,
  ]);
}

function ebmlUintBytes(val: number): Uint8Array {
  if (val === 0) return new Uint8Array([0]);
  const arr: number[] = [];
  let n = Math.floor(val);
  while (n > 0) {
    arr.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return new Uint8Array(arr);
}

function ebmlElement(idBytes: number[], payload: Uint8Array): Uint8Array {
  const id = new Uint8Array(idBytes);
  const sz = ebmlVintSize(payload.byteLength);
  return concatArrays([id, sz, payload]);
}

function ebmlString(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0x7f;
  return out;
}

export function muxWebmPackets(
  packets: EncodedPacketRecord[],
  width: number,
  height: number,
  fps: number,
  codecId: 'V_VP9' | 'V_VP8'
): Uint8Array {
  const ebmlHeader = ebmlElement(
    [0x1a, 0x45, 0xdf, 0xa3],
    concatArrays([
      ebmlElement([0x42, 0x86], new Uint8Array([1])), // EBMLVersion
      ebmlElement([0x42, 0xf7], new Uint8Array([1])), // EBMLReadVersion
      ebmlElement([0x42, 0xf2], new Uint8Array([4])), // EBMLMaxIDLength
      ebmlElement([0x42, 0xf3], new Uint8Array([8])), // EBMLMaxSizeLength
      ebmlElement([0x42, 0x82], ebmlString('webm')), // DocType
      ebmlElement([0x42, 0x87], new Uint8Array([4])), // DocTypeVersion
      ebmlElement([0x42, 0x85], new Uint8Array([2])), // DocTypeReadVersion
    ])
  );

  const durationMs = Math.max(1, (packets.length / Math.max(1, fps)) * 1000);
  const durFloat = new Uint8Array(8);
  new DataView(durFloat.buffer).setFloat64(0, durationMs, false);

  const info = ebmlElement(
    [0x15, 0x49, 0xa9, 0x66],
    concatArrays([
      ebmlElement([0x2a, 0xd7, 0xb1], ebmlUintBytes(1000000)), // TimecodeScale 1ms
      ebmlElement([0x4d, 0x80], ebmlString('DitherForge')), // MuxingApp
      ebmlElement([0x57, 0x41], ebmlString('DitherForge')), // WritingApp
      ebmlElement([0x44, 0x89], durFloat), // Duration
    ])
  );

  const videoElem = ebmlElement(
    [0xe0],
    concatArrays([
      ebmlElement([0xb0], ebmlUintBytes(width)),
      ebmlElement([0xba], ebmlUintBytes(height)),
      ebmlElement([0x54, 0xb0], ebmlUintBytes(width)),
      ebmlElement([0x54, 0xba], ebmlUintBytes(height)),
    ])
  );

  const trackEntry = ebmlElement(
    [0xae],
    concatArrays([
      ebmlElement([0xd7], new Uint8Array([1])), // TrackNumber
      ebmlElement([0x73, 0xc5], new Uint8Array([1])), // TrackUID
      ebmlElement([0x83], new Uint8Array([1])), // TrackType (video)
      ebmlElement([0x9c], new Uint8Array([0])), // FlagLacing = 0
      ebmlElement([0x86], ebmlString(codecId)), // CodecID
      videoElem,
    ])
  );
  const tracks = ebmlElement([0x16, 0x54, 0xae, 0x6b], trackEntry);

  const clusters: Uint8Array[] = [];
  let clusterBlocks: Uint8Array[] = [];
  let clusterStartMs = 0;

  const flushCluster = () => {
    if (clusterBlocks.length === 0) return;
    clusters.push(
      ebmlElement(
        [0x1f, 0x43, 0xb6, 0x75],
        concatArrays([ebmlElement([0xe7], ebmlUintBytes(clusterStartMs)), ...clusterBlocks])
      )
    );
    clusterBlocks = [];
  };

  for (let i = 0; i < packets.length; i++) {
    const pkt = packets[i];
    const pktMs = Math.max(0, Math.round(pkt.timestampUs / 1000));
    if (
      clusterBlocks.length === 0 ||
      (pkt.isKey && pktMs - clusterStartMs >= 2000) ||
      pktMs - clusterStartMs > 30000
    ) {
      flushCluster();
      clusterStartMs = pktMs;
    }

    const relMs = Math.max(-32768, Math.min(32767, pktMs - clusterStartMs));
    const blockHeader = new Uint8Array(4);
    blockHeader[0] = 0x81; // VINT track 1
    new DataView(blockHeader.buffer).setInt16(1, relMs, false);
    blockHeader[3] = pkt.isKey ? 0x80 : 0x00;
    const simpleBlock = ebmlElement(
      [0xa3],
      concatArrays([blockHeader, pkt.data])
    );
    clusterBlocks.push(simpleBlock);
  }
  flushCluster();

  const segment = ebmlElement(
    [0x18, 0x53, 0x80, 0x67],
    concatArrays([info, tracks, ...clusters])
  );

  return concatArrays([ebmlHeader, segment]);
}

export interface WebCodecsEncodeSession {
  width: number;
  height: number;
  encW: number;
  encH: number;
  format: VideoContainerFormat;
  fps: number;
  encodeFrame: (rgbaPixels: Uint8ClampedArray | Uint8Array, frameIndex: number, isKeyFrame: boolean) => Promise<void>;
  finish: () => Promise<Blob>;
  abort: () => void;
}

export async function createWebCodecsEncodeSession(
  format: VideoContainerFormat,
  width: number,
  height: number,
  fps: number
): Promise<WebCodecsEncodeSession | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  // H.264 requires even coded dimensions; pad odd edges cleanly when needed.
  const encW = format === 'webm' ? width : (width + 1) & ~1;
  const encH = format === 'webm' ? height : (height + 1) & ~1;
  const targetFps = Math.max(1, Math.min(60, Math.round(fps || 30)));
  const bitrate = Math.min(
    25_000_000,
    Math.max(1_500_000, Math.round(encW * encH * targetFps * 0.22))
  );

  const candidates =
    format === 'webm'
      ? ['vp09.00.10.08', 'vp8']
      : ['avc1.4d002a', 'avc1.64002a', 'avc1.42002a', 'avc1.42E01E'];

  let chosenCodec: string | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const codec = candidates[i];
    try {
      const cfg: VideoEncoderConfig = {
        codec,
        width: encW,
        height: encH,
        bitrate,
        framerate: targetFps,
        ...(format !== 'webm' ? { avc: { format: 'avc' } } : {}),
      };
      const sup = await VideoEncoder.isConfigSupported(cfg);
      if (sup.supported) {
        chosenCodec = codec;
        break;
      }
    } catch {}
  }

  if (!chosenCodec) return null;

  const packets: EncodedPacketRecord[] = [];
  let avcDescription: Uint8Array | null = null;
  let encoderError: Error | null = null;
  let aborted = false;

  const encoder = new VideoEncoder({
    output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => {
      if (aborted) return;
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      if (!avcDescription && meta?.decoderConfig?.description) {
        const desc = meta.decoderConfig.description;
        avcDescription =
          'buffer' in desc
            ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength).slice()
            : new Uint8Array(desc).slice();
      }
      packets.push({
        data: buf,
        timestampUs: chunk.timestamp,
        durationUs: chunk.duration ?? Math.round(1_000_000 / targetFps),
        isKey: chunk.type === 'key',
      });
    },
    error: (err: DOMException) => {
      encoderError = new Error(err?.message || 'WebCodecs VideoEncoder failed');
    },
  });

  encoder.configure({
    codec: chosenCodec,
    width: encW,
    height: encH,
    bitrate,
    framerate: targetFps,
    ...(format !== 'webm' ? { avc: { format: 'avc' } } : {}),
  });

  let padScratch: Uint8ClampedArray | null = null;
  const needsPad = encW !== width || encH !== height;
  if (needsPad) {
    padScratch = new Uint8ClampedArray(encW * encH * 4);
  }

  return {
    width,
    height,
    encW,
    encH,
    format,
    fps: targetFps,
    encodeFrame: async (rgbaPixels, frameIndex, isKeyFrame) => {
      if (aborted) throw createAbortError();
      if (encoderError) throw encoderError;

      while (encoder.encodeQueueSize > 6) {
        await new Promise<void>((res) => setTimeout(res, 1));
        if (aborted) throw createAbortError();
        if (encoderError) throw encoderError;
      }

      let srcView: Uint8Array | Uint8ClampedArray = rgbaPixels;
      if (needsPad && padScratch) {
        const srcRowBytes = width * 4;
        const dstRowBytes = encW * 4;
        for (let y = 0; y < height; y++) {
          const sOff = y * srcRowBytes;
          const dOff = y * dstRowBytes;
          padScratch.set(rgbaPixels.subarray(sOff, sOff + srcRowBytes), dOff);
          if (encW > width) {
            const pOff = sOff + srcRowBytes - 4;
            padScratch[dOff + srcRowBytes] = rgbaPixels[pOff];
            padScratch[dOff + srcRowBytes + 1] = rgbaPixels[pOff + 1];
            padScratch[dOff + srcRowBytes + 2] = rgbaPixels[pOff + 2];
            padScratch[dOff + srcRowBytes + 3] = rgbaPixels[pOff + 3];
          }
        }
        if (encH > height) {
          const lastSrcRow = (height - 1) * dstRowBytes;
          padScratch.set(
            padScratch.subarray(lastSrcRow, lastSrcRow + dstRowBytes),
            height * dstRowBytes
          );
        }
        srcView = padScratch;
      }

      const timestampUs = Math.round((frameIndex * 1_000_000) / targetFps);
      const durationUs = Math.round(1_000_000 / targetFps);
      const frame = new VideoFrame(srcView, {
        format: 'RGBA',
        codedWidth: encW,
        codedHeight: encH,
        timestamp: timestampUs,
        duration: durationUs,
      });

      try {
        encoder.encode(frame, { keyFrame: isKeyFrame });
      } finally {
        frame.close();
      }
    },
    finish: async () => {
      if (aborted) throw createAbortError();
      await encoder.flush();
      if (encoderError) throw encoderError;
      try {
        encoder.close();
      } catch {}

      if (format === 'webm') {
        const codecId = chosenCodec!.startsWith('vp09') ? 'V_VP9' : 'V_VP8';
        const webmBytes = muxWebmPackets(packets, encW, encH, targetFps, codecId);
        return new Blob([webmBytes as unknown as BlobPart], { type: 'video/webm' });
      }

      if (!avcDescription || avcDescription.byteLength === 0) {
        throw new Error('WebCodecs encoder did not provide AVC decoder configuration');
      }
      const mp4Bytes = muxMp4Packets(
        packets,
        avcDescription,
        encW,
        encH,
        targetFps,
        format
      );
      const mime = format === 'mov' ? 'video/quicktime' : 'video/mp4';
      return new Blob([mp4Bytes as unknown as BlobPart], { type: mime });
    },
    abort: () => {
      aborted = true;
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {}
    },
  };
}
