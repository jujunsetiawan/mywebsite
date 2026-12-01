import { describe, expect, it } from 'vitest';
import {
  chaseProgress,
  createScrollGeometry,
  progressFromScroll,
  scrollFromProgress,
  spacerHeight,
} from '../../src/film/core/playhead.ts';

describe('playhead geometry', () => {
  it('derives a finite spacer from total beat weight and viewport unit', () => {
    expect(spacerHeight(8, 100)).toBe(800);
    expect(spacerHeight(8, Number.NaN)).toBe(8);
    expect(spacerHeight(Number.MAX_VALUE, Number.MAX_VALUE)).toBe(1);
  });

  it('converts between clamped scroll and normalized progress', () => {
    expect(progressFromScroll(450, 1000, 100)).toBe(0.5);
    expect(progressFromScroll(-10, 1000, 100)).toBe(0);
    expect(progressFromScroll(2000, 1000, 100)).toBe(1);
    expect(progressFromScroll(10, 100, 100)).toBe(0);
    expect(scrollFromProgress(0.5, 1000, 100)).toBe(450);
  });

  it('keeps the mount viewport unit while later viewport geometry changes', () => {
    const geometry = createScrollGeometry(8, 100);
    expect(geometry.spacerHeight).toBe(800);
    expect(geometry.scrollFromProgress(0.5, 200)).toBe(300);
  });
});

describe('playhead chase', () => {
  it('eases toward the native target and reports scroll metadata', () => {
    expect(chaseProgress({ current: 0, target: 1, elapsedMs: 16, cause: 'scroll', source: 'wheel' }))
      .toEqual(expect.objectContaining({ cause: 'scroll', inputSource: 'wheel', progress: expect.any(Number) }));
    expect(chaseProgress({ current: 0, target: 1, elapsedMs: 16, cause: 'scroll', source: 'wheel' }).progress)
      .toBeGreaterThan(0);
    expect(chaseProgress({ current: 0, target: 1, elapsedMs: 16, cause: 'scroll', source: 'wheel' }).progress)
      .toBeLessThan(1);
    expect(chaseProgress({ current: 0, target: 1, elapsedMs: 16, cause: 'scroll', source: 'wheel' }))
      .toMatchObject({ cause: 'scroll', inputSource: 'wheel' });
  });

  it('lands exactly on the target once easing is settled', () => {
    expect(chaseProgress({ current: 0.99999, target: 1, elapsedMs: 16, cause: 'scroll', source: 'wheel' }))
      .toMatchObject({ progress: 1, settled: true });
  });

  it('preserves current normalized progress when geometry is recomputed', () => {
    expect(scrollFromProgress(0.4, 1600, 400)).toBe(480);
  });
});
