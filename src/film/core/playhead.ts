export type InputSource = 'wheel' | 'touch' | 'key' | null;
export type PlayheadCause = 'scroll' | 'resume';

export const DEFAULT_ASSET_NOT_READY_TIMEOUT_MS = 4000;

/** Sample against the active clock; a new frame in the same beat shares its deadline. */
export function createBufferDeadline(timeoutMs = DEFAULT_ASSET_NOT_READY_TIMEOUT_MS, expire: (beat: string) => void) {
  let blocked: { beat: string; since: number; expired: boolean } | undefined;
  const timeout = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_ASSET_NOT_READY_TIMEOUT_MS;
  return {
    timeoutMs: timeout,
    clear() { blocked = undefined; },
    block(beat: string, now: number) {
      if (blocked?.beat !== beat) blocked = { beat, since: now, expired: false };
      if (!blocked.expired && now - blocked.since >= timeout) {
        blocked.expired = true;
        expire(beat);
      }
    },
  };
}

export interface PlayheadUpdate {
  progress: number;
  target: number;
  cause: PlayheadCause;
  inputSource: InputSource;
  settled: boolean;
}

const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

export function spacerHeight(totalWeight: number, viewportUnit: number) {
  const weight = Number.isFinite(totalWeight) && totalWeight > 0 ? totalWeight : 1;
  const unit = Number.isFinite(viewportUnit) && viewportUnit > 0 ? viewportUnit : 1;
  const height = weight * unit;
  return Number.isFinite(height) && height > 0 ? height : 1;
}

export function createScrollGeometry(totalWeight: number, viewportUnit: number) {
  const height = spacerHeight(totalWeight, viewportUnit);
  return {
    spacerHeight: height,
    progressFromScroll: (scrollY: number, viewportHeight: number) => progressFromScroll(scrollY, height, viewportHeight),
    scrollFromProgress: (progress: number, viewportHeight: number) => scrollFromProgress(progress, height, viewportHeight),
  };
}

export function progressFromScroll(scrollY: number, spacer: number, viewportHeight: number) {
  const track = spacer - viewportHeight;
  return track > 0 && Number.isFinite(track) ? clamp(scrollY / track) : 0;
}

export function scrollFromProgress(progress: number, spacer: number, viewportHeight: number) {
  const track = spacer - viewportHeight;
  return track > 0 && Number.isFinite(track) ? clamp(progress) * track : 0;
}

export function chaseProgress(input: {
  current: number;
  target: number;
  elapsedMs: number;
  cause: PlayheadCause;
  source: InputSource;
}): PlayheadUpdate {
  const target = clamp(input.target);
  const elapsed = Math.max(0, Number.isFinite(input.elapsedMs) ? input.elapsedMs : 0);
  const chased = clamp(input.current + (target - input.current) * (1 - Math.exp(-elapsed / 90)));
  const settled = Math.abs(target - chased) < 0.0001;
  return { progress: settled ? target : chased, target, cause: input.cause, inputSource: input.source, settled };
}
