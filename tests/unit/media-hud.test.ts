import { expect, it } from 'vitest';
import { percentile, measureTransfers } from '../../src/film/adapters/media-hud.ts';

it('reports nearest-rank percentiles without changing the source samples', () => {
  const samples = [40, 10, 20, 30];
  expect(percentile(samples, 0.5)).toBe(20);
  expect(percentile(samples, 0.95)).toBe(40);
  expect(samples).toEqual([40, 10, 20, 30]);
  expect(percentile([], 0.5)).toBe(0);
});

it('sums resource timing transfer sizes for player fetches including retries and cache hits', () => {
  const entries = [
    { name: 'https://example.test/media/v1/a', initiatorType: 'fetch', startTime: 20, transferSize: 400 },
    { name: 'https://example.test/media/v1/a', initiatorType: 'fetch', startTime: 30, transferSize: 0 },
    { name: 'https://example.test/media/v1/b', initiatorType: 'fetch', startTime: 40, transferSize: 100 },
    { name: 'https://example.test/media/v1/a', initiatorType: 'fetch', startTime: 5, transferSize: 999 },
    { name: 'https://example.test/other', initiatorType: 'fetch', startTime: 40, transferSize: 999 },
    { name: 'https://example.test/media/v1/b', initiatorType: 'img', startTime: 40, transferSize: 999 },
  ];
  expect(measureTransfers(entries, new Set(['https://example.test/media/v1/a', 'https://example.test/media/v1/b']), 10)).toEqual({ bytes: 500, entries: 3 });
});
