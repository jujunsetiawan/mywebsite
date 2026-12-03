import type { Aspect, ManifestShot, MediaShot, MediaTier, Quad } from '../core/manifest-types.ts';
import type { PreloadPlan } from '../systems/preload.ts';

export interface DisplayFrame { bitmap: ImageBitmap; quad: Quad | null; shot: string; frame: number }
interface Target { shot: MediaShot; frame: number; position?: number }
interface Options {
  version: string; aspect: Aspect; tier: MediaTier; capacity: number;
  fetcher: (url: string) => Promise<Response>;
  decode: (bytes: ArrayBuffer) => Promise<ImageBitmap>;
  shotOrder?: readonly { id: string; frameCount: number }[];
  onStats?: (stats: { decodedBytes: number; requests: number; responseBytes: number }) => void;
}
type Slice = { tier: MediaTier; chunk: number; offset: number; length: number };
type FrameData = { index: number; quad: Quad | null; slices: Slice[] };

const integer = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const record = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null;
function validQuad(value: unknown): value is Quad | null {
  if (value === null) return true;
  if (!Array.isArray(value) || value.length !== 4 || !value.every(p => Array.isArray(p) && p.length === 2 && p.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)))) return false;
  return value.every((point, i) => {
    const b = value[(i + 1) % 4], c = value[(i + 2) % 4];
    return (b[0] - point[0]) * (c[1] - b[1]) - (b[1] - point[1]) * (c[0] - b[0]) > 1e-8;
  });
}

