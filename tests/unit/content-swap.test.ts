// Story 1.5: swapping dummy for real content is a `content/` edit only. Real
// `astro build`s of the site from a temp copy of `content/` (via the
// `CONTENT_DIR` test seam), serialised through the shared build helper.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { astroBuild, repoRoot } from './helpers/astro-build.ts';
import { parse, stringify } from 'yaml';
import type { MediaShot } from '../../src/film/core/manifest-types.ts';

function filmFixture(root: string) {
  const beats = ['I.1', 'II.1', 'III.1', 'IV.1', 'V.1', 'offer'].map((id, i) => ({
    id, scrollWeight: i + 1, shotIds: [`fixture-${i}`], holdReason: 'none', hubLighting: 'morning', cueIds: [],
  }));
  const manifest = JSON.parse(readFileSync(path.join(root, 'asset-manifest.json'), 'utf8'));
  manifest.shots.forEach((shot: MediaShot, i: number) => {
    const id = beats[i]!.shotIds[0]!;
    for (const aspect of ['16x9', '9x16'] as const) {
      shot.plates[aspect] = shot.plates[aspect].replace(`/${shot.id}/`, `/${id}/`);
      for (const layer of shot.liteLayers[aspect]) layer.url = layer.url.replace(`/${shot.id}/`, `/${id}/`);
    }
    shot.id = id;
  });
  writeFileSync(path.join(root, 'beat-map/film.yaml'), stringify({ beats }));
  writeFileSync(path.join(root, 'asset-manifest.json'), JSON.stringify(manifest));
  return { beats, manifest };
}

function embedded(html: string, attribute: string) {
  const value = new RegExp(`${attribute}="([^"]*)"`).exec(html)?.[1];
  expect(value).toBeDefined();
  return JSON.parse(value!.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
}

const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'content-swap-'));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

/** Copies the committed `content/` to a temp dir and applies `edit` to it. */
function contentCopy(name: string, edit: (dir: string) => void): string {
  const dir = path.join(tmpRoot, `content-${name}`);
  cpSync(path.join(repoRoot, 'content'), dir, { recursive: true });
  edit(dir);
  return dir;
}

function replaceIn(file: string, from: string, to: string): void {
  const text = readFileSync(file, 'utf8');
  expect(text, `${file} contains ${from}`).toContain(from);
  writeFileSync(file, text.replace(from, to));
}

function build(name: string, contentDir: string) {
  const outDir = path.join(tmpRoot, `dist-${name}`);
  const result = astroBuild(outDir, { SITE_ENV: 'development', CONTENT_DIR: contentDir }, { freshContentStore: true });
  return { ...result, read: (file: string) => readFileSync(path.join(outDir, file), 'utf8') };
}

