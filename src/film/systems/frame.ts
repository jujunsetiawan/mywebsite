import type { FilmSnapshot } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';

export interface StageGeometry { stageWidth: number; stageHeight: number; dpr: number }

/** Immutable inputs shared by progress-driven, side-effect-free frame systems. */
export interface FrameContext {
  readonly timeline: Timeline;
  readonly state: Readonly<FilmSnapshot>;
  readonly geometry: Readonly<StageGeometry>;
  readonly time: number;
}

export type FrameSystem<Description> = (context: Readonly<FrameContext>) => Description;
