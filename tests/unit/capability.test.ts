import { expect, it } from 'vitest';
import { resolveCapability } from '../../src/film/core/capability.ts';

it('returns the fixed placeholder capability without feature detection', () => {
  expect(resolveCapability({ schemaVersion: 1, mediaVersion: 'test-v1', assetTier: 'placeholder', shots: [{ id: 'one', frameCount: 1, authoringFps: 24 }] }))
    .toEqual({ mode: 'cinematic', tier: 'placeholder', motion: 'full' });
});

it('refuses missing or invalid manifests', () => {
  expect(resolveCapability(null)).toBeNull();
  expect(resolveCapability({ schemaVersion: 1, mediaVersion: 'test-v1', shots: [] })).toBeNull();
});
