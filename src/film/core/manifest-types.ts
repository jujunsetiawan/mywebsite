export type Point = [number, number];
export type Quad = [Point, Point, Point, Point];
export interface MonitorFrames { frames: Quad[] }
export interface AmbientLoop { id: string; frameCount: number; fps: number; breathAmplitude: number; breathFrequency: number; flashCapable?: boolean }
export type Aspect = '16x9' | '9x16';
export type MediaTier = '1080' | '720' | '540';
export const FLASH_CUES = ['lightning', 'alarm-pulse', 'intrusion-blink', 'beacons', 'phone-glow', 'crt-line'] as const;
export type FlashCue = (typeof FLASH_CUES)[number];
export interface MediaVariant { aspect: Aspect; frameCount: number; tiers: { tier: MediaTier; width: number; height: number; totalBytes: number; chunkBytes: number[] }[] }
export interface MediaChunk { url: string; totalBytes: number; slices: { offset: number; length: number }[] }
export interface ManifestShot {
  id: string;
  frameCount: number;
  authoringFps: number;
  monitorFrames?: string;
  ambient?: AmbientLoop;
  effectMask?: Partial<Record<Aspect, Quad>>;
  beaconAnchors?: Partial<Record<Aspect, Quad[][]>>;
  flashCues?: FlashCue[];
}
export interface LiteLayer { url: string; depth: number; factor: number; monitor?: Quad }
export interface MediaShot extends ManifestShot { act: string; chunkSize: 72; chunkCount: number; urlPattern: string; aspects: MediaVariant[]; plates: Record<Aspect, string>; liteLayers: Record<Aspect, LiteLayer[]>; flashMarkers: number[] }
export interface Manifest { schemaVersion: 1; mediaVersion: string; assetTier: 'placeholder'; shots: ManifestShot[]; bench?: MediaChunk; ambientClips?: (MediaChunk & { act: string; id: string; fps: number })[] }

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** Optional benchmark metadata must not prevent film playback. */
export function playbackManifest(value: unknown): Manifest | null {
  if (!record(value)) return null;
  if (value.bench !== undefined && !isMediaChunk(value.bench)) {
    const { bench: _invalidBench, ...playback } = value;
    return isManifest(playback) ? playback : null;
  }
  return isManifest(value) ? value : null;
}

export function isManifest(v: unknown): v is Manifest {
  if (!record(v) || v.schemaVersion !== 1 || typeof v.mediaVersion !== 'string' || v.assetTier !== 'placeholder' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(v.mediaVersion) || v.mediaVersion === 'latest' || !Array.isArray(v.shots) || !v.shots.length ||
      (v.bench !== undefined && !isMediaChunk(v.bench)) ||
      (v.ambientClips !== undefined && (!Array.isArray(v.ambientClips) || !v.ambientClips.every(c => isMediaChunk(c) && record(c) && typeof c.act === 'string' && typeof c.id === 'string' && positiveInt(c.fps))))) return false;
  const ids = new Set<string>();
  for (const shot of v.shots) {
    if (v.mediaVersion === 'placeholder-v1' && record(shot) &&
        !['act', 'chunkSize', 'chunkCount', 'urlPattern', 'aspects', 'plates', 'liteLayers', 'flashMarkers', 'flashCues', 'effectMask', 'beaconAnchors'].some(k => k in shot)) {
      if (typeof shot.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(shot.id) || ids.has(shot.id) ||
          !positiveInt(shot.frameCount) || !positiveInt(shot.authoringFps) ||
          (shot.monitorFrames !== undefined && (typeof shot.monitorFrames !== 'string' || !/^\/film-frames\/[a-z0-9-]+\.json$/.test(shot.monitorFrames))) ||
          (shot.ambient !== undefined && !isAmbientLoop(shot.ambient))) return false;
      ids.add(shot.id);
      continue;
    }
    if (!record(shot) || typeof shot.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(shot.id) ||
        ids.has(shot.id) || !positiveInt(shot.frameCount) || !positiveInt(shot.authoringFps) ||
        typeof shot.act !== 'string' || !/^[IVX]+$/.test(shot.act) || shot.chunkSize !== 72 || !positiveInt(shot.chunkCount) ||
        shot.urlPattern !== '<media-base>/<mediaVersion>/<shot-id>/<aspect>/<tier>/chunk-NNNN.bin' ||
        !Array.isArray(shot.aspects) || !shot.aspects.every(isVariant) || !record(shot.plates) || !record(shot.liteLayers) ||
        !['16x9', '9x16'].every(a => typeof (shot.plates as Record<string, unknown>)[a] === 'string' && isLiteStack((shot.liteLayers as Record<string, unknown>)[a], `${v.mediaVersion}/${shot.id}/${a}`)) ||
        !Array.isArray(shot.flashMarkers) || !shot.flashMarkers.every(n => Number.isSafeInteger(n) && n >= 0 && n < (shot.frameCount as number)) ||
        (shot.flashCues !== undefined && (!Array.isArray(shot.flashCues) || !shot.flashCues.every(c => (FLASH_CUES as readonly string[]).includes(c)))) ||
        (shot.effectMask !== undefined && !isEffectMask(shot.effectMask)) ||
        (shot.beaconAnchors !== undefined && !isBeaconAnchors(shot.beaconAnchors)) ||
        (shot.monitorFrames !== undefined && (typeof shot.monitorFrames !== 'string' || !/^\/film-frames\/[a-z0-9-]+\.json$/.test(shot.monitorFrames))) ||
        (shot.ambient !== undefined && !isAmbientLoop(shot.ambient))) return false;
    ids.add(shot.id);
    for (const [aspect, tiers] of [['16x9', ['1080', '720', '540']], ['9x16', ['720', '540']]] as const) {
      const matches = (shot.aspects as MediaVariant[]).filter(v => v.aspect === aspect);
      if (matches.length !== 1 || matches[0]!.frameCount !== shot.frameCount ||
          matches[0]!.tiers.length !== tiers.length ||
          !tiers.every(t => matches[0]!.tiers.filter(entry => entry.tier === t && entry.chunkBytes.length === shot.chunkCount).length === 1)) return false;
    }
  }
  return true;
}

