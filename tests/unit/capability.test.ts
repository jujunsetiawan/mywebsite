import { expect, it } from 'vitest';
import * as capability from '../../src/film/core/capability.ts';
const { connectMotion, resolveCapability } = capability;
import { createFilmStore, type Motion } from '../../src/film/core/store.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { deriveRanges } from '../../src/film/core/beat-map.ts';
import { isManifest } from '../../src/film/core/manifest-types.ts';
import manifest from '../../content/asset-manifest.json';

it.each([
  [390, 20, {}, 'cinematic', '720'],
  [700, 1000 / 30, {}, 'cinematic', '1080'],
  [720, 20, {}, 'cinematic', '1080'],
  [1440, 20, { deviceMemory: 1 }, 'lite', '1080'],
  [390, 20, { saveData: true }, 'lite', '720'],
  [390, 20, { deviceMemory: 0 }, 'cinematic', '720'],
  [390, 20, { deviceMemory: Infinity }, 'cinematic', '720'],
  [1440, 34, {}, 'lite', '1080'],
  [390, null, {}, 'lite', '720'],
  [1440, NaN, {}, 'lite', '1080'],
  [1440, -1, {}, 'lite', '1080'],
] as const)('resolves a %s px stage with mean %s and hints %j', (edge, mean, hints, mode, tier) => {
  expect(capability.recommendCapability?.(edge, mean, hints)).toMatchObject({ mode, tier });
});

it('defaults invalid stage policy and falls back to viewport when not laid out', () => {
  expect(capability.readCapabilityPolicy?.('{"deadlineMs":0}')).toEqual({ deadlineMs: 2500, memoryFloorGiB: 1, phoneShortEdgePx: 700, maxMeanMs: 1000 / 30 });
  expect(capability.stageShortEdge?.(100, 0, 844, 390)).toBe(390);
});

it('rejects stage policy values a browser timer cannot represent', () => {
  expect(capability.readCapabilityPolicy('{"deadlineMs":2147483648,"phoneShortEdgePx":0.5,"memoryFloorGiB":2}'))
    .toMatchObject({ deadlineMs: 2500, phoneShortEdgePx: 700, memoryFloorGiB: 2 });
});

it('retains only UA families without using them to select tier', () => {
  expect(capability.recommendCapability?.(390, 15, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1' }))
    .toEqual({ mode: 'cinematic', tier: '720', uaLabel: 'Safari / iOS' });
});

it('returns the fixed placeholder capability without feature detection', () => {
  expect(resolveCapability(manifest))
    .toEqual({ mode: 'cinematic', tier: '540', motion: 'full' });
});

it('refuses missing or invalid manifests', () => {
  expect(resolveCapability(null)).toBeNull();
  expect(resolveCapability({ schemaVersion: 1, mediaVersion: 'test-v1', shots: [] })).toBeNull();
});

it('resolves OS reduced motion unless there is a valid explicit preference', () => {
  const source = { matches: true, subscribe: () => () => {} };
  expect(resolveCapability(manifest, source, 'auto')?.motion).toBe('reduced');
  expect(resolveCapability(manifest, source, 'full')?.motion).toBe('full');
  expect(resolveCapability(manifest, undefined, 'auto')?.motion).toBe('full');
});

it('observes the OS until an explicit store update, then persists only that update', () => {
  if (!isManifest(manifest)) throw new Error('Expected the checked-in asset manifest');
  const timeline = buildTimeline({ beats: deriveRanges([{
    id: 'I.1', scrollWeight: 1, shotIds: [manifest.shots[0]!.id], holdReason: 'none', hubLighting: 'dawn', cueIds: [],
  }]) }, manifest)!;
  const store = createFilmStore(timeline);
  let change: ((matches: boolean) => void) | undefined;
  const writes: Motion[] = [];
  const disconnect = connectMotion(store, {
    matches: true,
    subscribe: listener => { change = listener; return () => { change = undefined; }; },
  }, undefined, motion => writes.push(motion));
  expect(store.getSnapshot().motion).toBe('reduced');
  change?.(false);
  expect(store.getSnapshot().motion).toBe('full');
  expect(writes).toEqual([]);
  store.setProgress(0.42, 'scroll');
  store.setMotion('reduced', 'explicit');
  change?.(false);
  store.setCc(true);
  expect(store.getSnapshot()).toMatchObject({ motion: 'reduced', progress: 0.42, cause: 'scroll' });
  expect(writes).toEqual(['reduced']);
  disconnect();
  expect(change).toBeUndefined();
});
