export interface ManifestShot { id: string; frameCount: number; authoringFps: number }
export interface Manifest { schemaVersion: 1; mediaVersion: string; assetTier: 'placeholder'; shots: ManifestShot[] }

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

export function isManifest(v: unknown): v is Manifest {
  if (!record(v) || v.schemaVersion !== 1 || typeof v.mediaVersion !== 'string' || v.assetTier !== 'placeholder' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(v.mediaVersion) || !Array.isArray(v.shots) || !v.shots.length) return false;
  const ids = new Set<string>();
  for (const shot of v.shots) {
    if (!record(shot) || typeof shot.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(shot.id) ||
        ids.has(shot.id) || !positiveInt(shot.frameCount) || !positiveInt(shot.authoringFps)) return false;
    ids.add(shot.id);
  }
  return true;
}
