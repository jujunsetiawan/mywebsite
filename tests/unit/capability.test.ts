import { expect, it } from 'vitest';
import { resolveCapability } from '../../src/film/core/capability.ts';
import manifest from '../../content/asset-manifest.json';

it('returns the fixed placeholder capability without feature detection', () => {
  expect(resolveCapability(manifest))
    .toEqual({ mode: 'cinematic', tier: 'placeholder', motion: 'full' });
});

it('refuses missing or invalid manifests', () => {
  expect(resolveCapability(null)).toBeNull();
  expect(resolveCapability({ schemaVersion: 1, mediaVersion: 'test-v1', shots: [] })).toBeNull();
});
