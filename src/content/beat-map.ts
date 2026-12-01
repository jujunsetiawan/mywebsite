import { getCollection } from 'astro:content';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { deriveRanges } from '../film/core/beat-map.ts';
import { isManifest } from '../film/core/manifest-types.ts';

export async function loadFilmContent() {
  const entries = await getCollection('beat-map');
  if (entries.length !== 1) throw new Error('Expected exactly one beat-map document');
  const map = { beats: deriveRanges(entries[0]!.data.beats) };
  const manifest: unknown = JSON.parse(readFileSync(path.resolve(process.env.CONTENT_DIR || 'content', 'asset-manifest.json'), 'utf8'));
  // Unknown versions reach the client unchanged so its version guard can refuse them.
  if (typeof manifest === 'object' && manifest !== null && 'schemaVersion' in manifest && manifest.schemaVersion === 1) {
    if (!isManifest(manifest)) throw new Error('Invalid asset-manifest v1');
    const shots = new Set(manifest.shots.map(shot => shot.id));
    for (const beat of map.beats) {
      for (const id of beat.shotIds) {
        if (!shots.has(id)) throw new Error(`Beat ${beat.id}: unresolved shot ${id}`);
      }
    }
  }
  return { map, manifest };
}

export async function loadBeatMap() {
  return (await loadFilmContent()).map;
}
