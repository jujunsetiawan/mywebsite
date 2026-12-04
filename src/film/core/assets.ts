import type { Aspect, MediaTier } from './manifest-types.ts';
import type { Motion } from './store.ts';

type StillAsset = 'plate' | 'layers';
export type FilmAsset = { kind: 'sequence'; aspect: Aspect; tier: MediaTier } | { kind: StillAsset; aspect: Aspect };

export function selectAsset({ mode, motion, aspect, requestedTier }: {
  mode: 'cinematic' | 'lite'; motion: Motion; aspect: Aspect; requestedTier: MediaTier;
}, override?: StillAsset): FilmAsset {
  if (motion === 'reduced') return { kind: 'plate', aspect };
  if (override) return { kind: override, aspect };
  if (mode === 'lite') return { kind: 'layers', aspect };
  return { kind: 'sequence', aspect, tier: aspect === '9x16' && requestedTier === '1080' ? '720' : requestedTier };
}
