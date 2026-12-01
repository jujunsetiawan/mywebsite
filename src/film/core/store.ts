import type { Timeline } from './timeline.ts';

export type FilmCause = 'scroll' | 'resume' | 'seek' | 'boot';
export type AssetTier = 'placeholder';
export type Motion = 'full';

export interface FilmSnapshot {
  progress: number;
  cause: FilmCause;
  aspect: number;
  tier: AssetTier;
  motion: Motion;
}

export interface FilmStore {
  getSnapshot(): Readonly<FilmSnapshot>;
  subscribe(listener: (snapshot: Readonly<FilmSnapshot>) => void): () => void;
  seek(beatId: string): boolean;
  setProgress(progress: number, cause: FilmCause): void;
  setAspect(aspect: number): void;
  setTier(tier: AssetTier): void;
  setMotion(motion: Motion): void;
}

const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

export function createFilmStore(timeline: Timeline): FilmStore {
  let snapshot: Readonly<FilmSnapshot> = Object.freeze({ progress: 0, cause: 'resume', aspect: 1, tier: 'placeholder', motion: 'full' });
  const listeners = new Set<(next: Readonly<FilmSnapshot>) => void>();
  const update = (next: FilmSnapshot) => {
    snapshot = Object.freeze(next);
    listeners.forEach(listener => listener(snapshot));
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    seek: beatId => {
      const progress = timeline.startOf(beatId);
      if (progress === null) return false;
      update({ ...snapshot, progress, cause: 'seek' });
      return true;
    },
    setProgress: (progress, cause) => update({ ...snapshot, progress: clamp(progress), cause }),
    setAspect: aspect => update({ ...snapshot, aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : snapshot.aspect }),
    setTier: tier => update({ ...snapshot, tier }),
    setMotion: motion => update({ ...snapshot, motion }),
  };
}
