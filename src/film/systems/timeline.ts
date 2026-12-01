import type { BeatMap } from '../core/beat-map.ts';
import type { Manifest } from '../core/manifest-types.ts';

/** Resolve all shot references before exposing a usable timeline. */
export function loadTimeline(map: BeatMap, manifest: Manifest) {
  const shots = new Map(manifest.shots.map(shot => [shot.id, shot]));
  if (map.beats.some(beat => beat.shotIds.some(id => !shots.has(id)))) return null;
  return map.beats.map(beat => ({ ...beat, shots: beat.shotIds.map(id => shots.get(id)!) }));
}
