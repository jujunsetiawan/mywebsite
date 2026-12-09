import type { Aspect, FlashCue, ManifestShot, Quad } from '../core/manifest-types.ts';
import { FLASH_CUES } from '../core/manifest-types.ts';
import type { FlashGrant } from '../core/flash-limiter.ts';
import type { FilmSnapshot } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';
import { describeAmbient } from './ambient.ts';

export type FlashCueKind = FlashCue | 'ambient';

export const FLASH_COLOR = '#F4F1E8';

export interface FlashPolicy {
  rampMs: number;
  pulseMs: number;
  opacity: number;
  color: string;
  alarmHz: number;
  intrusionHz: number;
}

export const DEFAULT_FLASH_POLICY: FlashPolicy = Object.freeze({
  rampMs: 120,
  pulseMs: 220,
  opacity: 0.55,
  color: FLASH_COLOR,
  alarmHz: 1.4,
  intrusionHz: 1,
});

export interface FlashRequest {
  cueId: FlashCueKind;
  at: number;
}

export interface FlashDraw {
  cueId: FlashCueKind;
  kind: FlashCueKind;
  color: string;
  opacity: number;
  envelope: number;
  fullFrame: boolean;
  text: boolean;
  mask?: Quad;
  quads?: Quad[];
}

export interface FlashRun {
  fired: Set<string>;
  lastProgress: number;
  lastSeq: number;
  lastGrant: FlashGrant | null;
  lastAt: Map<string, number>;
}

export function createFlashRun(): FlashRun {
  return { fired: new Set(), lastProgress: -1, lastSeq: 0, lastGrant: null, lastAt: new Map() };
}

export interface FlashContext {
  timeline: Timeline;
  state: Readonly<FilmSnapshot>;
  /** Monotonic wall-clock milliseconds; flash pulses are realtime, not film time. */
  time: number;
  grants: readonly FlashGrant[];
  policy: FlashPolicy;
}

export interface FlashEvaluation {
  requests: readonly FlashRequest[];
  draw: FlashDraw | null;
  active: boolean;
}

export const DEFAULT_PHONE_QUAD: Quad = [[0.6, 0.55], [0.82, 0.55], [0.82, 0.82], [0.6, 0.82]];
export const CRT_LINE_QUAD: Quad = [[0.08, 0.62], [0.92, 0.62], [0.92, 0.66], [0.08, 0.66]];

const ONE_SHOT = new Set<string>(['lightning', 'crt-line']);
const PERIODIC = new Set<string>(['alarm-pulse', 'beacons', 'intrusion-blink', 'phone-glow']);

const isFlashCue = (value: string): value is FlashCue => (FLASH_CUES as readonly string[]).includes(value);

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Reads a `data-flash-policy` JSON value, falling back per field to safe defaults. */
export function parseFlashPolicy(raw: string | null | undefined): FlashPolicy {
  let source: unknown = {};
  if (raw) {
    try {
      source = JSON.parse(raw);
    } catch {
      source = {};
    }
  }
  const value = typeof source === 'object' && source !== null ? source as Record<string, unknown> : {};
  const color = typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) &&
    value.color.toLowerCase() !== '#ffffff' ? value.color : FLASH_COLOR;
  return {
    rampMs: clamp(value.rampMs, 0, 2_000, DEFAULT_FLASH_POLICY.rampMs),
    pulseMs: clamp(value.pulseMs, 1, 5_000, DEFAULT_FLASH_POLICY.pulseMs),
    opacity: clamp(value.opacity, 0, 1, DEFAULT_FLASH_POLICY.opacity),
    color,
    alarmHz: clamp(value.alarmHz, 0.1, 2, DEFAULT_FLASH_POLICY.alarmHz),
    intrusionHz: clamp(value.intrusionHz, 0.1, 2, DEFAULT_FLASH_POLICY.intrusionHz),
  };
}

function cueKinds(values: readonly string[] | undefined): FlashCue[] {
  const result: FlashCue[] = [];
  for (const value of values ?? []) {
    if (isFlashCue(value) && !result.includes(value)) result.push(value);
  }
  return result;
}

function anchorsFor(shot: ManifestShot, aspect: Aspect): Quad[][] | undefined {
  const anchors = shot.beaconAnchors?.[aspect];
  return anchors?.length ? anchors : undefined;
}

