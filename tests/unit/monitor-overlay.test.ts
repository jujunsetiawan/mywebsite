import { describe, expect, it } from 'vitest';
import { isMonitorFrames, type MonitorFrames } from '../../src/film/core/manifest-types.ts';
import { monitorMatrix, resolveViewport } from '../../src/film/core/viewport.ts';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { selectMonitorQuad } from '../../src/film/systems/overlays.ts';
import { breatheQuad } from '../../src/film/systems/ambient.ts';

describe('monitor geometry', () => {
  it('scales monitor coordinates around the stage center with the picture', () => {
    expect(breatheQuad([[0, 0], [1, 0], [1, 1], [0, 1]], 0.02)).toEqual([[-0.010000000000000009, -0.010000000000000009], [1.01, -0.010000000000000009], [1.01, 1.01], [-0.010000000000000009, 1.01]]);
  });
  const quad = [[0.2, 0.2], [0.8, 0.25], [0.75, 0.8], [0.25, 0.75]];
  it('validates frame data and rejects collapsed quads', () => {
    expect(isMonitorFrames({ frames: [quad] }, 1)).toBe(true);
    expect(isMonitorFrames({ frames: [[[0, 0], [0, 0], [0, 0], [0, 0]]] }, 1)).toBe(false);
  });
  it('selects the timeline frame reversibly and hides absent data', () => {
    const timeline = buildTimeline({ beats: [
      { id: 'III.1', start: 0, end: 1, scrollWeight: 1, shotIds: ['monitor'], holdReason: 'none', hubLighting: 'night-clear', cueIds: [] },
    ] }, { schemaVersion: 1, mediaVersion: 'test', assetTier: 'placeholder', shots: [
      { id: 'monitor', frameCount: 3, authoringFps: 24, monitorFrames: '/film-frames/test.json' },
    ] })!;
    const data: MonitorFrames = { frames: [
      [[0.1, 0.1], [0.8, 0.1], [0.8, 0.8], [0.1, 0.8]],
      [[0.2, 0.1], [0.8, 0.1], [0.8, 0.8], [0.2, 0.8]],
      [[0.3, 0.1], [0.8, 0.1], [0.8, 0.8], [0.3, 0.8]],
    ] };
    expect([0.1, 0.5, 0.9, 0.5, 0.1].map(progress => selectMonitorQuad(timeline.resolve(progress), data)))
      .toEqual([data.frames[0], data.frames[1], data.frames[2], data.frames[1], data.frames[0]]);
    expect(selectMonitorQuad(timeline.resolve(0.5), undefined)).toBeNull();
  });
  it.each([
    { fit: 'letterbox' as const, stageWidth: 390, stageHeight: 844, dpr: 1 },
    { fit: 'letterbox' as const, stageWidth: 844, stageHeight: 390, dpr: 3 },
    { fit: 'cover' as const, stageWidth: 390, stageHeight: 844, dpr: 2 },
    { fit: 'cover' as const, stageWidth: 844, stageHeight: 390, dpr: 1.5 },
  ])('projects every corner in CSS pixels for $fit, $stageWidth x $stageHeight, DPR $dpr', ({ fit, stageWidth, stageHeight, dpr }) => {
    const viewport = resolveViewport({ frameWidth: 16, frameHeight: 9, stageWidth, stageHeight, dpr, fit });
    const scale = fit === 'cover' ? Math.max(stageWidth / 16, stageHeight / 9) : Math.min(stageWidth / 16, stageHeight / 9);
    const left = (stageWidth - 16 * scale) / 2;
    const top = (stageHeight - 9 * scale) / 2;
    expect(viewport.drawableWidth).toBe(stageWidth * dpr);
    expect(viewport.drawableHeight).toBe(stageHeight * dpr);
    const matrix = monitorMatrix(quad as [[number, number], [number, number], [number, number], [number, number]], viewport, 100, 100)!;
    for (const [i, [x, y]] of [[0, 0], [100, 0], [100, 100], [0, 100]].entries()) {
      const w = matrix[3]! * x! + matrix[7]! * y! + matrix[15]!;
      expect(Math.abs((matrix[0]! * x! + matrix[4]! * y! + matrix[12]!) / w - (left + quad[i]![0]! * 16 * scale))).toBeLessThan(1);
      expect(Math.abs((matrix[1]! * x! + matrix[5]! * y! + matrix[13]!) / w - (top + quad[i]![1]! * 9 * scale))).toBeLessThan(1);
    }
  });
});
