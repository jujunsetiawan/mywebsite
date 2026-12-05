type DecodeJob = { kind?: never; id: number; bytes: ArrayBuffer; type?: 'image/avif' | 'image/png' };
type BenchmarkJob = { kind: 'benchmark'; bytes: ArrayBuffer; slices: { offset: number; length: number }[] };

async function benchmark({ bytes, slices }: BenchmarkJob): Promise<number> {
  const context = new OffscreenCanvas(1280, 720).getContext('2d');
  if (!context || !slices.length) throw new Error('Benchmark unavailable');
  let elapsed = 0;
  for (const { offset, length } of slices) {
    const start = performance.now();
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes, offset, length)], { type: 'image/avif' }));
    try {
      if (bitmap.width !== 1280 || bitmap.height !== 720) throw new Error('Unexpected benchmark frame dimensions');
      context.drawImage(bitmap, 0, 0, 1280, 720);
      // Flush deferred 2D work before taking the sample.
      context.getImageData(0, 0, 1, 1);
      elapsed += performance.now() - start;
    } finally { bitmap.close(); }
  }
  return elapsed / slices.length;
}

self.onmessage = async (event: MessageEvent<DecodeJob | BenchmarkJob>) => {
  if (event.data.kind === 'benchmark') {
    try { self.postMessage({ kind: 'benchmark', meanMs: await benchmark(event.data) }); }
    catch { self.postMessage({ kind: 'benchmark', meanMs: null }); }
    return;
  }
  const { id, bytes, type = 'image/avif' } = event.data;
  if (typeof createImageBitmap !== 'function') { self.postMessage({ id, fatal: true }); return; }
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    self.postMessage({ id, bitmap }, { transfer: [bitmap] });
  } catch { self.postMessage({ id }); }
};
