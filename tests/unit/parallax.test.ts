import { expect, it } from 'vitest';
import * as parallax from '../../src/film/systems/parallax.ts';

it('keeps an exact-fit background covering all four edges at either scrub endpoint', () => {
  const viewport = { x: 0, y: 0, width: 960, height: 540, drawableWidth: 960, drawableHeight: 540 };
  for (const progress of [0, 1]) for (const time of [1750, 5300]) {
    const base = parallax.translateLayer(viewport, { depth: 0, factor: 1 }, progress, time, true);
    expect(base.x).toBeLessThan(0);
    expect(base.y).toBeLessThan(0);
    expect(base.x + base.width).toBeGreaterThan(960);
    expect(base.y + base.height).toBeGreaterThan(540);
  }
});

it('projects repeatable, bounded offsets with distinct depth and authored speeds', () => {
  const viewport = { x: -20, y: 0, width: 1000, height: 540, drawableWidth: 960, drawableHeight: 540 };
  const layers = [{ depth: 0.9, factor: 1 }, { depth: 0.1, factor: 1 }, { depth: 0, factor: 0 }];
  const at = (p: number, t: number) => layers.map(layer => parallax.translateLayer(viewport, layer, p, t));
  const forward = at(0.8, 300);
  expect(Math.abs(forward[1]!.x - viewport.x)).toBeGreaterThan(Math.abs(forward[0]!.x - viewport.x));
  expect(forward[2]).toEqual(viewport);
  expect(at(0.8, 900)).not.toEqual(forward);
  at(0.9, 300);
  expect(at(0.8, 300)).toEqual(forward);
  expect(Math.abs(forward[1]!.x - viewport.x)).toBeLessThan(20);
});
