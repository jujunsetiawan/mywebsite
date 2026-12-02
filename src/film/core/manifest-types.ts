export type Point = [number, number];
export type Quad = [Point, Point, Point, Point];
export interface MonitorFrames { frames: Quad[] }
export interface AmbientLoop { id: string; frameCount: number; fps: number; breathAmplitude: number; breathFrequency: number; flashCapable?: boolean }
export interface ManifestShot { id: string; frameCount: number; authoringFps: number; monitorFrames?: string; ambient?: AmbientLoop }
export interface Manifest { schemaVersion: 1; mediaVersion: string; assetTier: 'placeholder'; shots: ManifestShot[] }

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

export function isManifest(v: unknown): v is Manifest {
  if (!record(v) || v.schemaVersion !== 1 || typeof v.mediaVersion !== 'string' || v.assetTier !== 'placeholder' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(v.mediaVersion) || !Array.isArray(v.shots) || !v.shots.length) return false;
  const ids = new Set<string>();
  for (const shot of v.shots) {
    if (!record(shot) || typeof shot.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(shot.id) ||
        ids.has(shot.id) || !positiveInt(shot.frameCount) || !positiveInt(shot.authoringFps) ||
        (shot.monitorFrames !== undefined && (typeof shot.monitorFrames !== 'string' || !/^\/film-frames\/[a-z0-9-]+\.json$/.test(shot.monitorFrames))) ||
        (shot.ambient !== undefined && !isAmbientLoop(shot.ambient))) return false;
    ids.add(shot.id);
  }
  return true;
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
