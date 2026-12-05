import { isManifest, type MediaTier } from './manifest-types.ts';
import { isMotion, type FilmStore, type Motion, type PresentationTier } from './store.ts';

export interface Capability {
  mode: PresentationTier;
  tier: MediaTier;
  motion: Motion;
}

export interface CapabilityPolicy { deadlineMs: number; memoryFloorGiB: number; phoneShortEdgePx: number; maxMeanMs: number }
export const DEFAULT_CAPABILITY_POLICY: Readonly<CapabilityPolicy> = Object.freeze({ deadlineMs: 2500, memoryFloorGiB: 1, phoneShortEdgePx: 700, maxMeanMs: 1000 / 30 });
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
      policy[key] = value;
    }
    return policy;
  } catch { return DEFAULT_CAPABILITY_POLICY; }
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
