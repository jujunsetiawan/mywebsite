import type { Aspect, LiteLayer, ManifestShot, MediaShot, MediaTier, Quad } from '../core/manifest-types.ts';
import type { PreloadPlan } from '../systems/preload.ts';

export interface DisplayFrame { bitmap: ImageBitmap; quad: Quad | null; shot: string; frame: number; aspect: Aspect; tier: MediaTier; plate: boolean; layers?: (LiteLayer & { bitmap: ImageBitmap })[] }
interface Target { shot: MediaShot; frame: number; position?: number; waitForSpace?: boolean }
interface Options {
  version: string; aspect: Aspect; tier: MediaTier; capacity: number;
  fetcher: (url: string) => Promise<Response>;
  decode: (bytes: ArrayBuffer, type?: 'image/avif' | 'image/png') => Promise<ImageBitmap>;
  shotOrder?: readonly { id: string; frameCount: number }[];
  onReleaseCommitted?: (frame: DisplayFrame) => void;
  onStats?: (stats: { decodedBytes: number; requests: number; responseBytes: number }) => void;
}
type Slice = { tier: MediaTier; chunk: number; offset: number; length: number };
type FrameData = { index: number; quad: Quad | null; slices: Slice[] };

const integer = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const record = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null;
const matchesPngSize = (bytes: ArrayBuffer, width: number, height: number) => {
  if (bytes.byteLength < 33) return false;
  const header = new DataView(bytes);
  return header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(8) === 13 && header.getUint32(12) === 0x49484452 &&
    header.getUint32(16) === width && header.getUint32(20) === height;
};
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
  const { version, capacity, fetcher, decode } = options;
  let { aspect, tier } = options;
  const data = new Map<string, Promise<unknown>>();
  const chunks = new Map<string, Promise<ArrayBuffer>>();
  const plates = new Map<string, Promise<ArrayBuffer>>();
  const failures = new Map<string, number>();
  const cache = new Map<string, DisplayFrame>();
  let decodedBytes = 0, reserved = 0, generation = 0, destroyed = false;
  let targetKey = '', prepared: DisplayFrame | null = null, committed: DisplayFrame | null = null;
  const stillPins = new Set<string>();
  const warming = new Map<string, Promise<unknown>>();
  let windowEpoch = 0;
  let windowPaths = new Set<string>();
  let windowFallbackIds = new Set<string>();
  let requests = 0, responseBytes = 0;
  const requestedUrls = new Set<string>();
  const spaceWaiters = new Set<() => void>();
  const wake = () => { spaceWaiters.forEach(resolve => resolve()); spaceWaiters.clear(); };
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
  const keyOf = (t: Target) => `${aspect}/${tier}/${t.shot.id}:${t.frame}`;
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
  const release = (key: string, frame: DisplayFrame) => {
    cache.delete(key);
    for (const { bitmap } of frame.layers ?? [frame]) {
      decodedBytes -= bitmap.width * bitmap.height * 4;
      bitmap.close();
    }
  };
  const releaseOtherVariants = () => {
    for (const [key, frame] of cache) {
      if (frame !== committed && (frame.aspect !== aspect || frame.tier !== tier)) release(key, frame);
    }
    report();
  };
  const evict = (needed: number) => {
    const entries = [...cache.entries()].filter(([key, value]) => !stillPins.has(key) && value !== prepared && value !== committed);
    const distance = (frame: DisplayFrame) => Math.min(...(offsets.get(frame.shot) ?? [0]).map(start => Math.abs(start + frame.frame - targetPosition)));
    const isFallback = (frame: DisplayFrame) => Number((frame.plate || !!frame.layers) && windowFallbackIds.has(frame.shot));
    entries.sort((a, b) => isFallback(a[1]) - isFallback(b[1]) || distance(b[1]) - distance(a[1]));
    for (const [key, value] of entries) {
      if (decodedBytes + reserved + needed <= capacity) break;
      release(key, value);
      report();
    }
  };
  const begin = (target: Target) => {
    const key = keyOf(target);
    targetPosition = target.position ?? (offsets.get(target.shot.id)?.[0] ?? 0) + target.frame;
    const occurrence = `${key}:${targetPosition}`;
    if (targetKey !== occurrence) {
      targetKey = occurrence; generation++;
      stillPins.clear();
      if (committed || options.onReleaseCommitted) prepared = null;
      wake();
    }
    const currentGeneration = generation;
    return { key, current: () => !destroyed && generation === currentGeneration };
  };
  const readFrames = (raw: unknown, shot: MediaShot) => {
    if (!record(raw) || raw.schemaVersion !== 1 || raw.mediaVersion !== version || raw.act !== shot.act || raw.aspect !== aspect || !Array.isArray(raw.shots)) return null;
    const records = raw.shots.filter((entry: unknown) => record(entry) && entry.id === shot.id);
    const entry = records[0];
    return records.length === 1 && record(entry) && entry.frameCount === shot.frameCount && Array.isArray(entry.frames) && entry.frames.length === shot.frameCount
      ? entry.frames as FrameData[] : null;
  };
  async function reserve(bytes: number, current: () => boolean, waitForSpace: boolean) {
    if (bytes > capacity) return false;
    for (;;) {
      if (!current()) return false;
      evict(bytes);
      if (decodedBytes + reserved + bytes <= capacity) break;
      if (!waitForSpace) return false;
      // Let an incoming picture reach the canvas before reclaiming its bitmap.
      if (reserved || (prepared && prepared !== committed)) {
        await new Promise<void>(resolve => spaceWaiters.add(resolve));
      } else if (committed && options.onReleaseCommitted && (!committed.plate || !stillPins.has(plateKey(committed.shot, committed.aspect, committed.tier)))) {
        const picture = committed;
        committed = prepared = null;
        options.onReleaseCommitted(picture);
        // The next eviction pass can now close it without affecting painted pixels.
      } else return false;
    }
    reserved += bytes;
    report();
    return true;
  }
  const unreserve = (bytes: number) => { reserved -= bytes; report(); wake(); };
  async function prepare(key: string, current: () => boolean, dimensions: { width: number; height: number },
    source: () => ArrayBuffer, info: Omit<DisplayFrame, 'bitmap'>, invalid: () => void, waitForSpace = false, foreground = true) {
    const bytes = dimensions.width * dimensions.height * 4;
    if (!await reserve(bytes, current, waitForSpace)) return null;
    try {
      if (!current()) return null;
      const bitmap = await decode(source());
      if (!current() || bitmap.width !== dimensions.width || bitmap.height !== dimensions.height) {
        bitmap.close();
        if (current()) invalid();
        return null;
      }
      const previous = cache.get(key);
      if (previous) { bitmap.close(); if (foreground && !stillPins.has(key)) prepared = previous; return previous; }
      const result = { ...info, bitmap };
      cache.set(key, result);
      decodedBytes += bytes;
      if (foreground && !stillPins.has(key)) prepared = result;
      return result;
    } catch {
      if (current()) invalid();
      return null;
    } finally { unreserve(bytes); }
  }
  async function request(target: Target): Promise<DisplayFrame | null> {
    if (destroyed) return null;
    const { key, current } = begin(target);
    const cached = cache.get(key);
    if (cached) { prepared = cached; return cached; }
    try {
      const shot = target.shot;
      const variant = shot.aspects.find(v => v.aspect === aspect)?.tiers.find(v => v.tier === tier);
      if (!variant || !integer(target.frame) || target.frame >= shot.frameCount) return null;
      const dataUrl = metadataUrl(shot);
      const dataPromise = load(data, dataUrl, readJson);
      const raw = await dataPromise;
      if (!current()) return null;
      const invalidMetadata = () => { invalidate(data, dataUrl, dataPromise); return null; };
      const frame = readFrames(raw, shot)?.[target.frame];
      if (!record(frame) || frame.index !== target.frame || !validQuad(frame.quad) || !Array.isArray(frame.slices)) return invalidMetadata();
      const slices = frame.slices.filter(slice => record(slice) && slice.tier === tier);
      const slice = slices[0];
      if (slices.length !== 1 || !slice || !integer(slice.chunk) || !integer(slice.offset) || !integer(slice.length) || slice.length === 0 || slice.chunk >= shot.chunkCount || slice.offset + slice.length > (variant.chunkBytes[slice.chunk] ?? 0)) return invalidMetadata();
      const url = chunkUrl(shot, slice.chunk);
      const chunkPromise = load(chunks, url, readBytes);
      const buffer = await chunkPromise;
      if (!current()) return null;
      if (buffer.byteLength !== variant.chunkBytes[slice.chunk] || slice.offset + slice.length > buffer.byteLength) { invalidate(chunks, url, chunkPromise); return null; }
      return await prepare(key, current, variant, () => buffer.slice(slice.offset, slice.offset + slice.length),
        { quad: frame.quad, shot: shot.id, frame: target.frame, aspect, tier, plate: false }, () => invalidate(chunks, url, chunkPromise), target.waitForSpace);
    } catch { return null; }
  }
  const plateKey = (id: string, a = aspect, t = tier) => `${a}/${t}/${id}:plate`;
  const plateDimensions = (shot: MediaShot) => shot.aspects.find(v => v.aspect === aspect)?.tiers.find(v => v.tier === '540');
  async function requestPlate(target: Target, { temporary = false, onUpdate }: {
    temporary?: boolean; onUpdate?: (plate: DisplayFrame) => void;
  } = {}, groupCurrent?: () => boolean, warm = false) {
    if (destroyed) return null;
    const { shot } = target;
    const { key: frameKey, current } = groupCurrent ? { key: '', current: groupCurrent } : begin(target);
    const currentPlate = () => current() && (!temporary || !cache.has(frameKey));
    const key = plateKey(shot.id);
    if (!currentPlate()) return null;
    let plate = cache.get(key) ?? null;
    // Manifest v1 standalone plates are authored at 540 from frame zero.
    const dimensions = plateDimensions(shot);
    const path = shot.plates[aspect];
    if (!dimensions || !path.startsWith(`${version}/`) || path.includes('..')) return null;
    const url = `/media/${path}`;
    const dataUrl = metadataUrl(shot);
    let quad: Quad | null = null;
    const loadAnchor = async () => {
      for (let attempt = 0; attempt < 2 && currentPlate(); attempt++) {
        const promise = load(data, dataUrl, readJson);
        let raw: unknown;
        try { raw = await promise; } catch { continue; }
        if (!currentPlate()) return;
        const first = readFrames(raw, shot)?.[0];
        if (first?.index !== 0 || !validQuad(first.quad)) {
          invalidate(data, dataUrl, promise);
          continue;
        }
        quad = first.quad;
        if (plate && cache.get(key) === plate && plate.quad !== quad) {
          plate.quad = quad;
          onUpdate?.(plate);
        }
        return;
      }
    };
    if (!warm) void loadAnchor().catch(() => {});
    if (plate) { if (!groupCurrent) prepared = plate; return plate; }
    const bytes = load(plates, url, readBytes);
    try {
      const source = await bytes;
      plate = await prepare(key, currentPlate, dimensions, () => source,
        { get quad() { return quad; }, shot: shot.id, frame: 0, aspect, tier, plate: true }, () => invalidate(plates, url, bytes), target.waitForSpace, !warm);
      // Metadata can settle between prepare's paintable result and this continuation.
      if (plate && !warm && currentPlate()) plate.quad = quad;
      return plate;
    } catch { return null; }
  }
  const cancel = () => { generation++; targetKey = ''; stillPins.clear(); prepared = null; wake(); };
  const layerKey = (stack: readonly LiteLayer[]) => `lite/${aspect}/${tier}/${stack.map(layer => layer.url).join('|')}`;
  async function requestLayers(shot: MediaShot, stack: readonly LiteLayer[], warmCurrent?: () => boolean): Promise<DisplayFrame | null> {
    if (destroyed || !stack.length) return null;
    const key = layerKey(stack);
    const epoch = generation;
    const variant = { aspect, tier };
    const current = warmCurrent ?? (() => !destroyed && epoch === generation);
    const cached = cache.get(key);
    if (cached) { if (!warmCurrent) prepared = cached; return cached; }
    const dimensions = plateDimensions(shot);
    const prefix = `${version}/${shot.id}/${aspect}/`;
    if (!dimensions || stack.some(layer => !layer.url.startsWith(prefix) || !/^lite-[a-z0-9-]+\.png$/.test(layer.url.slice(prefix.length)))) return null;
    const bytes = dimensions.width * dimensions.height * 4 * stack.length;
    if (bytes > capacity) return null;
    try {
      const sources = await Promise.all(stack.map(async layer => {
        const url = `/media/${layer.url}`;
        const promise = load(plates, url, readBytes);
        const source = await promise;
        const invalid = () => { if (current()) invalidate(plates, url, promise); };
        if (!matchesPngSize(source, dimensions.width, dimensions.height)) {
          invalid();
          throw new Error('Lite PNG dimensions do not match manifest');
        }
        return { source, invalid };
      }));
      if (!await reserve(bytes, current, !warmCurrent)) return null;
      const layers: NonNullable<DisplayFrame['layers']> = [];
      let published = false;
      try {
        for (const [index, layer] of stack.entries()) {
          if (!current()) return null;
          const { source, invalid } = sources[index]!;
          let bitmap: ImageBitmap;
          try { bitmap = await decode(source, 'image/png'); } catch { invalid(); return null; }
          layers.push({ ...layer, bitmap });
          if (bitmap.width !== dimensions.width || bitmap.height !== dimensions.height) { invalid(); return null; }
        }
        if (!current()) return null;
        const previous = cache.get(key);
        if (previous) { if (!warmCurrent) prepared = previous; return previous; }
        const result = { ...variant, bitmap: layers[0]!.bitmap, layers, quad: null, shot: shot.id, frame: 0, plate: false };
        cache.set(key, result);
        decodedBytes += bytes;
        if (!warmCurrent) prepared = result;
        published = true;
        return result;
      } finally {
        if (!published) for (const { bitmap } of layers) bitmap.close();
        unreserve(bytes);
      }
    } catch { return null; }
  }
  async function requestStills(shots: readonly MediaShot[], onReady: (plate: DisplayFrame) => void) {
    cancel();
    prepared = null;
    const epoch = generation;
    const current = () => !destroyed && epoch === generation;
    const fitting = shots.flatMap(shot => {
      const size = plateDimensions(shot);
      const bytes = size ? size.width * size.height * 4 : Infinity;
      return bytes <= capacity ? [{ shot, bytes }] : [];
    });
    const loadStill = async (shot: MediaShot) => {
      const target = { shot, frame: 0, waitForSpace: true };
      const picture = await requestPlate(target, { onUpdate: onReady }, current)
        ?? (current() ? await requestPlate(target, { onUpdate: onReady }, current) : null);
      if (current() && picture) onReady(picture);
      return picture;
    };
    if (fitting.reduce((sum, entry) => sum + entry.bytes, 0) <= capacity) {
      for (const { shot } of fitting) stillPins.add(plateKey(shot.id));
      await Promise.all(fitting.map(({ shot }) => loadStill(shot)));
    } else {
      // Under a one-plate cap, try the dominant picture first, then its fallback.
      for (const { shot } of fitting) {
        if (!current()) break;
        const key = plateKey(shot.id);
        stillPins.add(key);
        if (await loadStill(shot)) break;
        if (current()) stillPins.delete(key);
      }
    }
  }
  return {
    request, requestPlate, requestStills, requestLayers,
    async requestFallback(shot: MediaShot, stack: readonly LiteLayer[], onUpdate: (plate: DisplayFrame) => void) {
      const cached = cache.get(layerKey(stack));
      if (cached) { prepared = cached; return cached; }
      const epoch = generation;
      let selected = false;
      // Anchor metadata can arrive after the still has won the race.
      const current = () => !destroyed && epoch === generation;
      const layer = requestLayers(shot, stack, () => current() && !selected);
      const still = (async () => {
        await warming.get(`${windowEpoch}/${plateKey(shot.id)}`);
        return current() && !selected ? requestPlate({ shot, frame: 0, waitForSpace: true }, { onUpdate }, current) : null;
      })();
      try {
        const picture = await Promise.any([layer, still].map(async work => {
          const frame = await work;
          if (!frame || !current()) throw new Error('Fallback unavailable');
          return frame;
        }));
        if (!current()) return null;
        selected = true;
        prepared = picture;
        return picture;
      } catch { return null; }
    },
    async preloadStills(shots: readonly MediaShot[]) {
      if (destroyed) return;
      await Promise.allSettled(shots.flatMap(shot => {
        const path = shot.plates[aspect];
        return path.startsWith(`${version}/`) && !path.includes('..')
          ? [load(plates, `/media/${path}`, readBytes), load(data, metadataUrl(shot), readJson)] : [];
      }));
    },
    variant: () => ({ aspect, tier }),
    setVariant(nextAspect: Aspect, nextTier: MediaTier) {
      if (aspect === nextAspect && tier === nextTier) return false;
      aspect = nextAspect; tier = nextTier;
      windowEpoch++;
      cancel(); prepared = null;
      releaseOtherVariants();
      wake();
      return true;
    },
    commit(frame: DisplayFrame) {
      if (committed === frame) return;
      committed = frame;
      releaseOtherVariants();
      wake();
    },
    async preload(plan: PreloadPlan, available: readonly ManifestShot[]) {
      if (destroyed) return;
      const jobs: Promise<unknown>[] = [];
      const byId = new Map(available.filter((shot): shot is MediaShot => 'act' in shot && 'chunkCount' in shot && 'aspects' in shot).map(shot => [shot.id, shot]));
      const epoch = windowEpoch;
      windowPaths = new Set(plan.plates);
      windowFallbackIds = new Set([...byId.values()].filter(shot => windowPaths.has(shot.plates[aspect])).map(shot => shot.id));
      const warm = (key: string, start: () => Promise<unknown>) => {
        if (cache.has(key)) return;
        const jobKey = `${epoch}/${key}`;
        let job = warming.get(jobKey);
        if (!job) {
          job = start().finally(() => warming.delete(jobKey));
          warming.set(jobKey, job);
        }
        jobs.push(job);
      };
      for (const path of plan.plates) {
        if (path.startsWith(`${version}/`) && !path.includes('..')) jobs.push(load(plates, `/media/${path}`, readBytes));
      }
      const currentWindow = (path: string) => () => !destroyed && epoch === windowEpoch && windowPaths.has(path);
      for (const id of plan.fallbackShots ?? []) {
        const shot = byId.get(id);
        const stack = shot?.liteLayers?.[aspect];
        if (!shot || !stack?.length) continue;
        warm(layerKey(stack),
          () => requestLayers(shot, stack, currentWindow(shot.plates[aspect])));
      }
      // Older callers can supply just URLs. Warm each distinct standalone plate once.
      const remaining = new Set(plan.plates);
      for (const shot of byId.values()) {
        const path = shot.plates[aspect];
        if (remaining.delete(path)) warm(plateKey(shot.id), () => requestPlate({ shot, frame: 0 }, {}, currentWindow(path), true));
      }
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
      await Promise.allSettled(jobs);
    },
    cancel,
    stats,
    requestedUrls: () => [...requestedUrls],
    destroy() { destroyed = true; generation++; wake(); for (const [key, frame] of cache) release(key, frame); data.clear(); chunks.clear(); plates.clear(); report(); },
  };
}