function consumeGrant(run: FlashRun, grant: FlashGrant): void {
  if (!Number.isFinite(grant.seq) || grant.seq <= run.lastSeq) return;
  run.lastSeq = grant.seq;
  run.lastGrant = grant;
  run.lastAt.set(grant.cueId, grant.at);
  if (ONE_SHOT.has(grant.cueId)) run.fired.add(grant.cueId);
}

/** Alarm stays a soft glow: never a bright full-frame flash. */
const ALARM_OPACITY_MAX = 0.1;

function periodDue(run: FlashRun, time: number, cue: FlashCue, policy: FlashPolicy): boolean {
  const hz = cue === 'intrusion-blink' ? policy.intrusionHz : policy.alarmHz;
  const period = 1_000 / Math.max(0.0001, hz);
  const lastAt = run.lastAt.get(cue);
  return lastAt === undefined || time - lastAt >= period;
}

function drawFor(
  run: FlashRun,
  shot: ManifestShot,
  state: Readonly<FilmSnapshot>,
  cues: readonly FlashCue[],
  time: number,
  policy: FlashPolicy,
): FlashDraw | null {
  const grant = run.lastGrant;
  if (!grant) return null;
  const elapsed = time - grant.at;
  if (!(elapsed >= 0)) return null;
  const span = Math.max(1, policy.pulseMs);
  if (elapsed >= span) return null;
  const ramp = Math.min(Math.max(0, policy.rampMs), span);
  const envelope = elapsed < ramp
    ? Math.max(1e-3, elapsed / Math.max(1, ramp))
    : Math.max(0, 1 - (elapsed - ramp) / Math.max(1, span - ramp));
  if (!(envelope > 0)) return null;
  const kind = grant.cueId;
  if (kind === 'ambient' || !isFlashCue(kind) || !cues.includes(kind)) return null;
  const opacity = policy.opacity * envelope;
  if (opacity <= 0) return null;
  const base = { cueId: kind, kind, color: policy.color, opacity, envelope, fullFrame: false, text: false };
  if (kind === 'intrusion-blink') return { ...base, text: true };
  if (kind === 'alarm-pulse') return { ...base, fullFrame: true, opacity: Math.min(opacity * 0.16, ALARM_OPACITY_MAX) };
  if (kind === 'lightning') {
    const mask = shot.effectMask?.[state.aspect];
    return mask ? { ...base, mask } : { ...base, fullFrame: true };
  }
  if (kind === 'phone-glow') return { ...base, quads: [DEFAULT_PHONE_QUAD] };
  if (kind === 'crt-line') return { ...base, quads: [CRT_LINE_QUAD] };
  const anchors = anchorsFor(shot, state.aspect);
  if (!anchors) return null;
  return { ...base, quads: anchors[anchors.length - 1] };
}

/** Current-beat cue requests plus the overlay draw owned by the most recent grant. */
export function evaluateFlash(
  run: FlashRun,
  context: FlashContext,
  request: (cueId: FlashCueKind, at: number) => FlashGrant | null,
): FlashEvaluation {
  const { timeline, state, time, policy, grants } = context;
  const frame = timeline.resolve(state.progress);
  if (state.motion === 'reduced') {
    run.fired.clear();
    run.lastAt.clear();
    run.lastProgress = state.progress;
    return { requests: [], draw: null, active: false };
  }
  if (state.progress < run.lastProgress) {
    run.fired.clear();
    run.lastAt.clear();
  }
  run.lastProgress = state.progress;
  for (const grant of grants) consumeGrant(run, grant);
  const beat = timeline.beats.find(candidate => candidate.id === frame.beat);
  const cues = cueKinds((beat as { cueIds?: readonly string[] } | undefined)?.cueIds);
  const ambient = describeAmbient(frame.shot, 0, state.motion)?.flashRequest === true;
  const requests: FlashRequest[] = [];
  for (const cue of cues) {
    if (ONE_SHOT.has(cue)) {
      if (!run.fired.has(cue)) requests.push({ cueId: cue, at: time });
    } else if (PERIODIC.has(cue) && periodDue(run, time, cue, policy)) {
      requests.push({ cueId: cue, at: time });
    }
  }
  if (ambient) requests.push({ cueId: 'ambient', at: time });
  for (const item of requests) {
    const grant = request(item.cueId, item.at);
    if (grant) consumeGrant(run, grant);
  }
  const draw = drawFor(run, frame.shot, state, cues, time, policy);
  const active = cues.some(cue => PERIODIC.has(cue)) ||
    cues.some(cue => ONE_SHOT.has(cue) && !run.fired.has(cue)) || draw !== null;
  return { requests, draw, active };
}
