import { describe, expect, it } from 'vitest';
import { createFilmStore, type HoldReason } from '../../src/film/core/store.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';

const timeline = buildTimeline(
  { beats: [{ id: 'I.1', start: 0, end: 0.5, shotIds: ['one'] }, { id: 'II.1', start: 0.5, end: 1, shotIds: ['two'] }] } as any,
  { schemaVersion: 1, mediaVersion: 'test-v1', assetTier: 'placeholder', shots: [{ id: 'one', frameCount: 1, authoringFps: 24 }, { id: 'two', frameCount: 1, authoringFps: 24 }] },
)!;

describe('film holds', () => {
  it('adds a reason once and ignores duplicates and unknown reasons', () => {
    const store = createFilmStore(timeline);
    const changes: HoldReason[][] = [];
    store.subscribeHolds(change => changes.push([...change.holds]));

    store.addHold('game');
    store.addHold('game');
    store.addHold('unknown' as HoldReason);

    expect(store.getHolds()).toEqual(['game']);
    expect(changes).toEqual([['game']]);
    expect(Object.isFrozen(store.getHolds())).toBe(true);
  });

  it('releases an absent reason without throwing or notifying', () => {
    const store = createFilmStore(timeline);
    const changes: HoldReason[][] = [];
    store.subscribeHolds(change => changes.push([...change.holds]));

    expect(() => store.releaseHold('menu')).not.toThrow();
    expect(store.getHolds()).toEqual([]);
    expect(changes).toEqual([]);
  });

  it('releases a held reason and can empty the set', () => {
    const store = createFilmStore(timeline);
    store.addHold('game');
    const changes: HoldReason[][] = [];
    store.subscribeHolds(change => changes.push([...change.holds]));

    store.releaseHold('game');

    expect(store.getHolds()).toEqual([]);
    expect(changes).toEqual([[]]);
  });

  it('hands over atomically with one notification that is never empty', () => {
    const store = createFilmStore(timeline);
    store.addHold('game');
    const seen: HoldReason[][] = [];
    store.subscribeHolds(change => seen.push([...change.holds]));

    store.handOverHold('game', 'nameCard');

    expect(store.getHolds()).toEqual(['nameCard']);
    expect(seen).toHaveLength(1);
    expect(seen.every(holds => holds.length > 0)).toBe(true);
  });

  it('treats a hand-over from an absent reason as an add', () => {
    const store = createFilmStore(timeline);
    const changes: HoldReason[][] = [];
    store.subscribeHolds(change => changes.push([...change.holds]));

    store.handOverHold('hub', 'menu');

    expect(store.getHolds()).toEqual(['menu']);
    expect(changes).toEqual([['menu']]);
  });

  it('clears every hold when a seek lands, after the seek progress publishes', () => {
    const store = createFilmStore(timeline);
    store.addHold('game');
    store.addHold('menu');
    const order: string[] = [];
    store.subscribeProgress(transition => order.push(`progress:${transition.cause}`));
    store.subscribeHolds(change => order.push(`holds:${change.cause}:${change.holds.join(',')}`));

    expect(store.seek('II.1')).toBe(true);

    expect(store.getHolds()).toEqual([]);
    expect(order).toEqual(['progress:seek', 'holds:seek:']);
  });
});
