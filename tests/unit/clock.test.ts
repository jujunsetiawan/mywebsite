import { expect, it } from 'vitest';
import { createFilmClock } from '../../src/film/core/clock.ts';

it('excludes overlapping pauses and resumes from the same film time', () => {
  let now = 100;
  const clock = createFilmClock(() => now);
  now = 150;
  expect(clock.now()).toBe(50);
  clock.setPaused('hidden', true);
  now = 200;
  clock.setPaused('offscreen', true);
  clock.setPaused('hidden', false);
  now = 300;
  expect(clock.now()).toBe(50);
  clock.setPaused('offscreen', false);
  now = 320;
  expect(clock.now()).toBe(70);
});
