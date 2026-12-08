import { isManifest, type MediaTier } from './manifest-types.ts';
import { isMotion, type FilmStore, type Motion, type PresentationTier } from './store.ts';

export interface Capability {
  mode: PresentationTier;
  tier: MediaTier;
  motion: Motion;
}

export interface CapabilityPolicy {
  deadlineMs: number; memoryFloorGiB: number; phoneShortEdgePx: number; maxMeanMs: number;
  scrubWindowMs: number; scrubDropShare: number; scrubCooldownMs: number;
}
export const DEFAULT_CAPABILITY_POLICY: Readonly<CapabilityPolicy> = Object.freeze({
  deadlineMs: 2500, memoryFloorGiB: 1, phoneShortEdgePx: 700, maxMeanMs: 1000 / 30,
  scrubWindowMs: 2000, scrubDropShare: 0.25, scrubCooldownMs: 3000,
});
export interface CapabilityHints { deviceMemory?: number; saveData?: boolean; userAgent?: string }
export interface CapabilityRecommendation { mode: PresentationTier; tier: MediaTier; uaLabel: string }

export function readCapabilityPolicy(raw?: string): CapabilityPolicy {
  try {
    const input = JSON.parse(raw ?? '{}');
    const policy = { ...DEFAULT_CAPABILITY_POLICY };
    for (const key of Object.keys(policy) as (keyof CapabilityPolicy)[]) {
      const value = input?.[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
      if (key === 'deadlineMs' && (!Number.isInteger(value) || value > 2_147_483_647)) continue;
      if (key === 'phoneShortEdgePx' && !Number.isSafeInteger(value)) continue;
      if ((key === 'scrubWindowMs' || key === 'scrubCooldownMs') && !Number.isSafeInteger(value)) continue;
      if (key === 'scrubDropShare' && value > 1) continue;
      policy[key] = value;
    }
    return policy;
  } catch { return DEFAULT_CAPABILITY_POLICY; }
}

const SLOW_PAINT_MS = 1000 / 30 + 1; // Allow 1 ms for clock/frame-boundary jitter.

/** Slide over eligible scrub time, but use elapsed wall time for cooldown. */
export function createScrubMonitor({ scrubWindowMs, scrubDropShare, scrubCooldownMs } = DEFAULT_CAPABILITY_POLICY) {
  let previous: number | undefined;
  let elapsed = 0, drops = 0, stepAt = -Infinity;
  const intervals: { ms: number; slow: boolean }[] = [];
  const clear = () => { previous = undefined; elapsed = drops = intervals.length = 0; };
  return {
    breakContinuity() { previous = undefined; },
    clearWindow: clear,
    reset() { clear(); stepAt = -Infinity; },
    paint(now: number, tier: MediaTier): MediaTier | null {
      if (tier === '540') return null;
      const ms = previous === undefined ? 0 : now - previous;
      previous = now;
      if (!(ms > 0 && ms < scrubWindowMs)) return null;
      const slow = ms > SLOW_PAINT_MS;
      intervals.push({ ms, slow });
      elapsed += ms;
      if (slow) drops++;
      while (elapsed - intervals[0]!.ms >= scrubWindowMs) {
        const first = intervals.shift()!;
        elapsed -= first.ms;
        if (first.slow) drops--;
      }
      if (elapsed < scrubWindowMs || drops <= intervals.length * scrubDropShare || now - stepAt < scrubCooldownMs) return null;
      stepAt = now;
      clear();
      return tier === '1080' ? '720' : '540';
    },
  };
}

export function stageShortEdge(width: number, height: number, viewportWidth: number, viewportHeight: number): number {
  return width > 0 && height > 0 ? Math.min(width, height) : Math.min(viewportWidth, viewportHeight);
}

export function recommendCapability(edge: number, mean: number | null, hints: CapabilityHints, policy = DEFAULT_CAPABILITY_POLICY): CapabilityRecommendation {
  const { deviceMemory, saveData, userAgent: ua = '' } = hints;
  const lowMemory = deviceMemory !== undefined && Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= policy.memoryFloorGiB;
  const pass = mean !== null && Number.isFinite(mean) && mean >= 0 && mean <= policy.maxMeanMs;
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? 'Edge' : /(?:OPR|OPiOS)\//.test(ua) ? 'Opera' : /(?:Firefox|FxiOS)\//.test(ua) ? 'Firefox' : /(?:Chrome|CriOS)\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Other';
  const os = /iPhone|iPad|iPod|Macintosh.*Mobile\//.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Macintosh|Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
  return { mode: pass && !lowMemory && saveData !== true ? 'cinematic' : 'lite', tier: edge > 0 && edge < policy.phoneShortEdgePx ? '720' : '1080', uaLabel: `${browser} / ${os}` };
}

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface MotionPreferenceSource {
  readonly matches: boolean;
  subscribe(listener: (matches: boolean) => void): () => void;
}

const osMotion = (matches?: boolean): Motion => matches ? 'reduced' : 'full';
const resolveMotion = (source?: MotionPreferenceSource, saved?: unknown): Motion =>
  isMotion(saved) ? saved : osMotion(source?.matches);

export function resolveCapability(manifest: unknown, source?: MotionPreferenceSource, saved?: unknown): Capability | null {
  if (!isManifest(manifest)) return null;
  return { mode: 'cinematic', tier: '540', motion: resolveMotion(source, saved) };
}

export function connectMotion(store: FilmStore, source: MotionPreferenceSource | undefined, saved: unknown, persist: (motion: Motion) => void): () => void {
  store.setMotion(resolveMotion(source, saved));
  let stopObserving = !isMotion(saved) ? source?.subscribe(matches => store.setMotion(osMotion(matches))) : undefined;
  const stopPersisting = store.subscribeExplicitMotion(motion => {
    stopObserving?.();
    stopObserving = undefined;
    persist(motion);
  });
  return () => { stopObserving?.(); stopPersisting(); };
}