describe('content swap', () => {
  it('rejects invalid authored monitor frame data during a real build', () => {
    const name = `invalid-monitor-${process.pid}-${Date.now()}`;
    const frameFile = path.join(repoRoot, 'public/film-frames', `${name}.json`);
    const dir = contentCopy(name, root => {
      const file = path.join(root, 'asset-manifest.json');
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      manifest.shots.find((shot: { id: string }) => shot.id === 'act-three').monitorFrames = `/film-frames/${name}.json`;
      writeFileSync(file, JSON.stringify(manifest));
    });
    writeFileSync(frameFile, JSON.stringify({ frames: Array.from({ length: 3 }, () => [[0, 0], [0, 0], [0, 0], [0, 0]]) }), { flag: 'wx' });
    try {
      const { run, output } = build(name, dir);
      expect(run.status, output).not.toBe(0);
      expect(output).toContain('Invalid monitor frames for act-three');
    } finally {
      rmSync(frameFile, { force: true });
    }
  }, 180_000);
  it.each(['missing-id', 'blank-en', 'duplicate-key', 'invalid-beat', 'scene-prefix'])('rejects invalid film text at build: %s', (scenario) => {
    const dir = contentCopy(`film-${scenario}`, root => {
      const file = path.join(root, 'film-text/cues.yaml');
      const data = parse(readFileSync(file, 'utf8'));
      if (scenario === 'missing-id') delete data.cues[0].text.id;
      if (scenario === 'blank-en') data.cues[0].text.en = '  ';
      if (scenario === 'duplicate-key') data.cues[1].key = data.cues[0].key;
      if (scenario === 'invalid-beat') data.cues[0].beat = 'I.99';
      if (scenario === 'scene-prefix') data.cues[0].text.en = 'Rain outside';
      writeFileSync(file, stringify(data));
    });
    const { run, output } = build(`film-${scenario}`, dir);
    expect(run.status, output).not.toBe(0);
    const expected = { 'missing-id': 'id', 'blank-en': 'en', 'duplicate-key': 'Duplicate film text key', 'invalid-beat': 'I.99', 'scene-prefix': 'Invalid scene prefix' };
    expect(output).toContain(expected[scenario as keyof typeof expected]);
  }, 180_000);

  it('builds long localized text and preserves mixed whitespace in its single accessible cue', () => {
    const dir = contentCopy('film-whitespace', root => {
      const file = path.join(root, 'film-text/cues.yaml');
      const data = parse(readFileSync(file, 'utf8'));
      data.cues[2].text.id = `Satu\tdua\ntiga ${'W'.repeat(100)}`;
      data.cues[2].text.en = `One\ttwo\nthree ${'W'.repeat(100)}`;
      writeFileSync(file, stringify(data));
    });
    const { run, output, read } = build('film-whitespace', dir);
    expect(run.status, output).toBe(0);
    for (const [lang, expected] of [['id', 'Satu\tdua\ntiga'], ['en', 'One\ttwo\nthree']]) {
      const html = read(`${lang}/index.html`);
      const cue = html.match(/<p[^>]*data-i18n="film\.narration\.one"[^>]*>([\s\S]*?)<\/p>/)?.[1];
      expect(cue).toBeDefined();
      expect(cue!.replace(/<[^>]+>/g, '')).toBe(`${expected} ${'W'.repeat(100)}`);
      expect((cue!.match(/data-caption-page(?:\s|>)/g) ?? []).length).toBeGreaterThan(2);
    }
  }, 180_000);
  it.each(['scene', 'mirror', 'narration'])('fails the build when a beat is missing its %s cue', (kind) => {
    const dir = contentCopy(`missing-${kind}`, root => {
      const file = path.join(root, 'film-text/cues.yaml');
      const data = parse(readFileSync(file, 'utf8'));
      data.cues = data.cues.filter((cue: { beat: string; kind: string }) => cue.beat !== 'I.1' || cue.kind !== kind);
      writeFileSync(file, stringify(data));
    });
    const { run, output } = build(`missing-${kind}`, dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain(`I.1`);
    expect(output).toContain(kind);
  }, 180_000);

  it('fails the build when narration precedes a mirror', () => {
    const dir = contentCopy('wrong-cue-order', root => {
      const file = path.join(root, 'film-text/cues.yaml');
      const data = parse(readFileSync(file, 'utf8'));
      const mirror = data.cues.findIndex((cue: { key: string }) => cue.key === 'film.mirror.two');
      const narration = data.cues.findIndex((cue: { key: string }) => cue.key === 'film.narration.two');
      const entries = [data.cues[mirror], data.cues[narration]];
      data.cues[Math.min(mirror, narration)] = entries[1];
      data.cues[Math.max(mirror, narration)] = entries[0];
      writeFileSync(file, stringify(data));
    });
    const { run, output } = build('wrong-cue-order', dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('II.1');
    expect(output).toContain('order');
  }, 180_000);

  it('fails the build when a mirror precedes its scene', () => {
    const dir = contentCopy('mirror-before-scene', root => {
      const file = path.join(root, 'film-text/cues.yaml');
      const data = parse(readFileSync(file, 'utf8'));
      [data.cues[0], data.cues[1]] = [data.cues[1], data.cues[0]];
      writeFileSync(file, stringify(data));
    });
    const { run, output } = build('mirror-before-scene', dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('I.1');
    expect(output).toContain('order');
  }, 180_000);

  it('fails the build when a new non-offer beat has no text', () => {
    const dir = contentCopy('missing-beat-text', root => {
      const file = path.join(root, 'beat-map/film.yaml');
      const data = parse(readFileSync(file, 'utf8'));
      data.beats.splice(1, 0, { ...data.beats[0], id: 'I.2' });
      writeFileSync(file, stringify(data));
    });
    const { run, output } = build('missing-beat-text', dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('I.2');
  }, 180_000);
  it('authored weights and crossfade width reach JSON and both localized homes', () => {
    const dir = contentCopy('pacing', root => {
      const { beats } = filmFixture(root);
      beats[0]!.scrollWeight = 10;
      writeFileSync(path.join(root, 'beat-map/film.yaml'), stringify({ beats, defaults: { stillCrossfade: 0.08 } }));
    });
    const { run, output, read } = build('pacing', dir);
    expect(run.status, output).toBe(0);
    const map = JSON.parse(read('beat-map.json'));
    expect(map.defaults.stillCrossfade).toBe(0.08);
    expect(map.beats.map((b: { end: number }) => b.end)).toEqual([10, 12, 15, 19, 24, 30].map(n => n / 30));
    for (const locale of ['id', 'en']) {
      const html = read(`${locale}/index.html`);
      expect(embedded(html, 'data-beat-map')).toEqual(map);
      expect(embedded(html, 'data-manifest')).toEqual(JSON.parse(readFileSync(path.join(dir, 'asset-manifest.json'), 'utf8')));
    }
  }, 180_000);

  it('rejects a missing shot even when another reference resolves', () => {
    const dir = contentCopy('missing-shot', root => {
      const { beats } = filmFixture(root);
      beats[0]!.shotIds.push('missing-shot');
      writeFileSync(path.join(root, 'beat-map/film.yaml'), stringify({ beats }));
    });
    const { run, output } = build('missing-shot', dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('missing-shot');
  }, 180_000);

  it('rejects multiple beat-map documents', () => {
    const dir = contentCopy('duplicate-map', root => {
      filmFixture(root);
      cpSync(path.join(root, 'beat-map/film.yaml'), path.join(root, 'beat-map/duplicate.yaml'));
    });
    const { run, output } = build('duplicate-map', dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('Expected exactly one beat-map document');
  }, 180_000);

  it('preserves an unsupported manifest for runtime refusal', () => {
    const dir = contentCopy('unknown-version', root => {
      const { manifest } = filmFixture(root);
      manifest.schemaVersion = 99;
      writeFileSync(path.join(root, 'asset-manifest.json'), JSON.stringify(manifest));
    });
    const { run, output, read } = build('unknown-version', dir);
    expect(run.status, output).toBe(0);
    for (const locale of ['id', 'en']) expect(embedded(read(`${locale}/index.html`), 'data-manifest').schemaVersion).toBe(99);
  }, 180_000);

  it('a malformed beat fails the build', () => {
    const dir = contentCopy('bad-beat', root => {
      const { beats } = filmFixture(root);
      beats[0]!.scrollWeight = 0;
      writeFileSync(path.join(root, 'beat-map/film.yaml'), stringify({ beats }));
    });
    const { run, output } = build('bad-beat', dir);
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('scrollWeight');
  }, 180_000);
  it('a project name edited in content only shows on /id/ and /en/ after rebuild', () => {
    const dir = contentCopy('renamed', (root) => {
      const file = path.join(root, 'projects/dashboard-operasional.yaml');
      replaceIn(file, 'id: Dashboard Operasional', 'id: Pusat Kendali Gudang');
      replaceIn(file, 'en: Operations Dashboard', 'en: Warehouse Control Room');
    });
    const { run, output, read } = build('renamed', dir);
    expect(run.error, output).toBeUndefined();
    expect(run.status, output).toBe(0);

    const id = read('id/index.html');
    const en = read('en/index.html');
    expect(id).toMatch(/href="\/id\/proyek\/dashboard-operasional\/"[^>]*><span[^>]*>Pusat Kendali Gudang<\/span>/);
    expect(en).toMatch(/href="\/en\/proyek\/dashboard-operasional\/"[^>]*><span[^>]*>Warehouse Control Room<\/span>/);
    for (const html of [id, en]) expect(html).not.toMatch(/Dashboard Operasional|Operations Dashboard/);
    // The untouched entries still render.
    expect(id).toContain('Sistem Order Distribusi');
    expect(en).toContain('Payment Integration');
  }, 180_000);

  it('cross-entry problems fail astro build naming entry and field', () => {
    const dir = contentCopy('broken', (root) => {
      replaceIn(path.join(root, 'testimonials/maya-kusumadewi.yaml'), 'company:', 'project: nope\ncompany:');
      replaceIn(
        path.join(root, 'projects/integrasi-pembayaran.yaml'),
        'slug: integrasi-pembayaran',
        'slug: integrasi-bayar',
      );
    });
    const { run, output } = build('broken', dir);
    expect(run.error, output).toBeUndefined();
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('testimonials → maya-kusumadewi: project — no project with slug "nope"');
    expect(output).toContain(
      'projects → integrasi-pembayaran: slug — must equal the file name "integrasi-pembayaran" (content/projects/integrasi-pembayaran.yaml), got "integrasi-bayar"',
    );
  }, 180_000);
});
