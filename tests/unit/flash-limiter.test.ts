import { expect, it, vi } from 'vitest';
import { createFlashLimiter } from '../../src/film/core/flash-limiter.ts';

it('grants at most one pulse per 500ms window, last grant wins', () => {
  const limiter = createFlashLimiter();
  expect(limiter.request('lightning', 0, 'full')).toMatchObject({ cueId: 'lightning', at: 0, seq: 1 });
  expect(limiter.request('alarm-pulse', 499, 'full')).toBeNull();
  expect(limiter.request('alarm-pulse', 500, 'full')).toMatchObject({ cueId: 'alarm-pulse', at: 500, seq: 2 });
  expect(limiter.log().map(grant => grant.seq)).toEqual([1, 2]);
});

it('denies reduced motion, non-finite times, empty cues and backwards time', () => {
  const limiter = createFlashLimiter();
  expect(limiter.request('lightning', 0, 'reduced')).toBeNull();
  expect(limiter.request('lightning', Number.NaN, 'full')).toBeNull();
  expect(limiter.request('', 0, 'full')).toBeNull();
  expect(limiter.request('lightning', 1000, 'full')).not.toBeNull();
  expect(limiter.request('lightning', 900, 'full')).toBeNull();
});

it('reports grants and keeps a bounded immutable log', () => {
  const onGrant = vi.fn();
  const limiter = createFlashLimiter({ logLimit: 2, onGrant });
  for (let i = 0; i < 3; i++) limiter.request('alarm-pulse', i * 500, 'full');
  const log = limiter.log();
  expect(onGrant).toHaveBeenCalledTimes(3);
  expect(log).toHaveLength(2);
  expect(Object.isFrozen(log)).toBe(true);
  expect(Object.isFrozen(log[0])).toBe(true);
});
