import { getCollection } from 'astro:content';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { deriveRanges } from '../film/core/beat-map.ts';
import { isManifest, isMonitorFrames } from '../film/core/manifest-types.ts';

export async function loadFilmContent() {
  const entries = await getCollection('beat-map');
  if (entries.length !== 1) throw new Error('Expected exactly one beat-map document');
  const { defaults, beats } = entries[0]!.data;
  const map = { defaults, beats: deriveRanges(beats) };
  const textEntries = await getCollection('film-text');
  if (textEntries.length !== 1) throw new Error('Expected exactly one film-text document');
  const cues = textEntries[0]!.data.cues;
  const ids = new Set<string>();
  let previous = -1;
  for (const cue of cues) {
    const index = map.beats.findIndex(beat => beat.id === cue.beat && beat.id !== 'offer');
    if (index < 0 || index < previous) throw new Error(`Invalid or out-of-order film text beat ${cue.beat}`);
    if (ids.has(cue.key)) throw new Error(`Duplicate film text key ${cue.key}`);
    if (cue.kind === 'scene' && (!cue.text.id.startsWith('Adegan:') || !cue.text.en.startsWith('Scene:'))) throw new Error(`Invalid scene prefix ${cue.key}`);
    ids.add(cue.key);
    previous = index;
  }
  const required = ['scene', 'mirror', 'narration'] as const;
  for (const beat of map.beats) {
    if (beat.id === 'offer') continue;
    const kinds = cues.filter(cue => cue.beat === beat.id && cue.kind !== 'sfx').map(cue => cue.kind);
    for (const kind of required) {
      if (!kinds.includes(kind)) throw new Error(`Beat ${beat.id}: missing ${kind} film text`);
    }
    let last = -1;
    for (const kind of kinds) {
      const index = required.indexOf(kind as typeof required[number]);
      if (index < last) throw new Error(`Beat ${beat.id}: film text order must be scene, mirror, narration`);
      last = index;
    }
  }
  const manifest: unknown = JSON.parse(readFileSync(path.resolve(process.env.CONTENT_DIR || 'content', 'asset-manifest.json'), 'utf8'));
  // Unknown versions reach the client unchanged so its version guard can refuse them.
  if (typeof manifest === 'object' && manifest !== null && 'schemaVersion' in manifest && manifest.schemaVersion === 1) {
    if (!isManifest(manifest)) throw new Error('Invalid asset-manifest v1');
    for (const shot of manifest.shots) {
      if (shot.monitorFrames) {
        const frames: unknown = JSON.parse(readFileSync(path.resolve('public', `.${shot.monitorFrames}`), 'utf8'));
        if (!isMonitorFrames(frames, shot.frameCount)) throw new Error(`Invalid monitor frames for ${shot.id}`);
      }
    }
    const shots = new Set(manifest.shots.map(shot => shot.id));
    for (const beat of map.beats) {
      for (const id of beat.shotIds) {
        if (!shots.has(id)) throw new Error(`Beat ${beat.id}: unresolved shot ${id}`);
      }
    }
  }
  return { map, manifest, cues };
}

export async function loadBeatMap() {
  return (await loadFilmContent()).map;
}
