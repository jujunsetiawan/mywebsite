import { expect, it, vi } from 'vitest';
import * as adapter from '../../src/film/adapters/capability-browser.ts';

const chunk = { url: 'v1/bench/16x9/720/chunk-0000.bin', totalBytes: 4, slices: [{ offset: 0, length: 2 }, { offset: 2, length: 2 }] };

it('aborts a stalled fetch without starting a worker', async () => {
  vi.useFakeTimers();
  try {
    let signal: AbortSignal | null | undefined;
    const result = adapter.runCapabilityBenchmark(chunk, 'v1', 25, (_, opts) => {
      signal = opts?.signal;
      return new Promise(() => {});
    }, () => { throw new Error('must not start worker'); });
    await vi.advanceTimersByTimeAsync(25);
    expect(await result).toBeNull();
    expect(signal?.aborted).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('rejects a truncated packed response without decoding', async () => {
  const worker = vi.fn(() => { throw new Error('must not start worker'); });
  const result = await adapter.runCapabilityBenchmark(chunk, 'v1', 250, async () => new Response(new Uint8Array(3)), worker);
  expect(result).toBeNull();
  expect(worker).not.toHaveBeenCalled();
});

it('cancels a response stream as soon as it exceeds the declared size', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(new Uint8Array(5)); }, cancel });
  const worker = vi.fn(() => { throw new Error('must not start worker'); });
  expect(await adapter.runCapabilityBenchmark(chunk, 'v1', 250, async () => new Response(body), worker)).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
  expect(worker).not.toHaveBeenCalled();
});

it.each(['deadline', 'lifetime'])('terminates a started worker once on %s and ignores a late response', async reason => {
  vi.useFakeTimers();
  try {
    const lifetime = new AbortController();
    const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: undefined as ((event: MessageEvent) => void) | undefined };
    const result = adapter.runCapabilityBenchmark(chunk, 'v1', 100, async () => new Response(new Uint8Array(4)), () => worker as unknown as Worker, lifetime.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.postMessage).toHaveBeenCalledOnce();
    if (reason === 'lifetime') lifetime.abort();
    else await vi.advanceTimersByTimeAsync(100);
    worker.onmessage?.(new MessageEvent('message', { data: { kind: 'benchmark', meanMs: 0 } }));
    expect(await result).toBeNull();
    expect(worker.terminate).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});
