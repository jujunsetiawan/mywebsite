import type { Motion } from './store.ts';

export interface FlashGrant {
  cueId: string;
  at: number;
  seq: number;
}

export interface FlashLimiterOptions {
  /** Minimum wall-clock distance between grants, in milliseconds. */
  windowMs?: number;
  /** Maximum retained grants returned by `log`. */
  logLimit?: number;
  onGrant?: (grant: FlashGrant) => void;
}

export interface FlashLimiter {
  request(cueId: string, at: number, motion: Motion): FlashGrant | null;
  log(): readonly FlashGrant[];
}

export const FLASH_WINDOW_MS = 500;

/** One grant authority: at most one pulse per `windowMs`, last grant wins. */
export function createFlashLimiter({
  windowMs = FLASH_WINDOW_MS,
  logLimit = 32,
  onGrant,
}: FlashLimiterOptions = {}): FlashLimiter {
  let last: FlashGrant | null = null;
  let seq = 0;
  const grants: FlashGrant[] = [];
  return {
    request(cueId, at, motion) {
      if (motion === 'reduced' || !cueId || !Number.isFinite(at)) return null;
      if (last && (at < last.at || at - last.at < windowMs)) return null;
      const grant: FlashGrant = Object.freeze({ cueId, at, seq: ++seq });
      last = grant;
      grants.push(grant);
      if (grants.length > logLimit) grants.splice(0, grants.length - logLimit);
      onGrant?.(grant);
      return grant;
    },
    log: () => Object.freeze([...grants]),
  };
}
