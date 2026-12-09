import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../scripts/manifest/schema.ts';
import committed from '../../content/asset-manifest.json';

const variant = (aspect: string, tiers: string[]) => ({ aspect, frameCount: 24, tiers: tiers.map(tier => ({ tier, width: aspect === '16x9' ? ({ '1080': 1920, '720': 1280, '540': 960 } as Record<string, number>)[tier] : ({ '720': 720, '540': 540 } as Record<string, number>)[tier], height: aspect === '16x9' ? Number(tier) : ({ '720': 1280, '540': 960 } as Record<string, number>)[tier], totalBytes: 10, chunkBytes: [10] })) });
const layers = (aspect: string, shot = 'act-one') => ['sky', 'city', 'room', 'glass'].map((id, i) => ({
  url: `test-2026-12-02/${shot}/${aspect}/lite-${id}.png`, depth: (4 - i) / 5, factor: 1,
}));
const manifest = () => ({ schemaVersion: 1, mediaVersion: 'test-2026-12-02', assetTier: 'placeholder', shots: [{ id: 'act-one', act: 'I', frameCount: 24, authoringFps: 24, chunkSize: 72, chunkCount: 1, urlPattern: '<media-base>/<mediaVersion>/<shot-id>/<aspect>/<tier>/chunk-NNNN.bin', aspects: [variant('16x9', ['1080', '720', '540']), variant('9x16', ['720', '540'])], plates: { '16x9': 'test-2026-12-02/act-one/16x9/plate.avif', '9x16': 'test-2026-12-02/act-one/9x16/plate.avif' }, liteLayers: { '16x9': layers('16x9'), '9x16': layers('9x16') }, flashMarkers: [] }] });
const bareManifest = manifest;
const completeManifest = () => ({ ...bareManifest(), bench: { url: 'test-2026-12-02/bench/16x9/720/chunk-0000.bin', totalBytes: 2, slices: [{ offset: 0, length: 2 }] }, ambientClips: [{ act: 'I', id: 'ambient-i', fps: 8, url: 'test-2026-12-02/ambient-i/16x9/540/chunk-0000.bin', totalBytes: 2, slices: [{ offset: 0, length: 2 }] }] });
const beats = [{ id: 'I.1', shotIds: ['act-one'] }];

