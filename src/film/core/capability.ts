import { isManifest, type MediaTier } from './manifest-types.ts';
import type { Motion } from './store.ts';

export interface Capability {
  mode: 'cinematic';
  tier: MediaTier;
  motion: Motion;
}

export function resolveCapability(manifest: unknown): Capability | null {
  if (!isManifest(manifest)) return null;
  return { mode: 'cinematic', tier: '540', motion: 'full' };
}
