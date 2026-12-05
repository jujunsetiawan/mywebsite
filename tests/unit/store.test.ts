import { describe, expect, it } from 'vitest';
import { createFilmStore } from '../../src/film/core/store.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';

const timeline = buildTimeline(
  { beats: [{ id: 'I.1', start: 0, end: 0.5, shotIds: ['one'] }, { id: 'II.1', start: 0.5, end: 1, shotIds: ['two'] }] } as any,
  { schemaVersion: 1, mediaVersion: 'test-v1', assetTier: 'placeholder', shots: [{ id: 'one', frameCount: 1, authoringFps: 24 }, { id: 'two', frameCount: 1, authoringFps: 24 }] },
)!;

describe('film store', () => {
  it.each([false, true])('publishes capability once using current motion and honoring same-tier selection (%s)', manual => {
    const store = createFilmStore(timeline);
    store.setProgress(0.25, 'scroll');
    store.addHold('menu');
    store.degradeBeat('I.1');
    store.setMotion('reduced');
    if (manual) store.setTier('lite');
    const snapshots: unknown[] = [];
    const transitions: unknown[] = [];
    store.subscribe(state => snapshots.push(state));
    store.subscribeProgress(event => transitions.push(event));
    store.subscribeHolds(event => transitions.push(event));
    store.publishCapability?.({ mode: 'cinematic', tier: '720', uaLabel: 'Safari / iOS' });
    store.publishCapability?.({ mode: 'lite', tier: '1080', uaLabel: 'Other / Other' });
    expect(snapshots).toEqual([expect.objectContaining({ progress: 0.25, cause: 'scroll', tier: 'lite', recommendedTier: 'cinematic', assetTier: '720', uaLabel: 'Safari / iOS' })]);
    store.setMotion('full');
    expect(store.getSnapshot().tier).toBe(manual ? 'lite' : 'cinematic');
    expect(store.getHolds()).toEqual(['menu']);
    expect(transitions).toEqual([]);
  });
  it('publishes a manual tier and clears the beat override atomically without releasing a hold', () => {
    const store = createFilmStore(timeline);
    store.setProgress(0.25, 'scroll');
    store.addHold('menu');
    store.degradeBeat('I.1');
    const snapshots: unknown[] = [];
    store.subscribe(snapshot => snapshots.push(snapshot));
    store.setTier('lite');
    expect(snapshots).toEqual([expect.objectContaining({ tier: 'lite', tierSource: 'manual', assetTier: '540', beatAssetOverride: null, progress: 0.25 })]);
    expect(store.getHolds()).toEqual(['menu']);
    expect(createFilmStore(timeline).getSnapshot()).toMatchObject({ tier: 'cinematic', tierSource: 'default' });
  });
  it('retains reduced motion through progress changes without changing progress itself', () => {
    const store = createFilmStore(timeline);
    store.setProgress(0.2, 'scroll');
    store.setMotion('reduced');
    expect(store.getSnapshot()).toMatchObject({ progress: 0.2, motion: 'reduced' });
    store.setProgress(0.6, 'scroll');
    expect(store.getSnapshot()).toMatchObject({ progress: 0.6, motion: 'reduced' });
  });
  it('toggles captions in memory without changing progress or publishing a progress transition', () => {
    const store = createFilmStore(timeline);
    store.setProgress(0.4, 'scroll');
    const transitions: unknown[] = [];
    store.subscribeProgress(value => transitions.push(value));
    expect(store.getSnapshot().cc).toBe(false);
    store.setCc(true);
    expect(store.getSnapshot()).toMatchObject({ cc: true, progress: 0.4, cause: 'scroll' });
    expect(transitions).toEqual([]);
    expect(createFilmStore(timeline).getSnapshot().cc).toBe(false);
  });
  it('records a boot at zero after earlier progress', () => {
    const store = createFilmStore(timeline);
    store.setProgress(0.75, 'scroll');
    store.setProgress(0, 'boot');
    expect(store.getSnapshot()).toMatchObject({ progress: 0, cause: 'boot' });
  });

  it('publishes immutable snapshots for named state actions', () => {
    const store = createFilmStore(timeline);
    const snapshots: unknown[] = [];
    store.subscribe(snapshot => snapshots.push(snapshot));

    store.setProgress(0.25, 'scroll');
    store.addHold('game');
    store.setAspect('9x16');
    store.setAspect('9x16');
    store.setAssetTier('1080');
    store.setMotion('full');

    expect(snapshots).toHaveLength(4);
    expect(store.getSnapshot()).toMatchObject({ progress: 0.25, cause: 'resume', aspect: '9x16', tier: 'cinematic', assetTier: '1080', motion: 'full', cc: false });
    expect(store.getHolds()).toEqual(['game']);
    expect(Object.isFrozen(store.getSnapshot())).toBe(true);
  });

  it('seeks known beats synchronously and leaves state unchanged for unknown beats', () => {
    const store = createFilmStore(timeline);

    expect(store.seek('II.1')).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ progress: 0.5, cause: 'seek' });
    expect(store.seek('missing')).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ progress: 0.5, cause: 'seek' });
  });

  it('reports each progress action exactly once with its previous and clamped next progress', () => {
    const store = createFilmStore(timeline);
    const actions: unknown[] = [];
    const unsubscribe = store.subscribeProgress(action => actions.push(action));
    store.setProgress(2, 'scroll');
    store.setAspect('9x16');
    store.setAssetTier('540');
    store.seek('II.1');
    store.seek('II.1');
    store.seek('missing');
    store.setProgress(0, 'resume');
    unsubscribe();
    store.setProgress(1, 'scroll');
    expect(actions).toEqual([
      { from: 0, to: 1, cause: 'scroll' },
      { from: 1, to: 0.5, cause: 'seek' },
      { from: 0.5, to: 0.5, cause: 'seek' },
      { from: 0.5, to: 0, cause: 'resume' },
    ]);
  });
});
