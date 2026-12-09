import { z } from 'zod';
import { isLiteStack, isQuad } from '../../src/film/core/manifest-types.ts';

export const URL_PATTERN = '<media-base>/<mediaVersion>/<shot-id>/<aspect>/<tier>/chunk-NNNN.bin';
const aspects = ['16x9', '9x16'] as const;
const tiers = { '16x9': ['1080', '720', '540'], '9x16': ['720', '540'] } as const;
const sizes: Record<string, Record<string, [number, number]>> = {
  '16x9': { '1080': [1920, 1080], '720': [1280, 720], '540': [960, 540] },
  '9x16': { '720': [720, 1280], '540': [540, 960] },
};
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const positive = z.number().int().positive();
const tier = z.strictObject({ tier: z.enum(['1080', '720', '540']), width: positive, height: positive, totalBytes: positive, chunkBytes: z.array(positive).min(1) });
const variant = z.strictObject({ aspect: z.enum(aspects), frameCount: positive, tiers: z.array(tier) });
const ambient = z.strictObject({ id, frameCount: positive, fps: z.number().positive(), breathAmplitude: z.number().min(0).max(1), breathFrequency: z.number().nonnegative(), flashCapable: z.boolean().optional() });
const point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
const quad = z.tuple([point, point, point, point]);
const layer = z.strictObject({ url: z.string(), depth: z.number(), factor: z.number(), monitor: z.tuple([point, point, point, point]).optional() });
const convexQuad = quad.refine(isQuad, 'must be a convex non-self-intersecting quad');
const effectMask = z.strictObject({ '16x9': convexQuad.optional(), '9x16': convexQuad.optional() });
const beaconAnchors = z.strictObject({
  '16x9': z.array(z.array(convexQuad).min(1)).min(1).optional(),
  '9x16': z.array(z.array(convexQuad).min(1)).min(1).optional(),
});
const shot = z.strictObject({
  id, act: z.string().regex(/^[IVX]+$/), frameCount: positive, authoringFps: positive,
  chunkSize: z.literal(72), chunkCount: positive, urlPattern: z.literal(URL_PATTERN), aspects: z.array(variant),
  monitorFrames: z.string().regex(/^\/film-frames\/[a-z0-9-]+\.json$/).optional(), ambient: ambient.optional(),
  plates: z.object({ '16x9': z.string(), '9x16': z.string() }),
  liteLayers: z.strictObject({ '16x9': z.array(layer), '9x16': z.array(layer) }),
  flashMarkers: z.array(z.number().int()),
  flashCues: z.array(z.enum(['lightning', 'alarm-pulse', 'intrusion-blink', 'beacons', 'phone-glow', 'crt-line'])).optional(),
  effectMask: effectMask.optional(),
  beaconAnchors: beaconAnchors.optional(),
});
const slice = z.strictObject({ offset: z.number().int().nonnegative(), length: positive });
const auxiliary = { url: z.string(), totalBytes: positive, slices: z.array(slice).min(1) };
export const ManifestSchema = z.strictObject({ schemaVersion: z.literal(1), mediaVersion: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/).refine(v => v !== 'latest'), assetTier: z.literal('placeholder'), shots: z.array(shot).min(1), bench: z.strictObject(auxiliary).optional(), ambientClips: z.array(z.strictObject({ act: z.string().regex(/^[IVX]+$/), id, fps: positive, ...auxiliary })).optional() });
type Beat = { id: string; shotIds: string[]; cueIds?: string[] };
const AREA_LIMIT_PX = 341 * 256 * 0.25;

function quadArea([a, b, c, d]: readonly (readonly [number, number])[]): number {
  return Math.abs(
    a[0] * b[1] - b[0] * a[1] +
    b[0] * c[1] - c[0] * b[1] +
    c[0] * d[1] - d[0] * c[1] +
    d[0] * a[1] - a[0] * d[1],
  ) / 2;
}

