import type { FilmSnapshot } from '../core/store.ts';
import type { TimelineFrame } from '../core/timeline.ts';
import { aspectRatio, resolveViewport } from '../core/viewport.ts';
import type { FrameSystem, StageGeometry } from './frame.ts';
import type { FlashDraw } from './flash.ts';
import { describeAmbient } from './ambient.ts';
export type { StageGeometry } from './frame.ts';

export interface PlaceholderDraw {
  color: string;
  frame: number;
  drawableWidth: number;
  drawableHeight: number;
  ambient?: ReturnType<typeof describeAmbient>;
  flash?: FlashDraw | null;
}

const COLORS: Record<string, string> = {
  'act-one': '#18233d',
  'act-two': '#21364a',
  'act-three': '#3b2c45',
  'act-four': '#574333',
  'act-five': '#4b5640',
  offer: '#5c3b32',
};

export function describePlaceholderFrame(
  frame: TimelineFrame,
  state: Readonly<FilmSnapshot>,
  geometry: StageGeometry,
): PlaceholderDraw | null {
  if (!Number.isFinite(geometry.stageWidth) || !Number.isFinite(geometry.stageHeight) || !Number.isFinite(geometry.dpr)) return null;
  try {
    const viewport = resolveViewport({
      frameWidth: aspectRatio(state.aspect),
      frameHeight: 1,
      stageWidth: geometry.stageWidth,
      stageHeight: geometry.stageHeight,
      dpr: geometry.dpr,
      fit: 'cover',
    });
    return { color: COLORS[frame.shot.id] ?? '#1d1d1d', frame: frame.frame, drawableWidth: viewport.drawableWidth, drawableHeight: viewport.drawableHeight };
  } catch {
    return null;
  }
}

export const describeSequenceFrame: FrameSystem<PlaceholderDraw | null> = ({ timeline, state, geometry, time }) => {
  const frame = timeline.resolve(state.progress);
  const draw = describePlaceholderFrame(frame, state, geometry);
  return draw ? { ...draw, ambient: describeAmbient(frame.shot, time, state.motion) } : null;
};
