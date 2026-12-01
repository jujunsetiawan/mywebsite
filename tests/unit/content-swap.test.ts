// Story 1.5: swapping dummy for real content is a `content/` edit only. Real
// `astro build`s of the site from a temp copy of `content/` (via the
// `CONTENT_DIR` test seam), serialised through the shared build helper.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { astroBuild, repoRoot } from './helpers/astro-build.ts';
import { stringify } from 'yaml';

function filmFixture(root: string) {
  const beats = ['I.1', 'II.1', 'III.1', 'IV.1', 'V.1', 'offer'].map((id, i) => ({
    id, scrollWeight: i + 1, shotIds: [`fixture-${i}`], holdReason: 'none', hubLighting: 'morning', cueIds: [],
  }));
  const manifest = { schemaVersion: 1, mediaVersion: 'fixture-v1', assetTier: 'placeholder', shots: beats.map(b => ({ id: b.shotIds[0], frameCount: 2, authoringFps: 24 })) };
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
  it('a weight edit changes the emitted pacing on both localized homes', () => {
    const dir = contentCopy('pacing', root => {
      const { beats } = filmFixture(root);
      beats[0]!.scrollWeight = 10;
      writeFileSync(path.join(root, 'beat-map/film.yaml'), stringify({ beats }));
    });
    const { run, output, read } = build('pacing', dir);
    expect(run.status, output).toBe(0);
    const map = JSON.parse(read('beat-map.json'));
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
    expect(id).toMatch(/href="\/id\/proyek\/dashboard-operasional\/"><span[^>]*>Pusat Kendali Gudang<\/span>/);
    expect(en).toMatch(/href="\/en\/proyek\/dashboard-operasional\/"><span[^>]*>Warehouse Control Room<\/span>/);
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
