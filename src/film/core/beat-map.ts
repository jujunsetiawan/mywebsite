import type { Beat } from '../../content/schemas.ts';

export function deriveRanges(beats: readonly Beat[]) {
  const total = beats.reduce((sum, beat) => sum + beat.scrollWeight, 0);
  let cumulative = 0;
  return beats.map(beat => {
    const start = cumulative / total;
    cumulative += beat.scrollWeight;
    const end = cumulative / total;
    if (!(end > start)) throw new Error(`Unrepresentable progress range for ${beat.id}`);
    return { ...beat, start, end };
  });
}
export type BeatMap = { beats: ReturnType<typeof deriveRanges> };