const normalized = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;

export function isLiteStack(value: unknown, base: string): value is LiteLayer[] {
  if (!Array.isArray(value) || value.length < 2) return false;
  const urls = new Set<string>();
  let previous = Infinity, anchors = 0;
  for (const layer of value) {
    if (!record(layer) || typeof layer.url !== 'string' || !layer.url.startsWith(`${base}/`) ||
        !/^lite-[a-z0-9]+(?:-[a-z0-9]+)*\.png$/.test(layer.url.slice(base.length + 1)) || urls.has(layer.url) ||
        !normalized(layer.depth) || layer.depth >= previous || !normalized(layer.factor)) return false;
    if (layer.monitor !== undefined && (++anchors > 1 || !isMonitorFrames({ frames: [layer.monitor] }, 1))) return false;
    urls.add(layer.url);
    previous = layer.depth;
  }
  return true;
}

function isMediaChunk(value: unknown): value is MediaChunk {
  return record(value) && typeof value.url === 'string' && positiveInt(value.totalBytes) && Array.isArray(value.slices) &&
    value.slices.length > 0 && value.slices.every(s => record(s) && Number.isSafeInteger(s.offset) && (s.offset as number) >= 0 && positiveInt(s.length));
}

function isVariant(value: unknown): value is MediaVariant {
  return record(value) && (value.aspect === '16x9' || value.aspect === '9x16') && positiveInt(value.frameCount) &&
    Array.isArray(value.tiers) && value.tiers.every(t => record(t) && ['1080', '720', '540'].includes(t.tier as string) &&
      positiveInt(t.width) && positiveInt(t.height) && positiveInt(t.totalBytes) && Array.isArray(t.chunkBytes) && t.chunkBytes.every(positiveInt));
}

function isAmbientLoop(value: unknown): value is AmbientLoop {
  return record(value) && typeof value.id === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value.id) &&
    positiveInt(value.frameCount) && typeof value.fps === 'number' && Number.isFinite(value.fps) && value.fps > 0 &&
    typeof value.breathAmplitude === 'number' && Number.isFinite(value.breathAmplitude) && value.breathAmplitude >= 0 && value.breathAmplitude <= 1 &&
    typeof value.breathFrequency === 'number' && Number.isFinite(value.breathFrequency) && value.breathFrequency >= 0 &&
    (value.flashCapable === undefined || typeof value.flashCapable === 'boolean');
}

export function isMonitorFrames(value: unknown, count: number): value is MonitorFrames {
  if (!record(value) || !Array.isArray(value.frames) || value.frames.length !== count) return false;
  return value.frames.every((quad: unknown) => {
    if (!Array.isArray(quad) || quad.length !== 4 || !quad.every(p => Array.isArray(p) && p.length === 2 && p.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))) return false;
    // Strict convexity also rejects self-intersections and degenerate edges.
    return quad.every((p, i) => {
      const b = quad[(i + 1) % 4], c = quad[(i + 2) % 4];
      return (b[0] - p[0]) * (c[1] - b[1]) - (b[1] - p[1]) * (c[0] - b[0]) > 1e-8;
    });
  });
}

export function isQuad(value: unknown): value is Quad {
  return isMonitorFrames({ frames: [value] }, 1);
}

function isEffectMask(value: unknown): value is Partial<Record<Aspect, Quad>> {
  return record(value) && Object.keys(value).every(key => key === '16x9' || key === '9x16') &&
    Object.values(value).every(isQuad);
}

function isBeaconAnchors(value: unknown): value is Partial<Record<Aspect, Quad[][]>> {
  return record(value) && Object.keys(value).every(key => key === '16x9' || key === '9x16') &&
    Object.values(value).every(stages => Array.isArray(stages) && stages.length > 0 && stages.every(stage => Array.isArray(stage) && stage.length > 0 && stage.every(isQuad)));
}

