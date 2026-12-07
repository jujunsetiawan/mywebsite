import { expect, it } from 'vitest';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { describeTransitions } from '../../src/film/systems/crossings.ts';
import { describeOverlayFrame } from '../../src/film/systems/overlays.ts';
import { describeSequenceFrame } from '../../src/film/systems/sequence.ts';
import type { FrameContext, FrameSystem } from '../../src/film/systems/frame.ts';
import { createFilmStore } from '../../src/film/core/store.ts';
import { selectAsset } from '../../src/film/core/assets.ts';

const timeline = buildTimeline({ beats: [
  { id: 'I.1', start: 0, end: 0.25, scrollWeight: 1, shotIds: ['one'], holdReason: 'none', hubLighting: 'night-rain', cueIds: [] },
  { id: 'II.1', start: 0.25, end: 0.75, scrollWeight: 2, shotIds: ['one'], holdReason: 'none', hubLighting: 'night-rain', cueIds: [] },
  { id: 'III.1', start: 0.75, end: 1, scrollWeight: 1, shotIds: ['one'], holdReason: 'none', hubLighting: 'night-rain', cueIds: [] },
] }, { schemaVersion: 1, mediaVersion: 'test', assetTier: 'placeholder', shots: [{ id: 'one', frameCount: 20, authoringFps: 24 }] })!;

it('emits ordered crossings only for scroll and one event for every seek', () => {
  expect(describeTransitions(timeline, 0, 1, 'scroll')).toEqual([
    { type: 'beat-crossed', beat: 'II.1', direction: 'forward', progress: 0.25 },
    { type: 'beat-crossed', beat: 'III.1', direction: 'forward', progress: 0.75 },
  ]);
  expect(describeTransitions(timeline, 1, 0, 'scroll')).toEqual([
    { type: 'beat-crossed', beat: 'III.1', direction: 'backward', progress: 0.75 },
    { type: 'beat-crossed', beat: 'II.1', direction: 'backward', progress: 0.25 },
  ]);
  expect(describeTransitions(timeline, 0, 0.25, 'scroll')).toHaveLength(1);
  expect(describeTransitions(timeline, 0.25, 0.3, 'scroll')).toHaveLength(0);
  expect(describeTransitions(timeline, 0.25, 0, 'scroll')).toHaveLength(1);
  for (const cause of ['resume', 'boot', 'clamp'] as const) expect(describeTransitions(timeline, 0, 1, cause)).toEqual([]);
  expect(describeTransitions(timeline, 0.25, 0.25, 'seek')).toEqual([{ type: 'seeked', from: 0.25, to: 0.25 }]);
  expect(describeTransitions(timeline, 0, 1, 'seek')).toEqual([{ type: 'seeked', from: 0, to: 1 }]);
});

it('keeps multiple silent beat overrides until a tier changes', () => {
  const store = createFilmStore(timeline);
  const transitions: unknown[] = [];
  store.subscribeProgress(event => transitions.push(...describeTransitions(timeline, event.from, event.to, event.cause)));
  const kind = (beat: string) => {
    const { tier: mode, motion, aspect, assetTier: requestedTier, beatAssetOverrides } = store.getSnapshot();
    return selectAsset({ mode, motion, aspect, requestedTier }, beatAssetOverrides.includes(beat) ? 'layers' : undefined).kind;
  };
  store.degradeBeat('I.1');
  store.degradeBeat('II.1');
  store.setProgress(0, 'clamp');
  expect([kind('I.1'), kind('II.1'), kind('III.1')]).toEqual(['layers', 'layers', 'sequence']);
  expect(store.getSnapshot().tier).toBe('cinematic');
  expect(transitions).toEqual([]);
  store.setMotion('reduced');
  expect(kind('I.1')).toBe('plate');
  store.setMotion('full');
  expect(kind('I.1')).toBe('sequence');
  store.setTier('lite');
  expect(kind('I.1')).toBe('layers');
});

it('describes identical frames and overlays across 201 positions, times and traversal orders', () => {
  const positions = Array.from({ length: 201 }, (_, i) => i / 200);
  const describe = (progress: number, time: number) => {
    const state = { progress, cause: 'scroll', aspect: '16x9', tier: 'cinematic', tierSource: 'default', assetTier: '540', recommendedTier: null, uaLabel: null, beatAssetOverrides: [], motion: 'full', cc: false } as const;
    const context: FrameContext = { timeline, state, time, geometry: { stageWidth: 320, stageHeight: 180, dpr: 1 } };
    const systems: FrameSystem<unknown>[] = [describeSequenceFrame, describeOverlayFrame];
    return systems.map(system => system(context));
  };
  const expected = positions.map(p => describe(p, 0));
  for (const i of positions.map((_, i) => i).reverse()) expect(describe(positions[i]!, 12345)).toEqual(expected[i]);
  for (let i = 0; i < 201; i++) { const j = (i * 73) % 201; expect(describe(positions[j]!, i)).toEqual(expected[j]); }
});
