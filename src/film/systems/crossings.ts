import type { FilmCause } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';

export type FilmTransition =
  | { type: 'seeked'; from: number; to: number }
  | { type: 'beat-crossed'; beat: string; direction: 'forward' | 'backward'; progress: number };

export function describeTransitions(timeline: Timeline, from: number, to: number, cause: FilmCause): FilmTransition[] {
  if (cause === 'seek') return [{ type: 'seeked', from, to }];
  if (cause !== 'scroll' || from === to) return [];
  const forward = to > from;
  const boundaries = timeline.beats.slice(1).filter(beat => forward
    ? from < beat.start && beat.start <= to
    : to < beat.start && beat.start <= from);
  if (!forward) boundaries.reverse();
  return boundaries.map(beat => ({ type: 'beat-crossed', beat: beat.id, direction: forward ? 'forward' : 'backward', progress: beat.start }));
}
