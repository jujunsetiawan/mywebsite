import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { beatMapSchema } from '../../src/content/schemas.ts';
import { deriveRanges, isBeatMap } from '../../src/film/core/beat-map.ts';
import manifest from '../../content/asset-manifest.json';

const { beats } = beatMapSchema.parse(parse(readFileSync(new URL('../../content/beat-map/film.yaml', import.meta.url), 'utf8')));

it('ships one resolving shot per placeholder beat', () => {
  expect(beats.every(b => b.shotIds.length === 1)).toBe(true);
  expect(beats.flatMap(b => b.shotIds).sort()).toEqual(manifest.shots.map(s => s.id).sort());
});

it('normalizes unequal weights into adjacent global ranges', () => {
  const ranges = deriveRanges([1, 3, 6].map(scrollWeight => ({ ...beats[0]!, scrollWeight })));
  expect(ranges.map(({ start, end }) => [start, end])).toEqual([[0, .1], [.1, .4], [.4, 1]]);
});

it.each([{ id: 'VI.1' }, { scrollWeight: 0 }, { scrollWeight: -1 }, { hubLighting: 'sunset' }])(
  'rejects malformed beat %j', edit => {
    expect(beatMapSchema.safeParse({ beats: [{ ...beats[0], ...edit }, ...beats.slice(1)] }).success).toBe(false);
  });

it('rejects a duplicate without removing an act or changing act order', () => {
  const result = beatMapSchema.safeParse({ beats: [beats[0], ...beats] });
  expect(result.success).toBe(false);
  if (!result.success) expect(result.error.issues.map(i => i.message)).toEqual(['Duplicate beat I.1']);
});

it('rejects out-of-sequence acts with otherwise valid unique beats', () => {
  const result = beatMapSchema.safeParse({ beats: [beats[1], beats[0], ...beats.slice(2)] });
  expect(result.success).toBe(false);
  if (!result.success) expect(result.error.issues.map(i => i.message)).toEqual(['Expected acts I–V in order, then offer']);
});

it('rejects weights whose normalized range collapses at floating-point precision', () => {
  expect(() => deriveRanges([1e20, 1].map(scrollWeight => ({ ...beats[0]!, scrollWeight })))).toThrow('Unrepresentable progress range');
});

it('rejects client data with malformed beats before range or timeline work', () => {
  expect(isBeatMap({ beats: [{ ...beats[0], start: 0, end: 1 }] })).toBe(true);
  expect(isBeatMap({ beats: [] })).toBe(false);
  expect(isBeatMap({ beats: [{ id: 'I.1', scrollWeight: 1, shotIds: [], start: 0, end: 1 }] })).toBe(false);
  expect(isBeatMap({ beats: [{ ...beats[0], start: 1, end: 0 }] })).toBe(false);
  expect(isBeatMap({ beats: [{ ...beats[0], start: 0.1, end: 1 }] })).toBe(false);
  expect(isBeatMap({ beats: [{ ...beats[0], start: 0, end: 0.5 }] })).toBe(false);
  expect(isBeatMap({ beats: [
    { ...beats[0], scrollWeight: Number.MAX_VALUE, start: 0, end: 0.5 },
    { ...beats[1], scrollWeight: Number.MAX_VALUE, start: 0.5, end: 1 },
  ] })).toBe(false);
});

it('rejects invalid client crossfade widths on an otherwise valid map', () => {
  const map = { beats: deriveRanges(beats), defaults: { stillCrossfade: 0.08 } };
  expect(isBeatMap(map)).toBe(true);
  for (const stillCrossfade of [undefined, null, '0.08', NaN, Infinity, 0, -0.01, 1.01]) {
    expect(isBeatMap({ ...map, defaults: { stillCrossfade } })).toBe(false);
  }
});
