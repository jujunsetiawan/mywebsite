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
export type BeatMap = { beats: ReturnType<typeof deriveRanges>; defaults?: { stillCrossfade: number } };

export function isBeatMap(value: unknown): value is BeatMap {
  if (typeof value !== 'object' || value === null || !Array.isArray((value as BeatMap).beats)) return false;
  const beats = (value as BeatMap).beats;
  const defaults = (value as BeatMap).defaults;
  if (defaults !== undefined && (!defaults || !Number.isFinite(defaults.stillCrossfade) || defaults.stillCrossfade <= 0 || defaults.stillCrossfade > 1)) return false;
  if (!beats.length) return false;
  let previousEnd = 0;
  const ids = new Set<string>();
  for (const beat of beats) {
    if (
      typeof beat !== 'object' || beat === null ||
      typeof beat.id !== 'string' || ids.has(beat.id) ||
      !Number.isFinite(beat.scrollWeight) || beat.scrollWeight <= 0 ||
      !Array.isArray(beat.shotIds) || !beat.shotIds.length || !beat.shotIds.every(id => typeof id === 'string' && id.length > 0) ||
      !Number.isFinite(beat.start) || !Number.isFinite(beat.end) || beat.start !== previousEnd || beat.end <= beat.start || beat.end > 1
    ) return false;
    ids.add(beat.id);
    previousEnd = beat.end;
  }
  if (previousEnd !== 1) return false;
  try {
    totalWeight(beats);
  } catch {
    return false;
  }
  return true;
}
