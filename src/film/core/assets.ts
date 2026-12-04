import type { Aspect, LiteLayer, MediaShot, MediaTier } from './manifest-types.ts';
import type { Motion, PresentationTier } from './store.ts';

type StillAsset = 'plate' | 'layers';
export type FilmAsset = { kind: 'sequence'; aspect: Aspect; tier: MediaTier } | { kind: 'plate'; aspect: Aspect } | { kind: 'layers'; aspect: Aspect; stack?: readonly LiteLayer[] };

export function selectAsset({ mode, motion, aspect, requestedTier, beatShot }: {
  mode: PresentationTier; motion: Motion; aspect: Aspect; requestedTier: MediaTier; beatShot?: MediaShot;
}, override?: StillAsset): FilmAsset {
  if (motion === 'reduced') return { kind: 'plate', aspect };
  if (override === 'plate') return { kind: 'plate', aspect };
  if (override === 'layers' || mode === 'lite') return { kind: 'layers', aspect, ...(beatShot && { stack: beatShot.liteLayers[aspect] }) };
  return { kind: 'sequence', aspect, tier: aspect === '9x16' && requestedTier === '1080' ? '720' : requestedTier };
}
