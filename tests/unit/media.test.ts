import { describe, expect, it, vi } from 'vitest';
import { createMediaPlayer } from '../../src/film/adapters/media.ts';

const shot = {
  id: 'one', act: 'I', frameCount: 2, authoringFps: 24, chunkSize: 72, chunkCount: 1,
  urlPattern: '<media-base>/<mediaVersion>/<shot-id>/<aspect>/<tier>/chunk-NNNN.bin',
  aspects: [{ aspect: '16x9', frameCount: 2, tiers: [{ tier: '540', width: 2, height: 1, totalBytes: 4, chunkBytes: [4] }] }],
  plates: { '16x9': 'v1/one/plate.avif', '9x16': 'v1/one/p.avif' }, liteLayers: {}, flashMarkers: [],
} as any;
const quad = [[0, 0], [1, 0], [1, 1], [0, 1]];
const data = { schemaVersion: 1, mediaVersion: 'v1', act: 'I', aspect: '16x9', shots: [{ id: 'one', frameCount: 2, frames: [
  { index: 0, quad, slices: [{ tier: '540', chunk: 0, offset: 0, length: 2 }] },
  { index: 1, quad: null, slices: [{ tier: '540', chunk: 0, offset: 2, length: 2 }] },
] }] };
const target = (frame: number) => ({ shot, frame });

