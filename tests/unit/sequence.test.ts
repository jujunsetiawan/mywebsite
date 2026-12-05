import { expect, it } from 'vitest';
import { describePlaceholderFrame } from '../../src/film/systems/sequence.ts';

it('describes a deterministic local placeholder frame from timeline state', () => {
  expect(describePlaceholderFrame(
    { act: 'I', beat: 'I.1', localT: 0, shot: { id: 'act-one', frameCount: 12, authoringFps: 24 }, frame: 3, position: 3 },
    { progress: 0, cause: 'scroll', aspect: '16x9', tier: 'cinematic', tierSource: 'default', assetTier: '540', recommendedTier: null, uaLabel: null, beatAssetOverride: null, motion: 'full', cc: false },
    { stageWidth: 320, stageHeight: 180, dpr: 2 },
  )).toEqual(expect.objectContaining({ color: '#18233d', frame: 3, drawableWidth: 640, drawableHeight: 360 }));
});

it('returns no draw description for invalid geometry', () => {
  expect(describePlaceholderFrame(
    { act: 'I', beat: 'I.1', localT: 0, shot: { id: 'act-one', frameCount: 12, authoringFps: 24 }, frame: 0, position: 0 },
    { progress: 0, cause: 'scroll', aspect: '9x16', tier: 'cinematic', tierSource: 'default', assetTier: '540', recommendedTier: null, uaLabel: null, beatAssetOverride: null, motion: 'full', cc: false },
    { stageWidth: 0, stageHeight: 180, dpr: 1 },
  )).toBeNull();
});
