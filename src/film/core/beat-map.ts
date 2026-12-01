import type { Beat } from '../../content/schemas.ts';

export function deriveRanges(beats: readonly Beat[]) {
  const total = totalWeight(beats);
  let cumulative = 0;
  return beats.map(beat => {
    const start = cumulative / total;
    cumulative += beat.scrollWeight;
    const end = cumulative / total;
    if (!(end > start)) throw new Error(`Unrepresentable progress range for ${beat.id}`);
    return { ...beat, start, end };
  });
}
export function totalWeight(beats: readonly Pick<Beat, 'scrollWeight'>[]) {
  const total = beats.reduce((sum, beat) => sum + beat.scrollWeight, 0);
  if (!Number.isFinite(total) || total <= 0) throw new Error('Invalid total beat weight');
  return total;
}
export type BeatMap = { beats: ReturnType<typeof deriveRanges> };

export function isBeatMap(value: unknown): value is BeatMap {
  if (typeof value !== 'object' || value === null || !Array.isArray((value as BeatMap).beats)) return false;
  return (value as BeatMap).beats.every((beat) =>
    typeof beat === 'object' && beat !== null &&
    typeof beat.id === 'string' &&
    Number.isFinite(beat.scrollWeight) && beat.scrollWeight > 0 &&
    Array.isArray(beat.shotIds) && beat.shotIds.length > 0 && beat.shotIds.every(id => typeof id === 'string' && id.length > 0) &&
    Number.isFinite(beat.start) && Number.isFinite(beat.end) && beat.start >= 0 && beat.end <= 1 && beat.end > beat.start,
  );
}
