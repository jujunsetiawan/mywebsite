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
  it('hands a warmed plate to the foreground under the same bitmap budget', async () => {
    const decode = vi.fn(async () => ({ width: 2, height: 1, close() {} } as ImageBitmap));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 8,
      fetcher: async url => url.endsWith('.json') ? Response.json(data) : new Response(new Uint8Array(4)), decode });
    await player.preload({ shots: ['one'], chunks: [], plates: [shot.plates['16x9']] }, [shot]);
    expect(player.stats().decodedBytes).toBe(8);
    player.cancel();
    expect((await player.requestPlate(target(0)))?.quad).toEqual(quad);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(player.stats().decodedBytes).toBe(8);
    player.destroy();
  });
  const stack = [0.9, 0.1].map((depth, i) => ({ url: `v1/one/16x9/lite-${i}.png`, depth, factor: 1 }));
  const pngHeader = (width = 2) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, width, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0]);

  it('reuses a Lite stack warmed before foreground fallback', async () => {
    const layeredShot = { ...shot, liteLayers: { '16x9': stack, '9x16': [] } };
    const decode = vi.fn(async () => ({ width: 2, height: 1, close() {} } as ImageBitmap));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 24,
      fetcher: async url => new Response(url.endsWith('.png') ? pngHeader() : new Uint8Array(4)), decode });
    await player.preload({ shots: [], chunks: [], plates: [shot.plates['16x9']], fallbackShots: [shot.id] }, [layeredShot]);
    expect(decode.mock.calls).toHaveLength(3);
    expect((await player.requestFallback(layeredShot, stack, () => {}))?.layers).toHaveLength(2);
    expect(decode.mock.calls).toHaveLength(3);
    player.destroy();
  });

  it('uses a ready still even while a layer request is hung', async () => {
    const decode = async () => ({ width: 2, height: 1, close() {} } as ImageBitmap);
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 24, decode,
      fetcher: url => url.endsWith('.png') ? new Promise(() => {}) : Promise.resolve(url.endsWith('.json') ? Response.json(data) : new Response(new Uint8Array(4))) });
    expect((await player.requestFallback(shot, stack, () => {}))?.plate).toBe(true);
    player.destroy();
  });

  it.each(['IHDR', 'decode', 'bitmap'])('refetches only a layer that failed %s validation on revisit', async failure => {
    let bad = true;
    const fetcher = vi.fn(async (url: string) => new Response(pngHeader(bad && url.endsWith('1.png') && failure === 'IHDR' ? 3 : 2)));
    const closed = vi.fn();
    let index = 0;
    const decode = vi.fn(async () => {
      const second = index++ === 1;
      if (bad && second && failure === 'decode') throw new Error('corrupt PNG');
      return { width: bad && second && failure === 'bitmap' ? 3 : 2, height: 1, close: closed } as unknown as ImageBitmap;
    });
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode });
    expect(await player.requestLayers(shot, stack)).toBeNull();
    if (failure === 'IHDR') expect(decode).not.toHaveBeenCalled();
    expect(player.stats().decodedBytes).toBe(0);
    bad = false;
    player.cancel();
    expect((await player.requestLayers(shot, stack))?.layers).toHaveLength(2);
    expect(fetcher.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual(['lite-0.png', 'lite-1.png', 'lite-1.png']);
    player.destroy();
  });

  it('reserves the whole stack, keeps it cached by identity, and refuses an undersized cap', async () => {
    const closed = vi.fn();
    const decode = vi.fn(async () => ({ width: 2, height: 1, close: closed } as unknown as ImageBitmap));
    const fetcher = vi.fn(async () => new Response(pngHeader()));
    const options = { version: 'v1', aspect: '16x9', tier: '540', fetcher, decode } as const;
    const narrow = createMediaPlayer({ ...options, capacity: 15 });
    expect(await narrow.requestLayers(shot, stack)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    narrow.destroy();

    const stats: number[] = [];
    const player = createMediaPlayer({ ...options, capacity: 16, onStats: value => stats.push(value.decodedBytes) });
    const frame = await player.requestLayers(shot, stack);
    expect(frame?.layers).toHaveLength(2);
    expect(player.stats().decodedBytes).toBe(16);
    expect(Math.max(...stats)).toBe(16);
    player.cancel();
    expect(await player.requestLayers(shot, stack)).toBe(frame);
    expect(decode).toHaveBeenCalledTimes(2);
    player.destroy();
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('closes the entire obsolete partial decode without publishing it', async () => {
    const closed = vi.fn();
    let finish!: (bitmap: ImageBitmap) => void;
    const decode = vi.fn(() => new Promise<ImageBitmap>(resolve => { finish = resolve; }));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async () => new Response(pngHeader()), decode });
    const loading = player.requestLayers(shot, stack);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
    player.setVariant('9x16', '540');
    finish({ width: 2, height: 1, close: closed } as unknown as ImageBitmap);
    expect(await loading).toBeNull();
    expect(closed).toHaveBeenCalledOnce();
    expect(player.stats().decodedBytes).toBe(0);
    player.destroy();
  });
  it.each(['malformed', 'unavailable'])('recovers %s plate metadata without waiting to return the bitmap', async failure => {
    let release!: (response: Response) => void;
    const retry = new Promise<Response>(resolve => { release = resolve; });
    let attempts = 0;
    const updated = vi.fn();
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 8,
      fetcher: async url => {
        if (!url.endsWith('.json')) return new Response(new Uint8Array(4));
        if (++attempts > 1) return retry;
        if (failure === 'unavailable') return new Response(null, { status: 503 });
        const malformed = structuredClone(data);
        malformed.shots[0]!.frames[0]!.index = 1;
        return new Response(JSON.stringify(malformed));
      },
      decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap),
    });
    try {
      const plate = (await player.requestPlate(target(0), { onUpdate: updated }))!;
      expect(plate.quad).toBeNull();
      await vi.waitFor(() => expect(attempts).toBe(2));
      release(new Response(JSON.stringify(data)));
      await vi.waitFor(() => expect(updated).toHaveBeenCalledExactlyOnceWith(plate));
      expect(plate.quad).toEqual(quad);
    } finally { player.destroy(); }
  });

  it.each([8, 16])('protects an available still while its neighbor settles within %s bytes', async capacity => {
    const next = { ...shot, id: 'two', plates: { ...shot.plates, '16x9': 'v1/two/plate.avif' } };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const firstClose = vi.fn();
    const stats: number[] = [];
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity,
      fetcher: async url => {
        if (url.includes('/two/')) await gate;
        if (url.endsWith('.json')) return new Response(JSON.stringify({ ...data, shots: [data.shots[0], { ...data.shots[0], id: 'two' }] }));
        return new Response(new Uint8Array(4));
      },
      decode: vi.fn().mockResolvedValueOnce({ width: 2, height: 1, close: firstClose }).mockResolvedValue({ width: 2, height: 1, close() {} }),
      onStats: value => stats.push(value.decodedBytes),
    });
    const seen: string[] = [];
    const pending = player.requestStills([shot, next], picture => { seen.push(picture.shot); player.commit(picture); });
    await vi.waitFor(() => expect(seen).toEqual(['one']));
    release();
    await pending;
    expect(seen).toEqual(capacity === 8 ? ['one'] : ['one', 'two']);
    expect(firstClose).not.toHaveBeenCalled();
    expect(Math.max(...stats)).toBe(capacity);
    player.destroy();
  });

  it.each([true, false])('only publishes late plate metadata while current (%s)', async current => {
    let resolveMetadata!: (response: Response) => void;
    const metadata = new Promise<Response>(resolve => { resolveMetadata = resolve; });
    const updated = vi.fn();
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('.json') ? metadata : new Response(new Uint8Array(4)),
      decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap) });
    const plate = (await player.requestPlate(target(0), { onUpdate: updated }))!;
    expect(plate.quad).toBeNull();
    if (!current) player.setVariant('9x16', '540');
    resolveMetadata(new Response(JSON.stringify(data)));
    if (current) {
      await vi.waitFor(() => expect(updated).toHaveBeenCalledWith(plate));
      expect(plate.quad).toEqual(quad);
    } else {
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(updated).not.toHaveBeenCalled();
      expect(plate.quad).toBeNull();
    }
    player.destroy();
  });

  it('suppresses temporary plates but not explicit stills when the sequence frame is cached', async () => {
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array(4)),
      decode: async () => ({ width: 2, height: 1, close() {} } as ImageBitmap) });
    expect(await player.request(target(0))).not.toBeNull();
    expect(await player.requestPlate(target(0), { temporary: true })).toBeNull();
    expect(await player.requestPlate(target(0))).toMatchObject({ plate: true });
    player.destroy();
  });

  it.each(['plate first', 'sequence first'])('releases painted ownership at one-bitmap capacity: %s', async order => {
    const portrait = { ...shot, aspects: [...shot.aspects, { aspect: '9x16', tiers: [{ tier: '540', width: 1, height: 2, chunkBytes: [4] }] }] };
    let releasePlate!: () => void, releaseChunk!: () => void;
    const plateGate = new Promise<void>(resolve => { releasePlate = resolve; });
    const chunkGate = new Promise<void>(resolve => { releaseChunk = resolve; });
    const released = vi.fn();
    const close = vi.fn();
    const stats: number[] = [];
    const decode = vi.fn().mockResolvedValueOnce({ width: 2, height: 1, close }).mockImplementation(async () => ({ width: 1, height: 2, close: vi.fn() }));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 8, decode,
      onReleaseCommitted: released, onStats: value => stats.push(value.decodedBytes),
      fetcher: async url => {
        if (url.endsWith('.json')) return new Response(JSON.stringify({ ...data, aspect: url.includes('9x16') ? '9x16' : '16x9' }));
        if (url.endsWith('/p.avif')) await plateGate;
        else if (url.includes('9x16')) await chunkGate;
        return new Response(new Uint8Array(4));
      } });
    const old = (await player.request({ shot: portrait, frame: 0 }))!;
    player.commit(old);
    player.setVariant('9x16', '540');
    const next = { shot: portrait, frame: 1, waitForSpace: true };
    const plate = player.requestPlate(next, { temporary: true });
    const frame = player.request(next);
    if (order === 'plate first') {
      releasePlate();
      const still = (await plate)!;
      expect(still).toMatchObject({ plate: true });
      player.commit(still);
      releaseChunk();
      expect(await frame).toMatchObject({ plate: false });
      expect(released.mock.calls).toEqual([[old], [still]]);
    } else {
      releaseChunk();
      expect(await frame).toMatchObject({ plate: false });
      releasePlate();
      expect(await plate).toBeNull();
      expect(released.mock.calls).toEqual([[old]]);
    }
    expect(close).toHaveBeenCalledOnce();
    expect(Math.max(...stats)).toBe(8);
    player.destroy();
  });
  it.each(['request', 'requestPlate'] as const)('%s discards a decode from an earlier visit to the same aspect', async method => {
    let finish!: (bitmap: ImageBitmap) => void;
    const close = vi.fn();
    const decode = vi.fn(() => new Promise<ImageBitmap>(resolve => { finish = resolve; }));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 8,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify(data)) : new Response(new Uint8Array(4)), decode });
    const pending = player[method](target(0));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    expect(player.stats().decodedBytes).toBe(8);
    player.setVariant('9x16', '540');
    player.setVariant('16x9', '540');
    finish({ width: 2, height: 1, close } as ImageBitmap);
    expect(await pending).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(player.stats().decodedBytes).toBe(0);
    player.destroy();
  });

  it('keeps a committed frame alive while a replacement plate is prepared', async () => {
    const close = vi.fn();
    const plateClose = vi.fn();
    const decode = vi.fn().mockResolvedValueOnce({ width: 2, height: 1, close }).mockResolvedValueOnce({ width: 1, height: 2, close: plateClose });
    const portrait = { ...shot, aspects: [...shot.aspects, { aspect: '9x16', tiers: [{ tier: '540', width: 1, height: 2, chunkBytes: [4] }] }] };
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify({ ...data, aspect: url.includes('9x16') ? '9x16' : '16x9' })) : new Response(new Uint8Array(4)), decode });
    const ready = (await player.request({ shot: portrait, frame: 0 }))!;
    player.commit(ready);
    player.setVariant('9x16', '540');
    const plate = await player.requestPlate({ shot: portrait, frame: 1 });
    expect(plate).toMatchObject({ aspect: '9x16', frame: 0, quad });
    expect(player.stats().decodedBytes).toBe(16);
    expect(close).not.toHaveBeenCalled();
    player.commit(plate!);
    expect(close).toHaveBeenCalledOnce();
    expect(plateClose).not.toHaveBeenCalled();
    player.destroy();
    expect(plateClose).toHaveBeenCalledOnce();
  });

  it('keeps the committed picture when the new aspect plate is missing', async () => {
    const close = vi.fn();
    const decode = vi.fn(async () => ({ width: 2, height: 1, close } as ImageBitmap));
    const portrait = { ...shot, aspects: [...shot.aspects, { aspect: '9x16', tiers: [{ tier: '540', width: 1, height: 2, chunkBytes: [4] }] }] };
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('/p.avif') ? new Response(null, { status: 404 }) : url.endsWith('.json')
        ? new Response(JSON.stringify(data)) : new Response(new Uint8Array(4)), decode });
    player.commit((await player.request({ shot: portrait, frame: 0 }))!);
    player.setVariant('9x16', '540');
    expect(await player.requestPlate({ shot: portrait, frame: 0 })).toBeNull();
    expect(decode).toHaveBeenCalledOnce();
    expect(player.stats().decodedBytes).toBe(8);
    expect(close).not.toHaveBeenCalled();
    player.destroy();
  });

  it('waits to decode the frame until the plate paints when the shared budget is full', async () => {
    const portrait = { ...shot, aspects: [...shot.aspects, { aspect: '9x16', tiers: [{ tier: '540', width: 1, height: 2, chunkBytes: [4] }] }] };
    const samples: number[] = [];
    const decode = vi.fn().mockResolvedValue({ width: 1, height: 2, close() {} }).mockResolvedValueOnce({ width: 2, height: 1, close() {} });
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16,
      fetcher: async url => url.endsWith('.json') ? new Response(JSON.stringify({ ...data, aspect: url.includes('9x16') ? '9x16' : '16x9' })) : new Response(new Uint8Array(4)),
      decode,
      onStats: stats => samples.push(stats.decodedBytes) });
    player.commit((await player.request({ shot: portrait, frame: 0 }))!);
    player.setVariant('9x16', '540');
    const target = { shot: portrait, frame: 1, waitForSpace: true };
    const plate = (await player.requestPlate(target))!;
    const pending = player.request(target);
    const frame = await Promise.race([pending, new Promise<'waiting'>(resolve => setTimeout(() => resolve('waiting'), 25))]);
    expect(frame).toBe('waiting');
    player.commit(plate);
    expect(await pending).toMatchObject({ plate: false, frame: 1, aspect: '9x16' });
    expect(Math.max(...samples)).toBe(16);
    player.destroy();
  });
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
