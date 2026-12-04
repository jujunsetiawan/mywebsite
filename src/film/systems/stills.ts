interface Beat<Shot> { start: number; end: number; shots: readonly Shot[] }

/** Beat opening shots supply the manifest's frame-zero representative plates. */
export function describeStills<Shot extends { id: string }>(beats: readonly Beat<Shot>[], value: number, width: number) {
  const progress = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const index = progress === 1 ? beats.length - 1 : beats.findIndex(beat => progress < beat.end);
  const beat = beats[index]!;
  const incoming = beat.shots[0]!;
  for (const right of [index, index + 1]) {
    const before = beats[right - 1], after = beats[right];
    if (!before || !after) continue;
    const center = after.start;
    // Each boundary may use at most half of either neighboring beat.
    const half = Math.min(width, before.end - before.start, after.end - after.start) / 2;
    if (progress <= center - half || progress >= center + half) continue;
    const leftShot = before.shots[0]!, rightShot = after.shots[0]!;
    if (leftShot.id === rightShot.id) break;
    const weight = 0.5 + (progress - center) / (2 * half);
    return { index, dominant: progress < center ? leftShot : rightShot,
      plates: [{ shot: leftShot, weight: 1 - weight }, { shot: rightShot, weight }] };
  }
  return { index, dominant: incoming, plates: [{ shot: incoming, weight: 1 }] };
}
