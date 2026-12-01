import { describe, expect, it } from 'vitest';
import { createFilmStore } from '../../src/film/core/store.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';

const timeline = buildTimeline(
  { beats: [{ id: 'I.1', start: 0, end: 0.5, shotIds: ['one'] }, { id: 'II.1', start: 0.5, end: 1, shotIds: ['two'] }] } as any,
  { schemaVersion: 1, mediaVersion: 'test-v1', assetTier: 'placeholder', shots: [{ id: 'one', frameCount: 1, authoringFps: 24 }, { id: 'two', frameCount: 1, authoringFps: 24 }] },
)!;

describe('film store', () => {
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
    store.setAspect(16 / 9);
    store.setTier('placeholder');
    store.setMotion('full');

    expect(snapshots).toHaveLength(4);
    expect(store.getSnapshot()).toEqual({ progress: 0.25, cause: 'scroll', aspect: 16 / 9, tier: 'placeholder', motion: 'full' });
    expect(Object.isFrozen(store.getSnapshot())).toBe(true);
  });

  it('seeks known beats synchronously and leaves state unchanged for unknown beats', () => {
    const store = createFilmStore(timeline);

    expect(store.seek('II.1')).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ progress: 0.5, cause: 'seek' });
    expect(store.seek('missing')).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ progress: 0.5, cause: 'seek' });
  });
});
