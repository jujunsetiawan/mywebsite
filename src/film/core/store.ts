import type { Timeline } from './timeline.ts';
import type { Aspect, MediaTier } from './manifest-types.ts';
import type { CapabilityRecommendation } from './capability.ts';

export type FilmCause = 'scroll' | 'resume' | 'seek' | 'boot' | 'clamp';
export const MOTION_MODES = ['full', 'reduced'] as const;
export type Motion = (typeof MOTION_MODES)[number];
export type PresentationTier = 'cinematic' | 'lite';
export const isMotion = (value: unknown): value is Motion => MOTION_MODES.some(mode => value === mode);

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
  aspect: Aspect;
  tier: PresentationTier;
  tierSource: 'default' | 'manual';
  assetTier: MediaTier;
  recommendedTier: PresentationTier | null;
  uaLabel: string | null;
  beatAssetOverrides: readonly string[];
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
  subscribeExplicitMotion(listener: (motion: Motion) => void): () => void;
  getHolds(): readonly HoldReason[];
  addHold(reason: HoldReason): void;
  releaseHold(reason: HoldReason): void;
  handOverHold(from: HoldReason, to: HoldReason): void;
  seek(beatId: string): boolean;
  setProgress(progress: number, cause: FilmCause): void;
  setAspect(aspect: Aspect): void;
  setTier(tier: PresentationTier): void;
  setAssetTier(tier: MediaTier): void;
  publishCapability(result: CapabilityRecommendation): void;
  degradeBeat(beatId: string): void;
  setMotion(motion: Motion, source?: 'explicit'): void;
  setCc(enabled: boolean): void;
}

const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
const isHoldReason = (value: unknown): value is HoldReason =>
  typeof value === 'string' && (HOLD_REASONS as readonly string[]).includes(value);

export function createFilmStore(timeline: Timeline, defaults: { mode: PresentationTier; tier: MediaTier } = { mode: 'cinematic', tier: '540' }): FilmStore {
  const noOverrides: readonly string[] = Object.freeze([]);
  let snapshot: Readonly<FilmSnapshot> = Object.freeze({ progress: 0, cause: 'resume', aspect: '16x9', tier: defaults.mode, tierSource: 'default', assetTier: defaults.tier, recommendedTier: null, uaLabel: null, beatAssetOverrides: noOverrides, motion: 'full', cc: false });
  let benchmarkAssetTier = defaults.tier;
  const automaticTier = (motion: Motion, recommendation: PresentationTier | null) => motion === 'reduced' ? 'lite' : recommendation ?? defaults.mode;
  let holds: readonly HoldReason[] = Object.freeze([]);
  const listeners = new Set<(next: Readonly<FilmSnapshot>) => void>();
  const progressListeners = new Set<(transition: ProgressTransition) => void>();
  const holdListeners = new Set<(change: Readonly<HoldChange>) => void>();
  const explicitMotionListeners = new Set<(motion: Motion) => void>();
  const update = (next: FilmSnapshot) => {
    if (next.tier !== snapshot.tier || next.assetTier !== snapshot.assetTier) next.beatAssetOverrides = noOverrides;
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
    subscribeExplicitMotion: listener => {
      explicitMotionListeners.add(listener);
      return () => explicitMotionListeners.delete(listener);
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
    setAspect: aspect => { if (aspect !== snapshot.aspect) update({ ...snapshot, aspect, cause: 'resume' }); },
    setTier: tier => update({ ...snapshot, tier, tierSource: 'manual',
      assetTier: snapshot.tier === 'lite' && tier === 'cinematic' ? benchmarkAssetTier : snapshot.assetTier }),
    setAssetTier: assetTier => update({ ...snapshot, assetTier }),
    publishCapability: ({ mode, tier, uaLabel }) => {
      if (snapshot.recommendedTier !== null) return;
      benchmarkAssetTier = tier;
      update({ ...snapshot, recommendedTier: mode, uaLabel, assetTier: tier, tier: snapshot.tierSource === 'manual' ? snapshot.tier : automaticTier(snapshot.motion, mode) });
    },
    degradeBeat: beatId => {
      if (timeline.startOf(beatId) !== null && !snapshot.beatAssetOverrides.includes(beatId)) {
        update({ ...snapshot, beatAssetOverrides: Object.freeze([...snapshot.beatAssetOverrides, beatId]) });
      }
    },
    setMotion: (motion, source) => {
      update({ ...snapshot, motion, tier: snapshot.tierSource === 'manual' ? snapshot.tier : automaticTier(motion, snapshot.recommendedTier) });
      if (source === 'explicit') explicitMotionListeners.forEach(listener => listener(motion));
    },
    setCc: cc => update({ ...snapshot, cc }),
  };
}