/** Packed AVIF streaming. Calling request is the only way to initiate I/O. */
export function createMediaPlayer(options: Options) {
  const { version, aspect, tier, capacity, fetcher, decode } = options;
  const data = new Map<string, Promise<unknown>>();
  const chunks = new Map<string, Promise<ArrayBuffer>>();
  const plates = new Map<string, Promise<ArrayBuffer>>();
  const failures = new Map<string, number>();
  const cache = new Map<string, DisplayFrame>();
  let decodedBytes = 0, reserved = 0, generation = 0, destroyed = false;
  let targetKey = '', displayed: DisplayFrame | null = null;
  let requests = 0, responseBytes = 0;
  const requestedUrls = new Set<string>();
  const stats = () => ({ decodedBytes: decodedBytes + reserved, requests, responseBytes });
  const report = () => { try { options.onStats?.(stats()); } catch { /* Diagnostics must not interrupt playback. */ } };
  const offsets = new Map<string, number[]>();
  let offset = 0;
  for (const shot of options.shotOrder ?? []) {
    const occurrences = offsets.get(shot.id) ?? [];
    occurrences.push(offset);
    offsets.set(shot.id, occurrences);
    offset += shot.frameCount;
  }
  let targetPosition = 0;
  const metadataUrl = (shot: MediaShot) => `/media/${version}/frames/${shot.act}.${aspect}.json`;
  const chunkUrl = (shot: MediaShot, chunk: number) => shot.urlPattern.replace('<media-base>', '/media').replace('<mediaVersion>', version).replace('<shot-id>', shot.id).replace('<aspect>', aspect).replace('<tier>', tier).replace('NNNN', String(chunk).padStart(4, '0'));
  const readJson = async (response: Response) => { const text = await response.text(); responseBytes += new TextEncoder().encode(text).byteLength; return JSON.parse(text) as unknown; };
  const readBytes = async (response: Response) => { const bytes = await response.arrayBuffer(); responseBytes += bytes.byteLength; return bytes; };
  const invalidate = <T>(map: Map<string, Promise<T>>, url: string, promise: Promise<T>) => {
    if (map.get(url) !== promise) return;
    map.delete(url);
    failures.set(url, (failures.get(url) ?? 0) + 1);
  };
  const keyOf = (t: Target) => `${t.shot.id}:${t.frame}`;
  const load = <T>(map: Map<string, Promise<T>>, url: string, parse: (response: Response) => Promise<T>): Promise<T> => {
    const existing = map.get(url);
    if (existing) return existing;
    if ((failures.get(url) ?? 0) >= 2) return Promise.reject(new Error('Media retries exhausted'));
    requests++;
    requestedUrls.add(url);
    const promise = fetcher(url).then(response => {
      if (!response.ok) throw new Error('Media unavailable');
      return parse(response);
    }).catch(error => {
      failures.set(url, (failures.get(url) ?? 0) + 1);
      map.delete(url);
      throw error;
    });
    map.set(url, promise);
    return promise;
  };
  const evict = (needed: number) => {
    const entries = [...cache.entries()].filter(([, value]) => value !== displayed);
    const distance = (frame: DisplayFrame) => Math.min(...(offsets.get(frame.shot) ?? [0]).map(start => Math.abs(start + frame.frame - targetPosition)));
    entries.sort((a, b) => distance(b[1]) - distance(a[1]));
    for (const [key, value] of entries) {
      if (decodedBytes + reserved + needed <= capacity) break;
      cache.delete(key);
      decodedBytes -= value.bitmap.width * value.bitmap.height * 4;
      value.bitmap.close();
      report();
    }
  };
  async function request(target: Target): Promise<DisplayFrame | null> {
    if (destroyed) return null;
    const key = keyOf(target);
    targetPosition = target.position ?? (offsets.get(target.shot.id)?.[0] ?? 0) + target.frame;
    if (targetKey !== key) { targetKey = key; generation++; }
    const currentGeneration = generation;
    const cached = cache.get(key);
    if (cached) { displayed = cached; return cached; }
    try {
      const shot = target.shot;
      const variant = shot.aspects.find(v => v.aspect === aspect)?.tiers.find(v => v.tier === tier);
      if (!variant || !integer(target.frame) || target.frame >= shot.frameCount) return null;
      const dataUrl = metadataUrl(shot);
      const dataPromise = load(data, dataUrl, readJson);
      const raw = await dataPromise;
      const invalidMetadata = () => { invalidate(data, dataUrl, dataPromise); return null; };
      if (!record(raw) || raw.schemaVersion !== 1 || raw.mediaVersion !== version || raw.act !== shot.act || raw.aspect !== aspect || !Array.isArray(raw.shots)) return invalidMetadata();
      const records = raw.shots.filter((entry: unknown) => record(entry) && entry.id === shot.id);
      const entry = records[0];
      if (records.length !== 1 || !record(entry) || entry.frameCount !== shot.frameCount || !Array.isArray(entry.frames) || entry.frames.length !== shot.frameCount) return invalidMetadata();
      const frame = entry.frames[target.frame] as FrameData;
      if (!record(frame) || frame.index !== target.frame || !validQuad(frame.quad) || !Array.isArray(frame.slices)) return invalidMetadata();
      const slices = frame.slices.filter(slice => record(slice) && slice.tier === tier);
      const slice = slices[0];
      if (slices.length !== 1 || !slice || !integer(slice.chunk) || !integer(slice.offset) || !integer(slice.length) || slice.length === 0 || slice.chunk >= shot.chunkCount || slice.offset + slice.length > (variant.chunkBytes[slice.chunk] ?? 0)) return invalidMetadata();
      const url = chunkUrl(shot, slice.chunk);
      const chunkPromise = load(chunks, url, readBytes);
      const buffer = await chunkPromise;
      if (buffer.byteLength !== variant.chunkBytes[slice.chunk] || slice.offset + slice.length > buffer.byteLength) { invalidate(chunks, url, chunkPromise); return null; }
      if (generation !== currentGeneration || destroyed) return null;
      const bytes = variant.width * variant.height * 4;
      evict(bytes);
      if (decodedBytes + reserved + bytes > capacity) return null;
      reserved += bytes;
      report();
      let bitmap: ImageBitmap;
      try { bitmap = await decode(buffer.slice(slice.offset, slice.offset + slice.length)); }
      catch { reserved -= bytes; report(); invalidate(chunks, url, chunkPromise); return null; }
      if (destroyed || generation !== currentGeneration) { bitmap.close(); reserved -= bytes; report(); return null; }
      if (bitmap.width !== variant.width || bitmap.height !== variant.height) { bitmap.close(); reserved -= bytes; report(); invalidate(chunks, url, chunkPromise); return null; }
      const previous = cache.get(key);
      if (previous) { bitmap.close(); reserved -= bytes; report(); displayed = previous; return previous; }
      const result = { bitmap, quad: frame.quad, shot: shot.id, frame: target.frame };
      cache.set(key, result); decodedBytes += bytes; reserved -= bytes; displayed = result;
      report();
      return result;
    } catch { return null; }
  }
  return {
    request,
    async preload(plan: PreloadPlan, available: readonly ManifestShot[]) {
      if (destroyed) return;
      const jobs: Promise<unknown>[] = [];
      const byId = new Map(available.filter((shot): shot is MediaShot => 'act' in shot && 'chunkCount' in shot && 'aspects' in shot).map(shot => [shot.id, shot]));
      for (const id of plan.shots) {
        const shot = byId.get(id);
        if (shot) jobs.push(load(data, metadataUrl(shot), readJson));
      }
      for (const { shot: id, chunk } of plan.chunks) {
        const shot = byId.get(id);
        if (!shot) continue;
        const variant = shot.aspects.find(v => v.aspect === aspect)?.tiers.find(v => v.tier === tier);
        if (variant && integer(chunk) && chunk < shot.chunkCount) jobs.push(load(chunks, chunkUrl(shot, chunk), readBytes));
      }
      for (const path of plan.plates) {
        if (path.startsWith(`${version}/`) && !path.includes('..')) jobs.push(load(plates, `/media/${path}`, readBytes));
      }
      await Promise.allSettled(jobs);
    },
    cancel() { generation++; targetKey = ''; },
    stats,
    requestedUrls: () => [...requestedUrls],
    destroy() { destroyed = true; generation++; for (const frame of cache.values()) frame.bitmap.close(); cache.clear(); decodedBytes = 0; data.clear(); chunks.clear(); plates.clear(); report(); },
  };
}
