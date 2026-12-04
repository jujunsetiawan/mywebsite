import { expect, it, vi } from 'vitest';
import { createDecoder } from '../../src/film/adapters/media-decoder.ts';

it('rejects only the malformed PNG and still decodes the pending AVIF in the worker', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  const main = vi.fn(async () => bitmap);
  const decoder = createDecoder(() => worker, main);
  const png = decoder.decode(new ArrayBuffer(0), 'image/png');
  const avif = decoder.decode(new ArrayBuffer(0));
  worker.onmessage!({ data: { id: 1 } } as MessageEvent);
  worker.onmessage!({ data: { id: 2, bitmap } } as MessageEvent);
  await expect(png).rejects.toThrow();
  expect(await avif).toBe(bitmap);
  expect(main).not.toHaveBeenCalled();
  expect(decoder.path()).toBe('worker');
  decoder.destroy();
});

it('retries pending work on the main thread if the worker fails', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null } as unknown as Worker;
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  const main = vi.fn(async () => bitmap);
  const decoder = createDecoder(() => worker, main);
  const pending = decoder.decode(new Uint8Array([1, 2]).buffer);
  worker.onerror!(new Event('error') as ErrorEvent);
  expect(await pending).toBe(bitmap);
  expect(main).toHaveBeenCalledOnce();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(decoder.path()).toBe('main');
  decoder.destroy();
});

it('falls back when the worker cannot decode a frame', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null } as unknown as Worker;
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  const decoder = createDecoder(() => worker, async () => bitmap);
  const pending = decoder.decode(new Uint8Array([1, 2]).buffer);
  worker.onmessage!({ data: { id: 1 } } as MessageEvent);
  expect(await pending).toBe(bitmap);
  expect(decoder.path()).toBe('main');
  decoder.destroy();
});