describe('manifest validation', () => {
  it('rejects a monitor quad attached to a non-glass layer', () => {
    const m = structuredClone(committed);
    const stack = m.shots[0]!.liteLayers['16x9'];
    const glass = stack.at(-1)!;
    Object.assign(stack[0]!, { monitor: glass.monitor });
    delete glass.monitor;
    const { errors } = validateManifest(m, m.shots.map(shot => ({ id: shot.id, shotIds: [shot.id] })));
    expect(errors).toContainEqual(expect.stringMatching(/act-one 16x9.*glass anchor/));
  });
  it('budgets a Lite watch independently for both aspects', () => {
    const result = validateManifest(committed, committed.shots.map(shot => ({ id: shot.id, shotIds: [shot.id] })));
    expect(result.errors).toEqual([]);
    expect(result.counts['16x9/lite']).toBe(36);
    expect(result.counts['9x16/lite']).toBe(36);
  });
  it('rejects a Lite-only budget over 150 even when the other aspect fits', () => {
    const m = completeManifest();
    m.shots[0]!.liteLayers['9x16'].unshift(...Array.from({ length: 145 }, (_, i) => ({
      url: `test-2026-12-02/act-one/9x16/lite-city-${i}.png`, depth: 1 - i / 800, factor: 0.4,
    })));
    const { errors, counts } = validateManifest(m, beats);
    expect(errors).toContain('9x16/lite: 152 requests exceeds 150');
    expect(counts['16x9/lite']).toBe(7);
  });
  it('rejects auxiliary aliases to shot assets and mismatched beat acts', () => {
    const m = completeManifest();
    m.bench.url = 'test-2026-12-02/act-one/16x9/720/chunk-0000.bin';
    expect(validateManifest(m, [{ id: 'II.1', shotIds: ['act-one'] }]).errors.join(' ')).toMatch(/act|beat/i);
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/auxiliary|bench/i);
  });
  it('requires a benchmark and one ambient clip for each represented act', () => {
    const m = structuredClone(committed);
    const { bench: _bench, ...withoutBench } = m;
    expect(validateManifest(withoutBench, beats).errors.join(' ')).toMatch(/bench/i);
    m.ambientClips = m.ambientClips.filter(clip => clip.act !== 'III');
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/ambient.*III/i);
  });
  it('accepts complete media and counts requests', () => {
    const result = validateManifest(completeManifest(), beats);
    expect(result.errors).toEqual([]);
    expect(result.counts['16x9/1080']).toBeGreaterThan(1);
  });
  it('reports missing and orphan shots', () => {
    expect(validateManifest(manifest(), [{ id: 'II.1', shotIds: ['missing'] }]).errors.join(' ')).toMatch(/missing.*act-one|act-one.*missing/);
  });
  it('reports missing plates and layers with beat and aspect', () => {
    const m = manifest(); m.shots[0]!.plates['16x9'] = '';
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/I\.1.*16x9/);
  });
  it('reports a missing Lite layer with beat and aspect', () => {
    const m = completeManifest();
    m.shots[0]!.liteLayers['9x16'].pop();
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/I\.1.*9x16.*Lite/);
  });
  it('counts all fixed objects and deduplicates frame data for a shared act', () => {
    const m = completeManifest();
    const first = m.shots[0]!;
    m.shots.push({ ...structuredClone(first), id: 'second', plates: { '16x9': first.plates['16x9'].replace('/act-one/', '/second/'), '9x16': first.plates['9x16'].replace('/act-one/', '/second/') }, liteLayers: { '16x9': layers('16x9', 'second'), '9x16': layers('9x16', 'second') } });
    const result = validateManifest(m, [{ id: 'I.1', shotIds: ['act-one', 'second'] }]);
    expect(result.errors).toEqual([]);
    expect(result.counts['16x9/720']).toBe(16);
  });
  it('rejects flash markers outside the shot', () => {
    const m = manifest(); (m.shots[0]!.flashMarkers as number[]).push(24);
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/24.*0.*23/);
  });
  it('rejects mismatched frame counts and chunk totals', () => {
    const m = manifest(); m.shots[0]!.aspects[0]!.frameCount = 23;
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/frameCount/);
  });
  it('rejects request budgets over 150', () => {
    const m = manifest(); m.shots[0]!.frameCount = 72 * 151; m.shots[0]!.chunkCount = 151;
    for (const a of m.shots[0]!.aspects) { a.frameCount = 72 * 151; for (const t of a.tiers) { t.chunkBytes = Array(151).fill(10); t.totalBytes = 1510; } }
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/150/);
  });
  it('counts referenced bench and ambient chunks', () => {
    const m = { ...manifest(), bench: { url: 'test-2026-12-02/bench/16x9/720/chunk-0000.bin', totalBytes: 2, slices: [{ offset: 0, length: 2 }] }, ambientClips: [{ act: 'I', id: 'ambient-i', fps: 8, url: 'test-2026-12-02/ambient-i/16x9/540/chunk-0000.bin', totalBytes: 2, slices: [{ offset: 0, length: 2 }] }] };
    expect(validateManifest(m, beats).errors).toEqual([]);
    expect(validateManifest(m, beats).counts['16x9/720']).toBe(validateManifest(manifest(), beats).counts['16x9/720']! + 2);
  });
  it('counts versioned per-act frame data and deduplicates shared auxiliary objects', () => {
    const m = { ...manifest(), bench: { url: 'test-2026-12-02/frames/I.16x9.json', totalBytes: 2, slices: [{ offset: 0, length: 2 }] } };
    expect(validateManifest(m, beats).counts['16x9/720']).toBe(validateManifest(manifest(), beats).counts['16x9/720']);
  });
  it('rejects paths with query strings and duplicate Lite layers', () => {
    const m = manifest();
    m.shots[0]!.plates['16x9'] += '?other=1';
    m.shots[0]!.liteLayers['9x16'][1] = m.shots[0]!.liteLayers['9x16'][0]!;
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/plate/);
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/Lite/);
  });
  it('rejects plate and Lite paths outside the generated shot, aspect and file contracts', () => {
    for (const path of ['test-2026-12-02/other/16x9/plate.avif', 'test-2026-12-02/act-one/9x16/plate.avif', 'test-2026-12-02/act-one/16x9/plate.png']) {
      const m = completeManifest(); m.shots[0]!.plates['16x9'] = path;
      expect(validateManifest(m, beats).errors.join(' ')).toMatch(/I\.1.*16x9.*plate/);
    }
    for (const path of ['test-2026-12-02/other/9x16/lite-room.png', 'test-2026-12-02/act-one/16x9/lite-room.png', 'test-2026-12-02/act-one/9x16/lite-unknown.png']) {
      const m = completeManifest(); m.shots[0]!.liteLayers['9x16'][0]!.url = path;
      expect(validateManifest(m, beats).errors.join(' ')).toMatch(/I\.1.*9x16.*Lite/);
    }
  });
  it('rejects monitor paths the runtime guard will refuse', () => {
    for (const monitorFrames of ['', 'https://example.com/a.json', '/film-frames/../x.json']) {
      const m = completeManifest(); Object.assign(m.shots[0]!, { monitorFrames });
      expect(validateManifest(m, beats).errors.join(' ')).toMatch(/monitorFrames/);
    }
  });
  it('rejects a beacon stage over the ten-degree area limit', () => {
    const m: any = manifest();
    m.shots[0].beaconAnchors = { '16x9': [[[[0, 0], [1, 0], [1, 1], [0, 1]]]] };
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/beacon stage 0.*limit/);
  });
  it('requires beacon anchors in both aspects when a shot declares the beacons cue', () => {
    const m: any = manifest();
    m.shots[0].flashCues = ['beacons'];
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/beacons cue requires 16x9 beacon anchors/);
    m.shots[0].beaconAnchors = { '16x9': [[[[0.1, 0.1], [0.135, 0.1], [0.135, 0.135], [0.1, 0.135]]]] };
    expect(validateManifest(m, beats).errors.join(' ')).toMatch(/beacons cue requires 9x16 beacon anchors/);
  });
  it('rejects a self-intersecting flash quad that the runtime would refuse', () => {
    const m: any = structuredClone(committed);
    m.shots[0].effectMask['16x9'] = [[0.1, 0.1], [0.3, 0.3], [0.3, 0.1], [0.1, 0.3]];
    expect(validateManifest(m, m.shots.map((shot: any) => ({ id: shot.id, shotIds: [shot.id] }))).errors.join(' '))
      .toMatch(/effectMask.*convex/);
  });
  it('requires beat cueIds and shot flashCues to agree', () => {
    const m: any = manifest();
    m.shots[0].flashCues = ['lightning'];
    expect(validateManifest(m, [{ id: 'I.1', shotIds: ['act-one'], cueIds: ['alarm-pulse'] }]).errors.join(' ')).toMatch(/declared but not on any shot/);
    expect(validateManifest(m, [{ id: 'I.1', shotIds: ['act-one'], cueIds: [] }]).errors.join(' ')).toMatch(/not declared on beat/);
  });
});
