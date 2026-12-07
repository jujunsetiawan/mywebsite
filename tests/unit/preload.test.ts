import { describe, expect, it, vi } from 'vitest';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { planPreload } from '../../src/film/systems/preload.ts';
import { createMediaPlayer } from '../../src/film/adapters/media.ts';

const shots = [
  { id: 'one', act: 'I', frameCount: 144, authoringFps: 24, chunkSize: 72, chunkCount: 2, plates: { '16x9': 'v1/one/plate.avif', '9x16': 'v1/one/portrait.avif' } },
  { id: 'two', act: 'I', frameCount: 24, authoringFps: 24, chunkSize: 72, chunkCount: 1, plates: { '16x9': 'v1/two/plate.avif', '9x16': 'v1/two/portrait.avif' } },
  { id: 'three', act: 'II', frameCount: 24, authoringFps: 24, chunkSize: 72, chunkCount: 1, plates: { '16x9': 'v1/three/plate.avif', '9x16': 'v1/three/portrait.avif' } },
];
const timeline = buildTimeline({ beats: [
  { id: 'I.1', start: 0, end: 0.25, shotIds: ['one'] },
  { id: 'I.2', start: 0.25, end: 0.5, shotIds: ['two'] },
  { id: 'II.1', start: 0.5, end: 1, shotIds: ['three'] },
] } as any, { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots } as any)!;

