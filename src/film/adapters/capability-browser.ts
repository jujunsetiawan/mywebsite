import type { CapabilityHints } from '../core/capability.ts';
import type { MediaChunk } from '../core/manifest-types.ts';

export function browserCapabilityHints(view: Window): CapabilityHints {
  const device = view.navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return { deviceMemory: device.deviceMemory, saveData: device.connection?.saveData, userAgent: device.userAgent };
}

export function compactLayoutQuery(view: Window): MediaQueryList | undefined {
  try { return view.matchMedia('(max-width: 320px), (max-height: 480px)'); } catch { return undefined; }
}

async function readPackedBytes(response: Response, size: number): Promise<ArrayBuffer | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return offset === size ? bytes.buffer : null;
      if (offset + value.length > size) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally { reader.releaseLock(); }
}

export function runCapabilityBenchmark(
  chunk: MediaChunk | undefined, version: string, deadlineMs: number,
  fetcher: typeof fetch, createWorker: () => Worker, lifetime?: AbortSignal,
): Promise<number | null> {
  if (lifetime?.aborted || !chunk || chunk.url !== `${version}/bench/16x9/720/chunk-0000.bin` || !chunk.slices.length) return Promise.resolve(null);
  let end = 0;
  for (const { offset, length } of chunk.slices) {
    if (offset !== end || !Number.isSafeInteger(length) || length <= 0) return Promise.resolve(null);
    end += length;
  }
  if (end !== chunk.totalBytes) return Promise.resolve(null);
  return new Promise(resolve => {
    const controller = new AbortController();
    const until = performance.now() + deadlineMs;
    let worker: Worker | undefined;
    let done = false;
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, deadlineMs);
    function finish(value: number | null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lifetime?.removeEventListener('abort', cancel);
      controller.abort();
      worker?.terminate();
      resolve(performance.now() < until ? value : null);
    }
    lifetime?.addEventListener('abort', cancel, { once: true });
    void (async () => {
      const response = await fetcher(`/media/${chunk.url}`, { signal: controller.signal });
      if (done || !response.ok) return cancel();
      const bytes = await readPackedBytes(response, chunk.totalBytes);
      if (done || performance.now() >= until || !bytes) return cancel();
      worker = createWorker();
      worker.onmessage = ({ data }) => finish(data?.kind === 'benchmark' && Number.isFinite(data.meanMs) && data.meanMs >= 0 ? data.meanMs : null);
      worker.onerror = cancel;
      worker.onmessageerror = cancel;
      worker.postMessage({ kind: 'benchmark', bytes, slices: chunk.slices }, [bytes]);
    })().catch(cancel);
  });
}
