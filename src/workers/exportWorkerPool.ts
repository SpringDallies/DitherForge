import { ditherWorkerClient } from './ditherWorkerClient';
import type { WorkerDitherRequest, WorkerDitherResponse } from './dither.worker';
import {
  ASCII_RENDER_EFFECT_ID,
  effectParamsToAsciiSettings,
} from '../effects/texture/asciiRender';
import {
  MainThreadAtlasSyncTracker,
  buildAtlasForAsciiSettings,
  type SerializedGlyphAtlas,
} from '../ascii/workerAtlasSync';

export type ExportProgressPhase = 'decoding' | 'dithering' | 'encoding';

export interface ExportProgressInfo {
  phase: ExportProgressPhase;
  currentFrame: number;
  totalFrames: number;
  percent: number;
}

interface PendingJob {
  resolve: (res: WorkerDitherResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkerSlot {
  worker: Worker;
  atlasTracker: MainThreadAtlasSyncTracker;
  pending: Map<number, PendingJob>;
  inFlight: number;
}

function createAbortError(message = 'Export cancelled'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function getHardwareConcurrencyCap(maxWorkers = 6): number {
  const hw =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 4;
  return Math.max(1, Math.min(maxWorkers, hw));
}

export class ExportWorkerPool {
  private slots: WorkerSlot[] = [];
  private maxSize: number;
  private nextRequestId = 1;
  private workersDisabled = false;
  private disposed = false;
  private timeoutMs: number;

  constructor(maxWorkers = 6, timeoutMs = 45000) {
    this.maxSize = getHardwareConcurrencyCap(maxWorkers);
    this.timeoutMs = timeoutMs;
    if (typeof Worker === 'undefined') {
      this.workersDisabled = true;
    }
  }

  public get size(): number {
    return this.slots.length;
  }

  public get maxConcurrency(): number {
    return this.workersDisabled ? 1 : this.maxSize;
  }

  private createSlot(): WorkerSlot | null {
    if (this.workersDisabled || this.disposed) return null;
    try {
      const worker = new Worker(new URL('./dither.worker.ts', import.meta.url), {
        type: 'module',
      });
      const slot: WorkerSlot = {
        worker,
        atlasTracker: new MainThreadAtlasSyncTracker(),
        pending: new Map(),
        inFlight: 0,
      };

      worker.onmessage = (e: MessageEvent<WorkerDitherResponse>) => {
        const res = e.data;
        if (!res) return;
        const job = slot.pending.get(res.requestId);
        if (!job) return;
        slot.pending.delete(res.requestId);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        clearTimeout(job.timer);
        if (res.success || res.atlasResyncRequired) {
          job.resolve(res);
        } else {
          job.reject(new Error(res.error || 'Worker frame processing failed'));
        }
      };

      worker.onerror = (err: ErrorEvent) => {
        const msg = err.message || 'Dither worker encountered a fatal error';
        for (const [, job] of slot.pending.entries()) {
          clearTimeout(job.timer);
          job.reject(new Error(msg));
        }
        slot.pending.clear();
        slot.inFlight = 0;
        slot.atlasTracker.reset();
      };

      this.slots.push(slot);
      return slot;
    } catch {
      this.workersDisabled = true;
      return null;
    }
  }

  private pickSlot(pinFirstSlot: boolean): WorkerSlot | null {
    if (this.workersDisabled || this.disposed) return null;

    if (pinFirstSlot) {
      if (this.slots.length === 0) return this.createSlot();
      return this.slots[0];
    }

    // Prefer an idle already-spawned worker first
    let best: WorkerSlot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.inFlight === 0) {
        return s;
      }
      if (!best || s.inFlight < best.inFlight) {
        best = s;
      }
    }

    // Spawn additional workers up to pool capacity when all existing slots are busy
    if (this.slots.length < this.maxSize) {
      const spawned = this.createSlot();
      if (spawned) return spawned;
    }

    return best;
  }

  private prepareSlotAtlases(
    slot: WorkerSlot,
    request: Omit<WorkerDitherRequest, 'requestId'>
  ): {
    dedicatedAtlasKey?: string;
    effectAtlasKeys: Record<string, string>;
    atlasSyncPayloads: SerializedGlyphAtlas[];
    transferables: ArrayBuffer[];
  } {
    const atlasSyncPayloads: SerializedGlyphAtlas[] = [];
    const transferables: ArrayBuffer[] = [];
    const effectAtlasKeys: Record<string, string> = {};
    let dedicatedAtlasKey: string | undefined;

    if (request.renderMode === 'ascii' && request.asciiSettings) {
      const atlas = buildAtlasForAsciiSettings(
        request.asciiSettings,
        request.width,
        request.height,
        request.customCharsets
      );
      dedicatedAtlasKey = atlas.key;
      const synced = slot.atlasTracker.syncIfNeeded(atlas);
      if (synced.payload) {
        atlasSyncPayloads.push(synced.payload);
        transferables.push(...synced.transferables);
      }
    }

    if (Array.isArray(request.effects)) {
      for (let i = 0; i < request.effects.length; i++) {
        const eff = request.effects[i];
        if (!eff || !eff.enabled) continue;
        const effType = eff.type || eff.id;
        if (effType !== ASCII_RENDER_EFFECT_ID && effType !== 'asciiRender') continue;
        const effSettings = effectParamsToAsciiSettings(eff.params);
        const effAtlas = buildAtlasForAsciiSettings(
          effSettings,
          request.width,
          request.height,
          request.customCharsets
        );
        const keyId = eff.id || ASCII_RENDER_EFFECT_ID;
        effectAtlasKeys[keyId] = effAtlas.key;
        const synced = slot.atlasTracker.syncIfNeeded(effAtlas);
        if (synced.payload) {
          atlasSyncPayloads.push(synced.payload);
          transferables.push(...synced.transferables);
        }
      }
    }

    return {
      dedicatedAtlasKey,
      effectAtlasKeys,
      atlasSyncPayloads,
      transferables,
    };
  }

  public async processFrame(
    request: Omit<WorkerDitherRequest, 'requestId'>,
    options: { signal?: AbortSignal; pinToSingleWorker?: boolean } = {}
  ): Promise<WorkerDitherResponse> {
    if (this.disposed || options.signal?.aborted) {
      throw createAbortError();
    }

    const slot = this.pickSlot(Boolean(options.pinToSingleWorker));
    if (!slot) {
      // Node.js / restricted sandbox fallback
      return ditherWorkerClient.execute(request);
    }

    return this.dispatchOnSlot(slot, request, options.signal, 0);
  }

  private async dispatchOnSlot(
    slot: WorkerSlot,
    request: Omit<WorkerDitherRequest, 'requestId'>,
    signal: AbortSignal | undefined,
    retryCount: number
  ): Promise<WorkerDitherResponse> {
    if (this.disposed || signal?.aborted) {
      throw createAbortError();
    }

    const requestId = this.nextRequestId++;
    const prepared = this.prepareSlotAtlases(slot, request);
    const hasEffectKeys = Object.keys(prepared.effectAtlasKeys).length > 0;

    const fullReq: WorkerDitherRequest = {
      ...request,
      requestId,
      ...(retryCount > 0 ? { isAtlasRetry: true } : {}),
      ...(prepared.dedicatedAtlasKey ? { dedicatedAtlasKey: prepared.dedicatedAtlasKey } : {}),
      ...(prepared.atlasSyncPayloads.length > 0
        ? { atlasSyncPayloads: prepared.atlasSyncPayloads }
        : {}),
      ...(hasEffectKeys ? { effectAtlasKeys: prepared.effectAtlasKeys } : {}),
    };

    const transferList: ArrayBuffer[] = [fullReq.buffer, ...prepared.transferables];

    const res = await new Promise<WorkerDitherResponse>((resolve, reject) => {
      if (signal?.aborted || this.disposed) {
        reject(createAbortError());
        return;
      }

      const onAbort = () => {
        if (slot.pending.has(requestId)) {
          slot.pending.delete(requestId);
          slot.inFlight = Math.max(0, slot.inFlight - 1);
        }
        clearTimeout(timer);
        this.dispose();
        reject(createAbortError());
      };

      const cleanupAbort = () => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const timer = setTimeout(() => {
        cleanupAbort();
        if (slot.pending.has(requestId)) {
          slot.pending.delete(requestId);
          slot.inFlight = Math.max(0, slot.inFlight - 1);
          reject(new Error(`Export worker job #${requestId} timed out`));
        }
      }, this.timeoutMs);

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      slot.inFlight++;
      slot.pending.set(requestId, {
        resolve: (val) => {
          cleanupAbort();
          resolve(val);
        },
        reject: (err) => {
          cleanupAbort();
          reject(err);
        },
        timer,
      });

      try {
        slot.worker.postMessage(fullReq, transferList);
      } catch (err) {
        cleanupAbort();
        clearTimeout(timer);
        slot.pending.delete(requestId);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    if (res.atlasResyncRequired) {
      const missing = Array.isArray(res.missingAtlasKeys) ? res.missingAtlasKeys : [];
      if (missing.length > 0) {
        slot.atlasTracker.invalidateKeys(missing);
      } else {
        slot.atlasTracker.reset();
      }
      if (retryCount < 1 && res.buffer) {
        return this.dispatchOnSlot(
          slot,
          { ...request, buffer: res.buffer },
          signal,
          retryCount + 1
        );
      }
      throw new Error('Export worker ASCII atlas resync failed');
    }

    return res;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      for (const [, job] of slot.pending.entries()) {
        clearTimeout(job.timer);
        job.reject(createAbortError());
      }
      slot.pending.clear();
      slot.inFlight = 0;
      try {
        slot.worker.terminate();
      } catch {}
    }
    this.slots = [];
  }
}

export function createExportWorkerPool(maxWorkers = 6, frameCountHint = 6): ExportWorkerPool {
  const effectiveMax = Math.max(1, Math.min(maxWorkers, frameCountHint));
  return new ExportWorkerPool(effectiveMax);
}
