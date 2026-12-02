import type { FilmSnapshot } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';
import type { FrameSystem } from './frame.ts';

export interface PlaceholderOverlay { counter: string; tint: string; opacity: number }

export function describeOverlay(timeline: Timeline, state: Readonly<FilmSnapshot>, _time: number): PlaceholderOverlay {
  const frame = timeline.resolve(state.progress);
  const index = timeline.beats.findIndex(beat => beat.id === frame.beat);
  return { counter: `${index + 1} / ${timeline.beats.length}`, tint: '#ffffff', opacity: 0.08 * frame.localT };
}

export const describeOverlayFrame: FrameSystem<PlaceholderOverlay> = ({ timeline, state, time }) =>
  describeOverlay(timeline, state, time);
