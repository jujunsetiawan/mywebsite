import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/film/core/timeline.ts';

const map = {
  beats: [
    { id: 'I.1', start: 0, end: 0.5, shotIds: ['one', 'two'] },
    { id: 'II.1', start: 0.5, end: 1, shotIds: ['three'] },
  ],
} as any;
const manifest = {
  schemaVersion: 1 as const,
  mediaVersion: 'test-v1',
  assetTier: 'placeholder' as const,
  shots: [
    { id: 'one', frameCount: 2, authoringFps: 24 },
    { id: 'two', frameCount: 3, authoringFps: 24 },
    { id: 'three', frameCount: 4, authoringFps: 24 },
  ],
};

describe('timeline', () => {
  it('assigns distinct sequence positions to repeated shots', () => {
    const repeated = buildTimeline({ beats: [
      { id: 'I.1', start: 0, end: 0.5, shotIds: ['one', 'two'] },
      { id: 'I.2', start: 0.5, end: 1, shotIds: ['one'] },
    ] } as any, manifest)!;
    expect(repeated.resolve(0).position).toBe(0);
    expect(repeated.resolve(0.5)).toMatchObject({ shot: manifest.shots[0], frame: 0, position: 5 });
    expect(repeated.resolve(1).position).toBe(6);
  });
  it('resolves beat boundaries, multi-shot allocation, and final inclusive frame', () => {
    const timeline = buildTimeline(map, manifest)!;
    expect(timeline.resolve(0)).toMatchObject({ act: 'I', beat: 'I.1', localT: 0, shot: manifest.shots[0], frame: 0 });
    expect(timeline.resolve(0.2)).toMatchObject({ shot: manifest.shots[1], frame: 0 });
    expect(timeline.resolve(0.5)).toMatchObject({ act: 'II', beat: 'II.1', localT: 0, shot: manifest.shots[2], frame: 0 });
    expect(timeline.resolve(1)).toMatchObject({ shot: manifest.shots[2], frame: 3 });
  });

  it('returns a beat start and refuses unresolved shot references', () => {
    expect(buildTimeline(map, manifest)?.startOf('II.1')).toBe(0.5);
    expect(buildTimeline({ beats: [{ ...map.beats[0], shotIds: ['missing'] }] } as any, manifest)).toBeNull();
    expect(buildTimeline({ beats: [{ ...map.beats[0], shotIds: [] }] } as any, manifest)).toBeNull();
    expect(buildTimeline({ beats: [] } as any, manifest)).toBeNull();
  });
});
