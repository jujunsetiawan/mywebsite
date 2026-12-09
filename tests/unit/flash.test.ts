import { expect, it } from 'vitest';
import { buildTimeline } from '../../src/film/core/timeline.ts';
import { createFlashRun, evaluateFlash, parseFlashPolicy, FLASH_COLOR } from '../../src/film/systems/flash.ts';
import type { FlashGrant } from '../../src/film/core/flash-limiter.ts';
import type { FilmSnapshot } from '../../src/film/core/store.ts';
import type { Manifest, ManifestShot } from '../../src/film/core/manifest-types.ts';

const mask: [[number, number], [number, number], [number, number], [number, number]] = [[0.2, 0.2], [0.4, 0.2], [0.4, 0.5], [0.2, 0.5]];
const anchor = (x: number): [[number, number], [number, number], [number, number], [number, number]] =>
  [[x, 0.2], [x + 0.035, 0.2], [x + 0.035, 0.235], [x, 0.235]];

const manifest = {
  schemaVersion: 1 as const,
  mediaVersion: 'test-v1',
  assetTier: 'placeholder' as const,
  shots: [{
    id: 'one', frameCount: 4, authoringFps: 24, flashCues: ['lightning'],
    effectMask: { '16x9': mask },
    beaconAnchors: { '16x9': [[anchor(0.1)], [anchor(0.1), anchor(0.2)], [anchor(0.1), anchor(0.2), anchor(0.3)]] },
  }],
} satisfies Manifest;

const state = (overrides: Partial<FilmSnapshot> = {}): FilmSnapshot => ({
  progress: 0, cause: 'scroll', aspect: '16x9', tier: 'cinematic', tierSource: 'default', assetTier: '540',
  recommendedTier: null, uaLabel: null, beatAssetOverrides: [], motion: 'full', cc: false, ...overrides,
});

function fixture(cueIds: string[], withAnchors = true) {
  const shot: ManifestShot = {
    id: 'one', frameCount: 4, authoringFps: 24, flashCues: ['lightning'], effectMask: { '16x9': mask },
    ...(withAnchors ? { beaconAnchors: { '16x9': [[anchor(0.1)], [anchor(0.1), anchor(0.2)], [anchor(0.1), anchor(0.2), anchor(0.3)]] } } : {}),
  };
  const map = { beats: [{ id: 'I.1', start: 0, end: 1, shotIds: ['one'], scrollWeight: 1, holdReason: 'none', hubLighting: 'night-rain', cueIds }] } as any;
  const timeline = buildTimeline(map, { ...manifest, shots: [shot] })!;
  let seq = 0;
  let lastGrantAt = Number.NEGATIVE_INFINITY;
  const granted: FlashGrant[] = [];
  const request = (cueId: string, at: number): FlashGrant | null => {
    if (at - lastGrantAt < 500) return null;
    lastGrantAt = at;
    const grant: FlashGrant = { cueId, at, seq: ++seq };
    granted.push(grant);
    return grant;
  };
  const run = createFlashRun();
  const policy = parseFlashPolicy(null);
  const evaluate = (time: number, overrides: Partial<FilmSnapshot> = {}) => {
    const snapshot = state(overrides);
    return {
      result: evaluateFlash(run, { timeline, state: snapshot, time, grants: granted, policy }, request),
      run,
    };
  };
  return { evaluate, granted };
}

it('fires lightning once per forward traversal and holds the pulse envelope', () => {
  const { evaluate } = fixture(['lightning']);
  const first = evaluate(0).result;
  expect(first.requests).toEqual([{ cueId: 'lightning', at: 0 }]);
  expect(first.draw).toMatchObject({ cueId: 'lightning', kind: 'lightning', color: FLASH_COLOR, mask });
  expect(first.active).toBe(true);

  const during = evaluate(100).result;
  expect(during.requests).toEqual([]);
  expect(during.draw).not.toBeNull();

  const after = evaluate(300).result;
  expect(after.draw).toBeNull();
  expect(after.active).toBe(false);
});

it('blinks the widest beacon stage in phase on every pulse', () => {
  const { evaluate } = fixture(['beacons']);
  expect(evaluate(0).result.draw?.quads).toHaveLength(3);
  expect(evaluate(800).result.draw?.quads).toHaveLength(3);
  expect(evaluate(1600).result.draw?.quads).toHaveLength(3);
});

it('draws no beacon pixels when the manifest has no anchors', () => {
  const { evaluate } = fixture(['beacons'], false);
  expect(evaluate(0).result.draw).toBeNull();
});

it('runs alarm at its declared rate as a soft full-frame glow', () => {
  const { evaluate } = fixture(['alarm-pulse']);
  const first = evaluate(0).result;
  expect(first.draw).toMatchObject({ fullFrame: true, text: false });
  expect(evaluate(120).result.draw?.opacity).toBeLessThanOrEqual(0.1);
  expect(evaluate(500).result.requests).toEqual([]);
  expect(evaluate(800).result.requests).toEqual([{ cueId: 'alarm-pulse', at: 800 }]);
});

it('acknowledges intrusion as text only and crt-line as a thin band', () => {
  const intrusion = fixture(['intrusion-blink']).evaluate(0).result.draw;
  expect(intrusion).toMatchObject({ text: true });
  expect(intrusion?.quads).toBeUndefined();

  const crt = fixture(['crt-line']).evaluate(0).result.draw;
  expect(crt?.text).toBe(false);
  expect(crt?.quads).toHaveLength(1);
});

it('keeps independent phases for two periodic cues on one beat', () => {
  const { evaluate, granted } = fixture(['alarm-pulse', 'beacons']);
  for (let time = 0; time <= 1_400; time += 100) evaluate(time);
  const ids = granted.map(grant => grant.cueId);
  expect(ids).toContain('alarm-pulse');
  expect(ids).toContain('beacons');
  for (let i = 1; i < granted.length; i++) {
    expect(granted[i]!.at - granted[i - 1]!.at).toBeGreaterThanOrEqual(500);
  }
});

it('never requests or draws under reduced motion', () => {
  const { evaluate } = fixture(['lightning', 'alarm-pulse', 'intrusion-blink', 'beacons']);
  const result = evaluate(0, { motion: 'reduced' }).result;
  expect(result).toEqual({ requests: [], draw: null, active: false });
});

it('rewinds one-shot memory when progress reverses', () => {
  const { evaluate } = fixture(['lightning']);
  expect(evaluate(0, { progress: 0.5 }).result.requests).toHaveLength(1);
  expect(evaluate(0, { progress: 0.5 }).result.requests).toEqual([]);
  expect(evaluate(0, { progress: 0 }).result.requests).toHaveLength(1);
});

it('parses policy values safely and rejects pure white', () => {
  expect(parseFlashPolicy('{"rampMs":-5,"pulseMs":99999,"opacity":2,"color":"#ffffff","alarmHz":9}')).toMatchObject({
    rampMs: 0, pulseMs: 5_000, opacity: 1, color: FLASH_COLOR, alarmHz: 2,
  });
  expect(parseFlashPolicy('not json')).toEqual(parseFlashPolicy(null));
});
