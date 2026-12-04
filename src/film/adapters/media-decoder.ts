type Reply = { id: number; bitmap?: ImageBitmap; fatal?: boolean };

/** Keeps encoded bytes until a worker responds, allowing recovery after a crash. */
type ImageType = 'image/avif' | 'image/png';
export function createDecoder(makeWorker: () => Worker, main: (bytes: ArrayBuffer, type: ImageType) => Promise<ImageBitmap>) {
  let worker: Worker | null = null;
  let disposed = false, nextId = 0;
  const timings: number[] = [];
  const pending = new Map<number, { bytes: ArrayBuffer; type: ImageType; resolve: (bitmap: ImageBitmap) => void; reject: (error: Error) => void }>();
  const fallback = () => {
    worker?.terminate(); worker = null;
    const jobs = [...pending.values()]; pending.clear();
    for (const job of jobs) main(job.bytes, job.type).then(job.resolve, job.reject);
  };
  try {
    worker = makeWorker();
    worker.onmessage = (event: MessageEvent<Reply>) => {
      const job = pending.get(event.data.id);
      if (!job) { event.data.bitmap?.close(); return; }
      if (event.data.fatal || (!event.data.bitmap && job.type === 'image/avif')) { fallback(); return; }
      pending.delete(event.data.id);
      if (event.data.bitmap) job.resolve(event.data.bitmap);
      else job.reject(new Error('PNG decode failed'));
    };
    worker.onerror = event => { event.preventDefault(); fallback(); };
    worker.onmessageerror = fallback;
  } catch { worker = null; }
  return {
    path: () => worker ? 'worker' : 'main',
    samples: () => timings.slice(),
    decode(bytes: ArrayBuffer, type: ImageType = 'image/avif'): Promise<ImageBitmap> {
      if (disposed) return Promise.reject(new Error('Decoder disposed'));
      const start = performance.now();
      const timed = (result: Promise<ImageBitmap>) => result.then(bitmap => {
        timings.push(performance.now() - start); if (timings.length > 300) timings.shift(); return bitmap;
      });
      if (!worker) return timed(main(bytes, type));
      const id = ++nextId;
      return timed(new Promise((resolve, reject) => {
        pending.set(id, { bytes, type, resolve, reject });
        try { worker!.postMessage({ id, bytes, type }); } catch { fallback(); }
      }));
    },
    destroy() {
      disposed = true; worker?.terminate(); worker = null;
      for (const job of pending.values()) job.reject(new Error('Decoder disposed'));
      pending.clear();
    },
  };
}
