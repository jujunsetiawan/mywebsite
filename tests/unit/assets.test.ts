import { expect, it } from 'vitest';
import { selectAsset } from '../../src/film/core/assets.ts';
import { stageAspect } from '../../src/film/core/viewport.ts';

it('uses portrait only when height strictly exceeds width', () => {
  expect([stageAspect(500, 500), stageAspect(499, 500), stageAspect(501, 500)]).toEqual(['16x9', '9x16', '16x9']);
});

it.each([
  ['16x9', '1080', '1080'], ['16x9', '720', '720'], ['16x9', '540', '540'],
  ['9x16', '1080', '720'], ['9x16', '720', '720'], ['9x16', '540', '540'],
] as const)('selects the effective asset at %s with requested %s', (aspect, requestedTier, tier) => {
  expect(selectAsset({ mode: 'cinematic', motion: 'full', aspect, requestedTier })).toEqual({ kind: 'sequence', aspect, tier });
  expect(selectAsset({ mode: 'lite', motion: 'full', aspect, requestedTier })).toEqual({ kind: 'layers', aspect });
  for (const mode of ['cinematic', 'lite'] as const) {
    expect(selectAsset({ mode, motion: 'reduced', aspect, requestedTier })).toEqual({ kind: 'plate', aspect });
  }
  expect(selectAsset({ mode: 'cinematic', motion: 'full', aspect, requestedTier }, 'plate')).toEqual({ kind: 'plate', aspect });
  expect(selectAsset({ mode: 'cinematic', motion: 'reduced', aspect, requestedTier }, 'layers')).toEqual({ kind: 'plate', aspect });
});
