import type { Timeline } from './timeline.ts';

export type FilmCause = 'scroll' | 'resume' | 'seek' | 'boot' | 'clamp';
export type AssetTier = 'placeholder';
export type Motion = 'full' | 'reduced';

export const HOLD_REASONS = ['game', 'nameCard', 'hub', 'menu'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];
export type HoldCause = 'hold' | 'seek';

export interface HoldChange {
  readonly holds: readonly HoldReason[];
  readonly cause: HoldCause;
}

export interface FilmSnapshot {
  cc: boolean;
  progress: number;
  cause: FilmCause;
  aspect: number;
  tier: AssetTier;
  motion: Motion;
}

export interface ProgressTransition {
  readonly from: number;
  readonly to: number;
  readonly cause: FilmCause;
}

export interface FilmStore {
  getSnapshot(): Readonly<FilmSnapshot>;
  subscribe(listener: (snapshot: Readonly<FilmSnapshot>) => void): () => void;
  subscribeProgress(listener: (transition: ProgressTransition) => void): () => void;
  subscribeHolds(listener: (change: Readonly<HoldChange>) => void): () => void;
  getHolds(): readonly HoldReason[];
  addHold(reason: HoldReason): void;
  releaseHold(reason: HoldReason): void;
  handOverHold(from: HoldReason, to: HoldReason): void;
  seek(beatId: string): boolean;
  setProgress(progress: number, cause: FilmCause): void;
  setAspect(aspect: number): void;
  setTier(tier: AssetTier): void;
  setMotion(motion: Motion): void;
  setCc(enabled: boolean): void;
}

const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const isHoldReason = (value: unknown): value is HoldReason =>
  typeof value === 'string' && (HOLD_REASONS as readonly string[]).includes(value);

export function createFilmStore(timeline: Timeline): FilmStore {
  let snapshot: Readonly<FilmSnapshot> = Object.freeze({ progress: 0, cause: 'resume', aspect: 1, tier: 'placeholder', motion: 'full', cc: false });
  let holds: readonly HoldReason[] = Object.freeze([]);
  const listeners = new Set<(next: Readonly<FilmSnapshot>) => void>();
  const progressListeners = new Set<(transition: ProgressTransition) => void>();
  const holdListeners = new Set<(change: Readonly<HoldChange>) => void>();
  const update = (next: FilmSnapshot) => {
    snapshot = Object.freeze(next);
    listeners.forEach(listener => listener(snapshot));
  };
  const updateProgress = (progress: number, cause: FilmCause) => {
    const transition = Object.freeze({ from: snapshot.progress, to: clamp(progress), cause });
    update({ ...snapshot, progress: transition.to, cause });
    progressListeners.forEach(listener => listener(transition));
  };
  const setHolds = (next: readonly HoldReason[], cause: HoldCause) => {
    holds = Object.freeze([...next]);
    const change: Readonly<HoldChange> = Object.freeze({ holds, cause });
    holdListeners.forEach(listener => listener(change));
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeProgress: listener => {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    },
    subscribeHolds: listener => {
      holdListeners.add(listener);
      return () => holdListeners.delete(listener);
    },
    getHolds: () => holds,
    addHold: reason => {
      if (!isHoldReason(reason) || holds.includes(reason)) return;
      setHolds([...holds, reason], 'hold');
    },
    releaseHold: reason => {
      if (!holds.includes(reason)) return;
      setHolds(holds.filter(candidate => candidate !== reason), 'hold');
    },
    handOverHold: (from, to) => {
      if (!isHoldReason(to)) return;
      if (!isHoldReason(from) || !holds.includes(from)) {
        if (!holds.includes(to)) setHolds([...holds, to], 'hold');
        return;
      }
      if (from === to) return;
      const next = holds
        .map(reason => (reason === from ? to : reason))
        .filter((reason, index, all) => all.indexOf(reason) === index);
      setHolds(next, 'hold');
    },
    seek: beatId => {
      const progress = timeline.startOf(beatId);
      if (progress === null) return false;
      updateProgress(progress, 'seek');
      if (holds.length > 0) setHolds([], 'seek');
      return true;
    },
    setProgress: updateProgress,
    setAspect: aspect => update({ ...snapshot, aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : snapshot.aspect }),
    setTier: tier => update({ ...snapshot, tier }),
    setMotion: motion => update({ ...snapshot, motion }),
    setCc: cc => update({ ...snapshot, cc }),
  };
}
