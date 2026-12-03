import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import committed from '../../content/asset-manifest.json';

const cli = path.resolve('scripts/manifest/check.ts');
const beats = committed.shots.map((shot, i) => ({ id: `beat-${i}`, shotIds: [shot.id] }));

function check(manifest: unknown, map = beats) {
  const root = mkdtempSync(path.join(tmpdir(), 'manifest-cli-'));
  try {
    mkdirSync(path.join(root, 'content/beat-map'), { recursive: true });
    writeFileSync(path.join(root, 'content/asset-manifest.json'), JSON.stringify(manifest));
    writeFileSync(path.join(root, 'content/beat-map/film.yaml'), stringify({ beats: map }));
    const result = spawnSync(process.execPath, [cli], { cwd: root, encoding: 'utf8' });
    return { status: result.status, output: result.stdout + result.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('manifest CLI matrix', () => {
  it('accepts the real manifest and prints every aspect and tier', () => {
    const result = check(committed);
    expect(result.status).toBe(0);
    expect(result.output).toMatch(/estimate.*each.*once/i);
    expect(result.output).toMatch(/re-fetch|refetch/i);
    for (const variant of ['16x9/1080', '16x9/720', '16x9/540', '9x16/720', '9x16/540']) {
      expect(result.output).toContain(`${variant}: 49 requests`);
    }
  });
  it('exits 1 and names missing and orphan shots', () => {
    const result = check(committed, [{ id: 'missing-beat', shotIds: ['missing-shot'] }]);
    expect(result.status).toBe(1);
    expect(result.output).toContain('missing shot missing-shot');
    expect(result.output).toContain('orphan shot act-one');
  });
  it.each(['plate', 'Lite'] as const)('exits 1 naming the beat and aspect for missing %s', kind => {
    const manifest = structuredClone(committed);
    if (kind === 'plate') manifest.shots[0]!.plates['16x9'] = '';
    else manifest.shots[0]!.liteLayers['16x9'].pop();
    const result = check(manifest);
    expect(result.status).toBe(1);
    expect(result.output).toMatch(new RegExp(`beat-0.*16x9.*${kind}`, 'i'));
  });
  it('names the beat and aspect when a plate field is absent', () => {
    const manifest = structuredClone(committed);
    delete (manifest.shots[0]!.plates as Partial<typeof manifest.shots[0]['plates']>)['16x9'];
    const result = check(manifest);
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/beat-0.*16x9.*plate/i);
  });
  it('names the beat and aspect when a Lite field is absent', () => {
    const manifest = structuredClone(committed);
    delete (manifest.shots[0]!.liteLayers as Partial<typeof manifest.shots[0]['liteLayers']>)['9x16'];
    const result = check(manifest);
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/beat-0.*9x16.*Lite/i);
  });
  it('exits 1 naming the out-of-range marker and valid range', () => {
    const manifest = structuredClone(committed);
    (manifest.shots[0]!.flashMarkers as number[]).push(24);
    const result = check(manifest);
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/act-one.*24.*0\.\.23/);
  });
  it('exits 1 and prints variant counts when over budget', () => {
    const manifest = structuredClone(committed);
    const shot = manifest.shots[0]!;
    shot.frameCount = 72 * 151;
    shot.chunkCount = 151;
    for (const variant of shot.aspects) {
      variant.frameCount = shot.frameCount;
      for (const tier of variant.tiers) { tier.chunkBytes = Array(151).fill(10); tier.totalBytes = 1510; }
    }
    const result = check(manifest);
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/16x9\/1080: 199 requests/);
    expect(result.output).toMatch(/199 requests exceeds 150/);
  });
});
