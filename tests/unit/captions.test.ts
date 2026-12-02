import { expect, it } from 'vitest';
import { captionPosition } from '../../src/film/adapters/captions.ts';

it('maps beat-local progress to a cue and reversibly revealed words, including the endpoint', () => {
  expect(captionPosition(0, [4, 3])).toEqual({ cue: 0, words: 1 });
  expect(captionPosition(0.25, [4, 3])).toEqual({ cue: 0, words: 2 });
  expect(captionPosition(0.5, [4, 3])).toEqual({ cue: 1, words: 1 });
  expect(captionPosition(1, [4, 3])).toEqual({ cue: 1, words: 3 });
});

it('shows the final word before each cue ends and reverses across boundaries', () => {
  const counts = [4, 1, 3];
  expect(captionPosition(0, counts)).toEqual({ cue: 0, words: 1 });
  expect(captionPosition(0.30, counts)).toEqual({ cue: 0, words: 4 });
  expect(captionPosition(1 / 3, counts)).toEqual({ cue: 1, words: 1 });
  expect(captionPosition(0.60, counts)).toEqual({ cue: 1, words: 1 });
  expect(captionPosition(2 / 3, counts)).toEqual({ cue: 2, words: 1 });
  expect(captionPosition(0.95, counts)).toEqual({ cue: 2, words: 3 });
  expect(captionPosition(1, counts)).toEqual({ cue: 2, words: 3 });
  expect(captionPosition(0.70, counts)).toEqual({ cue: 2, words: 1 });
  expect(captionPosition(0.60, counts)).toEqual({ cue: 1, words: 1 });
  expect(captionPosition(0.30, counts)).toEqual({ cue: 0, words: 4 });
});