export function validateManifest(input: unknown, beats: readonly Beat[]) {
  const parsed = ManifestSchema.safeParse(input);
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  if (!parsed.success) return { errors: parsed.error.issues.map(issue => {
    const [root, index, field, aspect] = issue.path;
    if (root === 'shots' && typeof index === 'number' && (field === 'plates' || field === 'liteLayers') &&
        typeof input === 'object' && input !== null && 'shots' in input && Array.isArray(input.shots)) {
      const item: unknown = input.shots[index];
      if (typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string') {
        const labels = beats.filter(beat => beat.shotIds.includes(item.id as string)).map(beat => beat.id).join(', ') || item.id;
        return `beat ${labels} ${String(aspect ?? '16x9/9x16')}: invalid ${field === 'plates' ? 'plate' : 'Lite layers'}: ${issue.message}`;
      }
    }
    return `${issue.path.join('.')}: ${issue.message}`;
  }), counts };
  const m = parsed.data;
  if (!m.bench) errors.push('missing bench entry');
  for (const act of new Set(m.shots.map(s => s.act))) {
    if ((m.ambientClips ?? []).filter(clip => clip.act === act).length !== 1) errors.push(`ambient: expected exactly one clip for act ${act}`);
  }
  for (const clip of m.ambientClips ?? []) if (!m.shots.some(s => s.act === clip.act)) errors.push(`ambient ${clip.id}: orphan act ${clip.act}`);
  const seen = new Set<string>();
  for (const item of [...(m.bench ? [m.bench] : []), ...(m.ambientClips ?? [])]) {
    if (!validMediaPath(item.url, m.mediaVersion)) errors.push(`invalid auxiliary URL ${item.url}`);
    let offset = 0;
    for (const s of item.slices) { if (s.offset !== offset) errors.push(`${item.url}: invalid slice offset ${s.offset}, expected ${offset}`); offset = s.offset + s.length; }
    if (offset !== item.totalBytes) errors.push(`${item.url}: slices do not match totalBytes`);
  }
  if (m.bench && m.bench.url !== `${m.mediaVersion}/bench/16x9/720/chunk-0000.bin`) errors.push('invalid auxiliary bench URL');
  for (const clip of m.ambientClips ?? []) {
    if (clip.url !== `${m.mediaVersion}/${clip.id}/16x9/540/chunk-0000.bin`) errors.push(`invalid auxiliary URL for ${clip.id}`);
  }
  const auxiliaryUrls = [m.bench?.url, ...(m.ambientClips ?? []).map(c => c.url)].filter((url): url is string => !!url);
  if (new Set(auxiliaryUrls).size !== auxiliaryUrls.length) errors.push('duplicate auxiliary URL');
  const referenced = new Set(beats.flatMap(b => b.shotIds));
  for (const beat of beats) for (const shotId of beat.shotIds) if (!m.shots.some(s => s.id === shotId)) errors.push(`beat ${beat.id}: missing shot ${shotId}`);
  for (const beat of beats) {
    const act = /^([IVX]+)\./.exec(beat.id)?.[1];
    if (act) for (const shotId of beat.shotIds) {
      const found = m.shots.find(s => s.id === shotId);
      if (found && found.act !== act) errors.push(`beat ${beat.id}: shot ${shotId} belongs to act ${found.act}`);
    }
    if (beat.cueIds !== undefined) {
      const declared = new Set(beat.cueIds);
      const shotCues = new Set<string>(beat.shotIds.flatMap(shotId => m.shots.find(s => s.id === shotId)?.flashCues ?? []));
      for (const cue of declared) if (!shotCues.has(cue)) errors.push(`beat ${beat.id}: cue ${cue} declared but not on any shot`);
      for (const cue of shotCues) if (!declared.has(cue)) errors.push(`beat ${beat.id}: shot cue ${cue} not declared on beat`);
    }
  }
  for (const s of m.shots) {
    if (seen.has(s.id)) errors.push(`duplicate shot ${s.id}`);
    seen.add(s.id);
    if (!referenced.has(s.id)) errors.push(`orphan shot ${s.id}`);
    const label = beats.filter(b => b.shotIds.includes(s.id)).map(b => b.id).join(', ') || s.id;
    if (s.chunkCount !== Math.ceil(s.frameCount / 72)) errors.push(`${s.id}: chunkCount must equal ceil(frameCount / 72)`);
    for (const marker of s.flashMarkers) if (marker < 0 || marker >= s.frameCount) errors.push(`${s.id}: flash marker ${marker} outside 0..${s.frameCount - 1}`);
    if (s.beaconAnchors) for (const [aspect, stages] of Object.entries(s.beaconAnchors)) {
      for (const [index, stage] of (stages ?? []).entries()) {
        const area = stage.reduce((sum, beacon) => sum + quadArea(beacon), 0) * 1024 * 768;
        if (area > AREA_LIMIT_PX) errors.push(`${s.id} ${aspect}: beacon stage ${index} covers ${Math.round(area)}px², limit ${AREA_LIMIT_PX}px²`);
      }
    }
    if ((s.flashCues ?? []).includes('beacons')) {
      for (const aspect of aspects) if (!s.beaconAnchors?.[aspect]?.length) errors.push(`${s.id}: beacons cue requires ${aspect} beacon anchors`);
    }
    for (const aspect of aspects) {
      const variants = s.aspects.filter(a => a.aspect === aspect);
      if (variants.length !== 1) { errors.push(`${s.id}: expected exactly one ${aspect} variant`); continue; }
      const v = variants[0]!;
      if (v.frameCount !== s.frameCount) errors.push(`${s.id} ${aspect}: frameCount ${v.frameCount}, expected ${s.frameCount}`);
      const base = `${m.mediaVersion}/${s.id}/${aspect}`;
      if (s.plates[aspect] !== `${base}/plate.avif`) errors.push(`beat ${label} ${aspect}: missing or invalid plate, expected ${base}/plate.avif`);
      const stack = s.liteLayers[aspect];
      if (!isLiteStack(stack, base) || ['room', 'glass', 'city', 'sky'].some(id => !stack.some(layer => layer.url === `${base}/lite-${id}.png`)) ||
          stack.some(layer => layer.monitor && layer.url !== `${base}/lite-glass.png`) ||
          (s.monitorFrames && !stack.some(layer => layer.monitor))) errors.push(`beat ${label} ${aspect}: invalid ordered Lite layers or glass anchor under ${base}`);
      for (const t of v.tiers) {
        const expected = sizes[aspect]![t.tier];
        if (!expected) errors.push(`${s.id} ${aspect}: tier ${t.tier} not allowed`);
        else if (t.width !== expected[0] || t.height !== expected[1]) errors.push(`${s.id} ${aspect}/${t.tier}: expected ${expected.join('x')}`);
        if (t.chunkBytes.length !== s.chunkCount || t.chunkBytes.reduce((a, b) => a + b, 0) !== t.totalBytes) errors.push(`${s.id} ${aspect}/${t.tier}: chunkBytes or totalBytes mismatch`);
      }
      for (const t of tiers[aspect]) if (v.tiers.filter(entry => entry.tier === t).length !== 1) errors.push(`${s.id} ${aspect}: expected tier ${t} exactly once`);
    }
  }
  for (const aspect of aspects) for (const t of tiers[aspect]) {
    // One manifest, one frame-data file per act/aspect, chunks, stills and Lite layers.
    // Estimate distinct objects once; actual requests depend on player caching,
    // retries and tier/aspect changes, which this static check cannot verify.
    const objects = new Set<string>([`${m.mediaVersion}/asset-manifest.json`]);
    if (m.bench) objects.add(m.bench.url);
    for (const clip of m.ambientClips ?? []) objects.add(clip.url);
    for (const s of m.shots) {
      objects.add(`${m.mediaVersion}/frames/${s.act}.${aspect}.json`);
      if (s.monitorFrames) objects.add(s.monitorFrames);
      for (let i = 0; i < s.chunkCount; i++) objects.add(`${m.mediaVersion}/${s.id}/${aspect}/${t}/chunk-${String(i).padStart(4, '0')}.bin`);
      objects.add(s.plates[aspect]);
      for (const layer of s.liteLayers[aspect]) objects.add(layer.url);
    }
    const key = `${aspect}/${t}`; counts[key] = objects.size;
    if (objects.size > 150) errors.push(`${key}: ${objects.size} requests exceeds 150`);
  }
  for (const aspect of aspects) {
    const objects = new Set<string>([`${m.mediaVersion}/asset-manifest.json`]);
    // Stills and their anchor metadata cover failed stacks and reduced motion.
    for (const shot of m.shots) {
      objects.add(`${m.mediaVersion}/frames/${shot.act}.${aspect}.json`);
      objects.add(shot.plates[aspect]);
      for (const layer of shot.liteLayers[aspect]) objects.add(layer.url);
    }
    const key = `${aspect}/lite`;
    counts[key] = objects.size;
    if (objects.size > 150) errors.push(`${key}: ${objects.size} requests exceeds 150`);
  }
  return { errors, counts };
}

function validMediaPath(path: string, version: string): boolean {
  return path.startsWith(`${version}/`) && path.split('/').every(part => /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..');
}
