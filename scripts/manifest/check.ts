import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { validateManifest } from './schema.ts';

try {
  const manifest: unknown = JSON.parse(readFileSync('content/asset-manifest.json', 'utf8'));
  const map = parse(readFileSync('content/beat-map/film.yaml', 'utf8')) as { beats: { id: string; shotIds: string[]; cueIds?: string[] }[] };
  const result = validateManifest(manifest, map.beats);
  console.log('Estimate: each distinct object fetched once for a fixed tier/aspect; re-fetches, retries and switches are not counted. Runtime budget requires measurement.');
  for (const [variant, count] of Object.entries(result.counts)) console.log(`${variant}: ${count} requests`);
  for (const error of result.errors) console.error(`manifest: ${error}`);
  if (result.errors.length) process.exitCode = 1;
} catch (error) {
  console.error(`manifest: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
