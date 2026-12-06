import { GifEncoder, type GifFrameOptions } from '../utils/gifEncoder';

export type GifWorkerRequest =
  | {
      type: 'init';
      width: number;
      height: number;
      loopCount?: number;
      globalPalette?: number[][];
    }
  | {
      type: 'addFrame';
      frameIndex: number;
      totalFrames: number;
      buffer: ArrayBuffer;
      options?: GifFrameOptions;
    }
  | {
      type: 'finish';
    }
  | {
      type: 'abort';
    };

export type GifWorkerResponse =
  | { type: 'ready' }
  | {
      type: 'progress';
      phase: 'encoding';
      currentFrame: number;
      totalFrames: number;
      percent: number;
    }
  | {
      type: 'done';
      buffer: ArrayBuffer;
    }
  | {
      type: 'error';
      error: string;
    };

let encoder: GifEncoder | null = null;
let lastProgressEmitMs = 0;

self.onmessage = (e: MessageEvent<GifWorkerRequest>) => {
  const msg = e.data;
  if (!msg) return;

  try {
    switch (msg.type) {
      case 'init': {
        encoder = new GifEncoder(
          msg.width,
          msg.height,
          msg.loopCount ?? 0,
          msg.globalPalette
        );
        lastProgressEmitMs = 0;
        const readyMsg: GifWorkerResponse = { type: 'ready' };
        (self as any).postMessage(readyMsg);
        break;
      }

      case 'addFrame': {
        if (!encoder) {
          throw new Error('GIF worker received addFrame before init');
        }
        const rgba = new Uint8ClampedArray(msg.buffer);
        encoder.addFrame(rgba, msg.options || {});

        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const doneCount = msg.frameIndex + 1;
        const total = Math.max(1, msg.totalFrames);
        if (now - lastProgressEmitMs >= 66 || doneCount >= total) {
          lastProgressEmitMs = now;
          const progMsg: GifWorkerResponse = {
            type: 'progress',
            phase: 'encoding',
            currentFrame: doneCount,
            totalFrames: total,
            percent: Math.min(1, doneCount / total),
          };
          (self as any).postMessage(progMsg);
        }
        break;
      }

      case 'finish': {
        if (!encoder) {
          throw new Error('GIF worker received finish before init');
        }
        const bytes = encoder.finish();
        encoder = null;
        const outBuf: ArrayBuffer =
          bytes.buffer instanceof ArrayBuffer &&
          bytes.byteOffset === 0 &&
          bytes.byteLength === bytes.buffer.byteLength
            ? bytes.buffer
            : (bytes.slice().buffer as ArrayBuffer);
        const doneMsg: GifWorkerResponse = {
          type: 'done',
          buffer: outBuf,
        };
        (self as any).postMessage(doneMsg, [outBuf]);
        break;
      }

      case 'abort': {
        encoder = null;
        if (typeof (self as any).close === 'function') {
          (self as any).close();
        }
        break;
      }
    }
  } catch (err) {
    const errMsg: GifWorkerResponse = {
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
    (self as any).postMessage(errMsg);
  }
};
