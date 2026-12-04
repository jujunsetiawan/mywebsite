import { expect, it } from 'vitest';
import { describeStills } from '../../src/film/systems/stills.ts';
import { beatMapSchema } from '../../src/content/schemas.ts';

const beat = (start: number, end: number, id: string) => ({ start, end, shots: [{ id }, { id: `${id}-unused` }] });
const beats = [beat(0, 0.5, 'a'), beat(0.5, 0.51, 'b'), beat(0.51, 1, 'c')];
const sample = (progress: number) => describeStills(beats, progress, 0.04).plates.map(({ shot, weight }) => [shot.id, Math.round(weight * 100)]);

it('uses the representative shot, centered weights, and disjoint windows in either direction', () => {
  const grid = [-1, 0.495, 0.4975, 0.5, 0.5025, 0.505, 0.5075, 0.51, 1, 2];
  const expected = [[['a', 100]], [['a', 100]], [['a', 75], ['b', 25]], [['a', 50], ['b', 50]],
    [['a', 25], ['b', 75]], [['b', 100]], [['b', 75], ['c', 25]], [['b', 50], ['c', 50]], [['c', 100]], [['c', 100]]];
  expect(grid.map(sample)).toEqual(expected);
  expect(grid.toReversed().map(sample)).toEqual(expected.toReversed());
  expect(describeStills(beats, 0.5, 0.04).dominant.id).toBe('b');
});

it('defaults to a 0.04 track-wide fade and rejects non-progress values', () => {
  const beats = ['I.1', 'II.1', 'III.1', 'IV.1', 'V.1', 'offer'].map(id => ({
    id, scrollWeight: 1, shotIds: ['shot'], holdReason: 'none', hubLighting: 'dawn', cueIds: [],
  }));
  expect(beatMapSchema.parse({ beats })).toMatchObject({ defaults: { stillCrossfade: 0.04 } });
  expect(beatMapSchema.safeParse({ beats, defaults: { stillCrossfade: 1.1 } }).success).toBe(false);
  const result = describeStills([beat(0, 0.5, 'a'), beat(0.5, 1, 'b')], 0.49, 0.04);
  expect(result.plates[1]?.weight).toBeCloseTo(0.25);
  expect(result.plates.reduce((sum, plate) => sum + plate.weight, 0)).toBe(1);
});
