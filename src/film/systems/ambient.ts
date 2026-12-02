import type { ManifestShot, Quad } from '../core/manifest-types.ts';
import type { Motion } from '../core/store.ts';

export function describeAmbient(shot: ManifestShot, time: number, motion: Motion) {
  const loop = shot.ambient;
  if (!loop) return null;
  if (motion === 'reduced') return { frame: 0, breath: 0, flashRequest: false };
  const seconds = Math.max(0, time) / 1000;
  return {
    frame: Math.floor(seconds * loop.fps) % loop.frameCount,
    breath: Math.sin(seconds * loop.breathFrequency * 2 * Math.PI) * loop.breathAmplitude,
    flashRequest: loop.flashCapable === true,
  };
}

export function breatheQuad(quad: Quad, breath: number): Quad {
  return quad.map(([x, y]) => [(x - 0.5) * (1 + breath) + 0.5, (y - 0.5) * (1 + breath) + 0.5]) as Quad;
}
