import { isManifest, type MediaTier } from './manifest-types.ts';
import { isMotion, type FilmStore, type Motion, type PresentationTier } from './store.ts';

export interface Capability {
  mode: PresentationTier;
  tier: MediaTier;
  motion: Motion;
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