describe('media player', () => {
  it('retries invalid metadata on the next request, then stops after two failures', async () => {
    let metadataRequests = 0;
    const fetcher = async (url: string) => {
      if (!url.endsWith('.json')) return new Response(new Uint8Array([1, 2, 3, 4]));
      metadataRequests++;
      return new Response(JSON.stringify(metadataRequests === 1 ? { ...data, mediaVersion: 'wrong' } : data));
    };
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap) });
    expect(await player.request(target(0))).toBeNull();
    expect(await player.request(target(0))).not.toBeNull();
    expect(metadataRequests).toBe(2);
    player.destroy();
  });

  it('counts concurrent invalid chunk results only once toward retry limit', async () => {
    let count = 0;
    const fetcher = async (url: string) => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array(++count === 1 ? [1] : [1, 2, 3, 4]));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 24, fetcher, decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap) });
    await Promise.all([player.request(target(0)), player.request(target(0))]);
    expect(await player.request(target(0))).not.toBeNull();
    expect(count).toBe(2);
    player.destroy();
  });

  it('keeps the last ready bitmap on a missing chunk and stops after one retry', async () => {
    const next = { ...shot, id: 'two' };
    const metadata = { ...data, shots: [data.shots[0], { ...data.shots[0], id: 'two' }] };
    let failures = 0;
    const fetcher = async (url: string) => url.endsWith('.json') ? new Response(JSON.stringify(metadata)) : url.includes('/two/') ? (failures++, new Response('', { status: 404 })) : new Response(new Uint8Array([1, 2, 3, 4]));
    const close = vi.fn();
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode: async () => ({ width: 2, height: 1, close } as unknown as ImageBitmap) });
    const ready = await player.request(target(0));
    expect(ready).not.toBeNull();
    expect(await player.request({ shot: next, frame: 0 })).toBeNull();
    expect(await player.request({ shot: next, frame: 0 })).toBeNull();
    expect(await player.request({ shot: next, frame: 0 })).toBeNull();
    expect(failures).toBe(2);
    expect(close).not.toHaveBeenCalled();
    expect(await player.request(target(0))).toBe(ready);
    player.destroy();
    expect(close).toHaveBeenCalledOnce();
  });
  it('preloads whole chunks and plates once and shares them with frame requests', async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array([1, 2, 3, 4])));
    const decode = async () => ({ width: 2, height: 1, close() {} } as ImageBitmap);
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode });
    await player.preload({ shots: ['one'], chunks: [{ shot: 'one', chunk: 0 }], plates: ['v1/one/plate.avif'] }, [shot]);
    expect(await player.request(target(0))).not.toBeNull();
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(['/media/v1/frames/I.16x9.json', '/media/v1/one/16x9/540/chunk-0000.bin', '/media/v1/one/plate.avif'].sort());
    player.destroy();
  });
  it('fetches metadata for planned acts but only chunks selected by the window', async () => {
    const long = { ...shot, frameCount: 216, chunkCount: 3, aspects: [{ aspect: '16x9', tiers: [{ tier: '540', width: 2, height: 1, chunkBytes: [4, 4, 4] }] }] };
    const next = { ...long, id: 'next', act: 'II' };
    const fetcher = vi.fn(async (url: string) => url.endsWith('.json') ? new Response('{}') : new Response(new Uint8Array([1, 2, 3, 4])));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap) });
    await player.preload({ shots: ['one', 'next'], chunks: [{ shot: 'one', chunk: 1 }], plates: ['v1/one/plate.avif'] }, [long, next]);
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([
      '/media/v1/frames/I.16x9.json', '/media/v1/frames/II.16x9.json',
      '/media/v1/one/16x9/540/chunk-0001.bin', '/media/v1/one/plate.avif',
    ].sort());
    player.destroy();
  });
  it('fetches pinned frame metadata and deduplicated chunks and retains the matching quad', async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith('.json')
      ? new Response(JSON.stringify(data)) : new Response(new Uint8Array([1, 2, 3, 4])));
    const decode = vi.fn(async (bytes: ArrayBuffer) => ({ width: 2, height: 1, value: [...new Uint8Array(bytes)], close: vi.fn() } as unknown as ImageBitmap));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode });
    const first = await player.request(target(0));
    const second = await player.request(target(1));
    expect(first?.quad).toEqual(quad);
    expect(second?.quad).toBeNull();
    expect((second?.bitmap as any).value).toEqual([3, 4]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/media/v1/frames/I.16x9.json', '/media/v1/one/16x9/540/chunk-0000.bin']);
    player.destroy();
  });

  it('rejects invalid slices and retries a failed chunk only on the next request', async () => {
    let attempts = 0;
    const fetcher = vi.fn(async (url: string) => url.endsWith('.json') ? new Response(JSON.stringify(data)) : (++attempts === 1 ? new Response('', { status: 404 }) : new Response(new Uint8Array([1, 2, 3, 4]))));
    const decode = vi.fn(async () => ({ width: 2, height: 1, close() {} } as ImageBitmap));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode });
    expect(await player.request(target(0))).toBeNull();
    expect(await player.request(target(0))).not.toBeNull();
    expect(attempts).toBe(2);
    player.destroy();
    const invalid = structuredClone(data); invalid.shots[0]!.frames[0]!.slices[0]!.length = 10;
    const bad = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher: async () => new Response(JSON.stringify(invalid)), decode });
    expect(await bad.request(target(0))).toBeNull();
    bad.destroy();
  });

  it('disposes stale decodes and never exceeds decoded capacity', async () => {
    let finish!: (bitmap: ImageBitmap) => void;
    const close = vi.fn();
    const decode = vi.fn(() => new Promise<ImageBitmap>(resolve => { finish = resolve; }));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 8, fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array([1, 2, 3, 4])), decode });
    const request = player.request(target(0));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    player.cancel();
    finish({ width: 2, height: 1, close } as unknown as ImageBitmap);
    expect(await request).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(player.stats().decodedBytes).toBe(0);
    player.destroy();
  });

  it('reserves bytes for an in-flight decode and retries the latest target after it completes', async () => {
    let finish!: (bitmap: ImageBitmap) => void;
    const decode = vi.fn().mockImplementationOnce(() => new Promise<ImageBitmap>(resolve => { finish = resolve; }))
      .mockImplementation(async () => ({ width: 2, height: 1, close() {} } as ImageBitmap));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 8, fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array([1, 2, 3, 4])), decode });
    const stale = player.request(target(0));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    expect(player.stats().decodedBytes).toBe(8);
    expect(await player.request(target(1))).toBeNull();
    expect(decode).toHaveBeenCalledOnce();
    finish({ width: 2, height: 1, close() {} } as ImageBitmap);
    expect(await stale).toBeNull();
    expect(await player.request(target(1))).not.toBeNull();
    expect(player.stats().decodedBytes).toBe(8);
    player.destroy();
  });

  it('reports live reserved and cached byte totals without exceeding capacity', async () => {
    const samples: number[] = [];
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array([1, 2, 3, 4])),
      decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap), onStats: stats => samples.push(stats.decodedBytes) });
    await player.request(target(0));
    await player.request(target(1));
    player.destroy();
    expect(samples).toContain(8);
    expect(samples).toContain(16);
    expect(Math.max(...samples)).toBeLessThanOrEqual(16);
    expect(samples.at(-1)).toBe(0);
  });

  it('evicts and closes a non-displayed frame under cache pressure', async () => {
    const bitmaps: ImageBitmap[] = [];
    const decode = async () => { const bitmap = { width: 2, height: 1, close: vi.fn() } as unknown as ImageBitmap; bitmaps.push(bitmap); return bitmap; };
    const thirdData = structuredClone(data);
    thirdData.shots[0]!.frameCount = 3;
    thirdData.shots[0]!.frames.push({ ...thirdData.shots[0]!.frames[0]!, index: 2 });
    const thirdShot = { ...shot, frameCount: 3 };
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(thirdData)) : new Response(new Uint8Array([1, 2, 3, 4])), decode });
    await player.request({ shot: thirdShot, frame: 0 });
    await player.request({ shot: thirdShot, frame: 1 });
    await player.request({ shot: thirdShot, frame: 2 });
    expect(player.stats().decodedBytes).toBe(16);
    expect(bitmaps[0]!.close).toHaveBeenCalledOnce();
    player.destroy();
    expect(bitmaps.every(bitmap => vi.mocked(bitmap.close).mock.calls.length === 1)).toBe(true);
  });

  it('evicts by timeline distance across shots rather than comparing local indices', async () => {
    const names = ['a', 'b', 'c', 'd'];
    const shots = names.map(id => ({ ...shot, id }));
    const metadata = { ...data, shots: shots.map(s => ({ ...data.shots[0], id: s.id })) };
    const bitmaps: ImageBitmap[] = [];
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 24, shotOrder: shots,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(metadata)) : new Response(new Uint8Array([1, 2, 3, 4])),
      decode: async () => { const bitmap = { width: 2, height: 1, close: vi.fn() } as unknown as ImageBitmap; bitmaps.push(bitmap); return bitmap; },
    });
    for (const index of [1, 0, 2, 3]) await player.request({ shot: shots[index], frame: 0 });
    expect(bitmaps[1]!.close).toHaveBeenCalledOnce(); // A is farthest from D, although B was inserted first.
    expect(bitmaps[0]!.close).not.toHaveBeenCalled();
    player.destroy();
  });

  it('uses the active occurrence when a shot repeats in the timeline', async () => {
    const shots = ['a', 'b', 'c', 'd'].map(id => ({ ...shot, id }));
    const metadata = { ...data, shots: shots.map(s => ({ ...data.shots[0], id: s.id })) };
    const bitmaps: ImageBitmap[] = [];
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 24,
      shotOrder: [shots[0], shots[1], shots[2], shots[0], shots[3]],
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(metadata)) : new Response(new Uint8Array([1, 2, 3, 4])),
      decode: async () => { const bitmap = { width: 2, height: 1, close: vi.fn() } as unknown as ImageBitmap; bitmaps.push(bitmap); return bitmap; },
    });
    await player.request({ shot: shots[2], frame: 0, position: 4 });
    await player.request({ shot: shots[1], frame: 0, position: 2 });
    await player.request({ shot: shots[3], frame: 0, position: 8 });
    await player.request({ shot: shots[0], frame: 0, position: 6 });
    expect(bitmaps[1]!.close).toHaveBeenCalledOnce();
    expect(bitmaps[0]!.close).not.toHaveBeenCalled();
    player.destroy();
  });

  it('retries a truncated chunk once on the next request', async () => {
    let count = 0;
    const fetcher = async (url: string) => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array(++count === 1 ? [1] : [1, 2, 3, 4]));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap) });
    expect(await player.request(target(0))).toBeNull();
    expect(await player.request(target(0))).not.toBeNull();
    expect(count).toBe(2);
    player.destroy();
  });

  it('rejects a degenerate monitor quad instead of displaying it with a frame', async () => {
    const invalid = structuredClone(data);
    invalid.shots[0]!.frames[0]!.quad = [[0, 0], [0, 0], [0, 0], [0, 0]];
    const decode = vi.fn(async () => ({ width: 2, height: 1, close() {} } as ImageBitmap));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(invalid)) : new Response(new Uint8Array([1, 2, 3, 4])), decode });
    expect(await player.request(target(0))).toBeNull();
    expect(decode).not.toHaveBeenCalled();
    player.destroy();
  });

  it('retries wrong-sized decoded frames only once and closes them', async () => {
    let chunks = 0;
    const close = vi.fn();
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : (chunks++, new Response(new Uint8Array([1, 2, 3, 4]))),
      decode: async () => ({ width: 1, height: 1, close } as unknown as ImageBitmap) });
    for (let i = 0; i < 3; i++) expect(await player.request(target(0))).toBeNull();
    expect(chunks).toBe(2);
    expect(close).toHaveBeenCalledTimes(2);
    player.destroy();
  });

  it('closes a bitmap that completes after teardown', async () => {
    let finish!: (bitmap: ImageBitmap) => void;
    const close = vi.fn();
    const decode = vi.fn(() => new Promise<ImageBitmap>(resolve => { finish = resolve; }));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array([1, 2, 3, 4])), decode });
    const request = player.request(target(0));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    player.destroy();
    finish({ width: 2, height: 1, close } as unknown as ImageBitmap);
    expect(await request).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });
});
