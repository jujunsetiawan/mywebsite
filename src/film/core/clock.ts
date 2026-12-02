/** Film time in milliseconds, excluding all intervals with a pause reason. */
export function createFilmClock(source: () => number) {
  let started = source();
  let elapsed = 0;
  const pauses = new Set<string>();
  return {
    now: () => elapsed + (pauses.size ? 0 : source() - started),
    setPaused(reason: string, paused: boolean) {
      const wasPaused = pauses.size > 0;
      if (paused) pauses.add(reason);
      else pauses.delete(reason);
      const isPaused = pauses.size > 0;
      if (!wasPaused && isPaused) elapsed += source() - started;
      if (wasPaused && !isPaused) started = source();
    },
  };
}
