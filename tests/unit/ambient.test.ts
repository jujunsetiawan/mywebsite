import { expect, it } from 'vitest';
import { describeAmbient } from '../../src/film/systems/ambient.ts';

const shot = { id: 'test', frameCount: 1, authoringFps: 24, ambient: { id: 'grain', frameCount: 8, fps: 4, breathAmplitude: 0.02, breathFrequency: 1, flashCapable: true } };

it('uses declared time deterministically and bounds camera breath', () => {
  expect(describeAmbient(shot, 250, 'full')).toEqual({ frame: 1, breath: 0.02, flashRequest: true });
  expect(describeAmbient(shot, 250, 'full')).toEqual(describeAmbient(shot, 250, 'full'));
  expect(describeAmbient(shot, 1000, 'reduced')).toEqual({ frame: 0, breath: 0, flashRequest: false });
  expect(describeAmbient({ id: 'plain', frameCount: 1, authoringFps: 24 }, 250, 'full')).toBeNull();
});
