import type { BeatMap } from './beat-map.ts';
import type { Manifest, ManifestShot } from './manifest-types.ts';

type ResolvedBeat = BeatMap['beats'][number] & { shots: ManifestShot[] };
export interface TimelineFrame {
  act: string;
  beat: string;
  localT: number;
  shot: ManifestShot;
  frame: number;
  /** Ordinal frame in the timeline, including repeated shot occurrences. */
  position: number;
}

const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

export interface Timeline {
  readonly beats: readonly ResolvedBeat[];
  resolve(progress: number): TimelineFrame;
  startOf(beatId: string): number | null;
}

export function buildTimeline(map: BeatMap, manifest: Manifest): Timeline | null {
  if (!map.beats.length) return null;
  const byId = new Map(manifest.shots.map(shot => [shot.id, shot]));
  const beats = map.beats.map((beat) => {
    if (beat.shotIds.length === 0) return null;
    const shots = beat.shotIds.map(id => byId.get(id));
    return shots.every((shot): shot is ManifestShot => shot !== undefined) ? { ...beat, shots } : null;
  });
  if (beats.some(beat => beat === null)) return null;
  const resolved = beats as ResolvedBeat[];
  return {
    beats: resolved,
    startOf: (beatId) => resolved.find(beat => beat.id === beatId)?.start ?? null,
    resolve: (value) => resolveFrame(resolved, clamp(value)),
  };
}

function resolveFrame(beats: readonly ResolvedBeat[], progress: number): TimelineFrame {
  const beat = progress === 1 ? beats.at(-1)! : beats.find(candidate => progress >= candidate.start && progress < candidate.end)!;
  const localT = beat.end === beat.start ? 0 : clamp((progress - beat.start) / (beat.end - beat.start));
  const totalFrames = beat.shots.reduce((sum, shot) => sum + shot.frameCount, 0);
  let frameOffset = Math.min(totalFrames - 1, Math.floor(localT * totalFrames));
  const position = beats.slice(0, beats.indexOf(beat)).reduce((sum, previous) => sum + previous.shots.reduce((n, shot) => n + shot.frameCount, 0), 0) + frameOffset;
  let shot = beat.shots[0]!;
  for (const candidate of beat.shots) {
    if (frameOffset < candidate.frameCount) {
      shot = candidate;
      break;
    }
    frameOffset -= candidate.frameCount;
  }
  return { act: beat.id.split('.')[0]!, beat: beat.id, localT, shot, frame: frameOffset, position };
}
