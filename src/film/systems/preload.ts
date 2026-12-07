import type { Aspect, ManifestShot, MediaShot } from '../core/manifest-types.ts';
import type { Timeline } from '../core/timeline.ts';

export interface PreloadPlan {
  shots: string[];
  chunks: { shot: string; chunk: number }[];
  plates: string[];
  fallbackShots?: string[];
}

// A fixed, direction-independent window preserves the same plan after a reverse seek.
export const PRELOAD_BEHIND_FRAMES = 24;
export const PRELOAD_AHEAD_FRAMES = 48;

function hasMedia(shot: ManifestShot): shot is MediaShot {
  return 'chunkCount' in shot && 'plates' in shot;
}

/** Plan from the resolved position, so forward and reverse seeks agree. */
export function planPreload(timeline: Timeline, progress: number, aspect: Aspect): PreloadPlan {
  const current = timeline.resolve(progress);
  const beatIndex = timeline.beats.findIndex(beat => beat.id === current.beat);
  const actOf = (beat: typeof timeline.beats[number]) => {
    const shot = beat.shots[0];
    return shot && hasMedia(shot) ? shot.act : beat.id.split('.')[0]!;
  };
  const acts = [...new Set(timeline.beats.map(actOf))];
  const actIndex = acts.indexOf(actOf(timeline.beats[beatIndex]!));
  const selectedActs = new Set(acts.slice(actIndex, actIndex + 2));
  const shots = new Map<string, MediaShot>();
  for (const beat of timeline.beats) {
    if (!selectedActs.has(actOf(beat))) continue;
    for (const shot of beat.shots) if (hasMedia(shot)) shots.set(shot.id, shot);
  }
  const plates = new Set<string>();
  const fallbackShots = new Set<string>();
  const addFallback = (beat: typeof timeline.beats[number]) => {
    const primary = beat.shots[0];
    if (primary && hasMedia(primary)) fallbackShots.add(primary.id);
    for (const shot of beat.shots) if (hasMedia(shot)) plates.add(shot.plates[aspect]);
  };
  timeline.beats.slice(beatIndex, beatIndex + 2).forEach(addFallback);
  const first = Math.max(0, current.position - PRELOAD_BEHIND_FRAMES);
  const last = current.position + PRELOAD_AHEAD_FRAMES;
  const chunks: PreloadPlan['chunks'] = [];
  const seen = new Set<string>();
  let start = 0;
  for (const beat of timeline.beats) {
    for (const shot of beat.shots) {
      const end = start + shot.frameCount - 1;
      if (hasMedia(shot) && end >= first && start <= last) {
        const from = Math.floor((Math.max(first, start) - start) / shot.chunkSize);
        const to = Math.floor((Math.min(last, end) - start) / shot.chunkSize);
        for (let chunk = from; chunk <= to && chunk < shot.chunkCount; chunk++) {
          const key = `${shot.id}:${chunk}`;
          if (!seen.has(key)) { seen.add(key); chunks.push({ shot: shot.id, chunk }); }
        }
        if (start > current.position) addFallback(beat);
      }
      start = end + 1;
    }
  }
  return {
    shots: [...shots.keys()],
    chunks,
    plates: [...plates],
    fallbackShots: [...fallbackShots],
  };
}
