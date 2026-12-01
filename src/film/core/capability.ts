import { isManifest } from './manifest-types.ts';
import type { AssetTier, Motion } from './store.ts';

export interface Capability {
  mode: 'cinematic';
  tier: AssetTier;
  motion: Motion;
}

export function resolveCapability(manifest: unknown): Capability | null {
  if (!isManifest(manifest)) return null;
  return { mode: 'cinematic', tier: manifest.assetTier, motion: 'full' };
}
