import type { FilmSnapshot } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';
import type { FrameSystem } from './frame.ts';
import type { MonitorFrames, Quad } from '../core/manifest-types.ts';
import type { TimelineFrame } from '../core/timeline.ts';

export function selectMonitorQuad(frame: TimelineFrame, data: MonitorFrames | undefined): Quad | null {
  return frame.shot.monitorFrames && data ? data.frames[frame.frame] ?? null : null;
}

export interface PlaceholderOverlay { counter: string; tint: string; opacity: number }

export function describeOverlay(timeline: Timeline, state: Readonly<FilmSnapshot>, _time: number): PlaceholderOverlay {
  const frame = timeline.resolve(state.progress);
  const index = timeline.beats.findIndex(beat => beat.id === frame.beat);
  return { counter: `${index + 1} / ${timeline.beats.length}`, tint: '#ffffff', opacity: 0.08 * frame.localT };
}

export const describeOverlayFrame: FrameSystem<PlaceholderOverlay> = ({ timeline, state, time }) =>
  describeOverlay(timeline, state, time);
