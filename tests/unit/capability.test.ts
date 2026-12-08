import { expect, it } from 'vitest';
import * as capability from '../../src/film/core/capability.ts';
const { connectMotion, resolveCapability } = capability;
import { createFilmStore, type Motion } from '../../src/film/core/store.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { deriveRanges } from '../../src/film/core/beat-map.ts';
import { isManifest } from '../../src/film/core/manifest-types.ts';
import manifest from '../../content/asset-manifest.json';
import { selectAsset } from '../../src/film/core/assets.ts';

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
  expect(capability.readCapabilityPolicy?.('{"deadlineMs":0}')).toEqual({ deadlineMs: 2500, memoryFloorGiB: 1, phoneShortEdgePx: 700, maxMeanMs: 1000 / 30,
    scrubWindowMs: 2000, scrubDropShare: 0.25, scrubCooldownMs: 3000 });
  expect(capability.stageShortEdge?.(100, 0, 844, 390)).toBe(390);
});

it('accepts valid scrub policy overrides without accepting impossible shares or durations', () => {
  expect(capability.readCapabilityPolicy('{"scrubWindowMs":400,"scrubDropShare":0.5,"scrubCooldownMs":800}'))
    .toMatchObject({ scrubWindowMs: 400, scrubDropShare: 0.5, scrubCooldownMs: 800 });
  expect(capability.readCapabilityPolicy('{"scrubWindowMs":0,"scrubDropShare":1.1,"scrubCooldownMs":0.5}'))
    .toMatchObject({ scrubWindowMs: 2000, scrubDropShare: 0.25, scrubCooldownMs: 3000 });
});

it('requires a full window, treats near-30 fps as healthy, and ages out isolated spikes', () => {
  const scrub = capability.createScrubMonitor?.();
  let at = 0;
  const paint = (ms: number) => scrub?.paint(at += ms, '1080');
  expect(paint(0)).toBeNull();
  for (let i = 0; i < 5; i++) expect(paint(66)).toBeNull();
  for (let i = 0; i < 80; i++) expect(paint(34)).toBeNull();
  let step: '540' | '720' | '1080' | null = null;
  for (let i = 0; i < 40 && step === null; i++) step = paint(50) ?? null;
  expect(step).toBe('720');
});

it('requires strictly more than a quarter dropped intervals', () => {
  const scrub = capability.createScrubMonitor?.();
  let at = 0;
  scrub?.paint(at, '1080');
  for (let i = 0; i < 80; i++) expect(scrub?.paint(at += i % 4 === 0 ? 40 : 20, '1080')).toBeNull();
  expect(scrub?.paint(at += 40, '1080')).toBeNull();
  expect(scrub?.paint(at += 40, '1080')).toBe('720');
});

it('excludes paused time, refills during cooldown, and stops at the floor', () => {
  const scrub = capability.createScrubMonitor?.();
  let at = 0;
  scrub?.paint(at, '1080');
  for (let i = 0; i < 20; i++) expect(scrub?.paint(at += 50, '1080')).toBeNull();
  scrub?.breakContinuity();
  expect(scrub?.paint(at += 8000, '1080')).toBeNull();
  for (let i = 0; i < 19; i++) expect(scrub?.paint(at += 50, '1080')).toBeNull();
  expect(scrub?.paint(at += 50, '1080')).toBe('720');
  expect(scrub?.paint(at, '720')).toBeNull();
  for (let i = 0; i < 59; i++) expect(scrub?.paint(at += 50, '720')).toBeNull();
  expect(scrub?.paint(at += 50, '720')).toBe('540');
  for (let i = 0; i < 100; i++) expect(scrub?.paint(at += 50, '540')).toBeNull();
});

it('requires a fresh window after a step even if the cooldown has already elapsed', () => {
  const scrub = capability.createScrubMonitor?.();
  scrub?.paint(0, '1080');
  for (let at = 50; at < 2000; at += 50) scrub?.paint(at, '1080');
  expect(scrub?.paint(2000, '1080')).toBe('720');
  scrub?.paint(6000, '720');
  for (let at = 6050; at < 8000; at += 50) expect(scrub?.paint(at, '720')).toBeNull();
  expect(scrub?.paint(8000, '720')).toBe('540');
  scrub?.reset();
  scrub?.paint(8000, '720');
  for (let at = 8050; at < 10000; at += 50) expect(scrub?.paint(at, '720')).toBeNull();
  expect(scrub?.paint(10000, '720')).toBe('540');
});

it('keeps the adaptive ceiling through motion and rotation and restores the benchmark only on manual return', () => {
  if (!isManifest(manifest)) throw new Error('Expected the checked-in asset manifest');
  const timeline = buildTimeline({ beats: deriveRanges([{
    id: 'I.1', scrollWeight: 1, shotIds: [manifest.shots[0]!.id], holdReason: 'none', hubLighting: 'dawn', cueIds: [],
  }]) }, manifest)!;
  const store = createFilmStore(timeline);
  const selected = () => {
    const { tier: mode, motion, aspect, assetTier: requestedTier } = store.getSnapshot();
    return selectAsset({ mode, motion, aspect, requestedTier });
  };
  store.publishCapability({ mode: 'cinematic', tier: '1080', uaLabel: 'Other / Other' });
  store.setAssetTier('540');
  store.setTier('cinematic');
  store.setMotion('reduced');
  store.setMotion('full');
  store.setAspect('9x16');
  expect(selected()).toMatchObject({ tier: '540', aspect: '9x16' });
  store.setAspect('16x9');
  expect(selected()).toMatchObject({ tier: '540', aspect: '16x9' });
  store.setTier('lite');
  store.setAspect('9x16');
  store.setTier('cinematic');
  expect(selected()).toMatchObject({ tier: '720', aspect: '9x16' });
  store.setAspect('16x9');
  expect(selected()).toMatchObject({ tier: '1080', aspect: '16x9' });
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
