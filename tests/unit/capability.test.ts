import { expect, it } from 'vitest';
import { connectMotion, resolveCapability } from '../../src/film/core/capability.ts';
import { createFilmStore, type Motion } from '../../src/film/core/store.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { deriveRanges } from '../../src/film/core/beat-map.ts';
import { isManifest } from '../../src/film/core/manifest-types.ts';
import manifest from '../../content/asset-manifest.json';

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