describe('preload plan', () => {
  it('plans current and next acts and current and next beat plates', () => {
    expect(planPreload(timeline, 0, '16x9')).toEqual({
      shots: ['one', 'two', 'three'],
      chunks: [{ shot: 'one', chunk: 0 }],
      plates: ['v1/one/plate.avif', 'v1/two/plate.avif'],
      fallbackShots: ['one', 'two'],
    });
  });

  it('only plans chunks intersecting the 24-behind, 48-ahead frame window', () => {
    const long = { ...shots[0], frameCount: 360, chunkCount: 5 };
    const map = { beats: [{ id: 'I.1', start: 0, end: 1, shotIds: ['one'] }] } as any;
    const film = buildTimeline(map, { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots: [long] } as any)!;
    const chunkIds = (frame: number) => planPreload(film, (frame + 0.1) / 360, '16x9').chunks;
    expect(chunkIds(0)).toEqual([{ shot: 'one', chunk: 0 }]);
    expect(chunkIds(23)).toEqual([{ shot: 'one', chunk: 0 }]);
    expect(chunkIds(24)).toEqual([{ shot: 'one', chunk: 0 }, { shot: 'one', chunk: 1 }]);
    expect(chunkIds(144)).toEqual([{ shot: 'one', chunk: 1 }, { shot: 'one', chunk: 2 }]);
    expect(chunkIds(359)).toEqual([{ shot: 'one', chunk: 4 }]);
    expect(chunkIds(24)).toEqual([{ shot: 'one', chunk: 0 }, { shot: 'one', chunk: 1 }]);
  });

  it('crosses shot and act boundaries in both directions without pulling distant chunks', () => {
    const longA = { ...shots[0], frameCount: 144, chunkCount: 2 };
    const longB = { ...shots[2], frameCount: 216, chunkCount: 3 };
    const film = buildTimeline({ beats: [
      { id: 'I.1', start: 0, end: 0.5, shotIds: ['one'] },
      { id: 'II.1', start: 0.5, end: 1, shotIds: ['three'] },
    ] } as any, { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots: [longA, longB] } as any)!;
    expect(planPreload(film, 0.5, '16x9').chunks).toEqual([{ shot: 'one', chunk: 1 }, { shot: 'three', chunk: 0 }]);
    expect(planPreload(film, 0.499, '16x9').chunks).toEqual([{ shot: 'one', chunk: 1 }, { shot: 'three', chunk: 0 }]);
    expect(planPreload(film, 1, '16x9').chunks).toEqual([{ shot: 'three', chunk: 2 }]);
    expect(planPreload(film, 0.5, '16x9').shots).toEqual(['three']);
  });

  it('passes the window through to actual fetches and deduplicates on reverse', async () => {
    const template = { urlPattern: '<media-base>/<mediaVersion>/<shot-id>/<aspect>/<tier>/chunk-NNNN.bin', aspects: [{ aspect: '16x9', tiers: [{ tier: '540' }] }] };
    const a = { ...shots[0], ...template, frameCount: 360, chunkCount: 5 };
    const b = { ...shots[2], ...template, frameCount: 216, chunkCount: 3 };
    const available = [a, b] as any;
    const film = buildTimeline({ beats: [
      { id: 'I.1', start: 0, end: 0.5, shotIds: ['one'] },
      { id: 'II.1', start: 0.5, end: 1, shotIds: ['three'] },
    ] } as any, { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots: available } as any)!;
    let releasePlate!: (response: Response) => void;
    const stalledPlate = new Promise<Response>(resolve => { releasePlate = resolve; });
    const fetcher = vi.fn(async (url: string) => url.endsWith('/one/plate.avif') ? stalledPlate : new Response('{}'));
    const player = createMediaPlayer({ version: 'v1', aspect: '16x9', tier: '540', capacity: 16, fetcher, decode: async () => { throw new Error('preload must not decode'); } });
    const update = (progress: number) => player.preload(planPreload(film, progress, '16x9'), available);
    const loading = update(0);
    expect(fetcher.mock.calls.map(([url]) => url).filter(url => !url.endsWith('.json'))).toEqual([
      '/media/v1/one/plate.avif', '/media/v1/three/plate.avif', '/media/v1/one/16x9/540/chunk-0000.bin',
    ]);
    releasePlate(new Response('{}'));
    await loading;
    await update(0.5 * 24.1 / 360);
    expect(fetcher.mock.calls.filter(([url]) => url.includes('/chunk-')).map(([url]) => url)).toEqual([
      '/media/v1/one/16x9/540/chunk-0000.bin', '/media/v1/one/16x9/540/chunk-0001.bin',
    ]);
    await update(0);
    expect(fetcher).toHaveBeenCalledTimes(6);
    await update(0.5);
    expect(fetcher.mock.calls.filter(([url]) => url.includes('/chunk-')).map(([url]) => url)).toEqual([
      '/media/v1/one/16x9/540/chunk-0000.bin', '/media/v1/one/16x9/540/chunk-0001.bin',
      '/media/v1/one/16x9/540/chunk-0004.bin', '/media/v1/three/16x9/540/chunk-0000.bin',
    ]);
    player.destroy();
  });

  it('handles a multi-shot beat and deduplicates repeated shot occurrences', () => {
    const a = { ...shots[0], frameCount: 144, chunkCount: 2 };
    const b = { ...shots[1], frameCount: 72, chunkCount: 1 };
    const film = buildTimeline({ beats: [
      { id: 'I.1', start: 0, end: 0.5, shotIds: ['one', 'two'] },
      { id: 'I.2', start: 0.5, end: 1, shotIds: ['one'] },
    ] } as any, { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots: [a, b] } as any)!;
    expect(planPreload(film, 0.5 * 143.1 / 216, '16x9').chunks).toEqual([{ shot: 'one', chunk: 1 }, { shot: 'two', chunk: 0 }]);
    expect(planPreload(film, 0.5, '16x9').chunks).toEqual([{ shot: 'two', chunk: 0 }, { shot: 'one', chunk: 0 }]);
  });

  it('includes the plate of a third short beat if its chunks are requested early', () => {
    const short = shots.map(shot => ({ ...shot, frameCount: 12, chunkCount: 1 }));
    const film = buildTimeline({ beats: short.map((shot, i) => ({ id: `${i}.1`, start: i / 3, end: (i + 1) / 3, shotIds: [shot.id] })) } as any,
      { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots: short } as any)!;
    const plan = planPreload(film, 0, '16x9');
    expect(plan.chunks.map(chunk => chunk.shot)).toEqual(['one', 'two', 'three']);
    expect(plan.plates).toEqual(short.map(shot => shot.plates['16x9']));
    expect(plan.fallbackShots).toEqual(['one', 'two', 'three']);
  });

  it('uses timeline boundaries and is independent of seek direction', () => {
    expect(planPreload(timeline, 0.5, '9x16')).toEqual({
      shots: ['three'], chunks: [{ shot: 'two', chunk: 0 }, { shot: 'three', chunk: 0 }], plates: ['v1/three/portrait.avif'], fallbackShots: ['three'],
    });
    expect(planPreload(timeline, 0.25, '16x9').plates).toEqual(['v1/two/plate.avif', 'v1/three/plate.avif']);
    expect(planPreload(timeline, 1, '16x9').plates).toEqual(['v1/three/plate.avif']);
  });

  it('treats the offer beat as part of its manifest act', () => {
    const offer = { ...shots[2], id: 'offer', act: 'II', plates: { '16x9': 'v1/offer/plate.avif', '9x16': 'v1/offer/portrait.avif' } };
    const withOffer = buildTimeline({ beats: [
      { id: 'II.1', start: 0, end: 0.5, shotIds: ['three'] },
      { id: 'offer', start: 0.5, end: 1, shotIds: ['offer'] },
    ] } as any, { schemaVersion: 1, mediaVersion: 'v1', assetTier: 'placeholder', shots: [shots[2], offer] } as any)!;
    expect(planPreload(withOffer, 0.75, '16x9').shots).toEqual(['three', 'offer']);
  });
});
