import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { astroBuild, repoRoot } from './helpers/astro-build.ts';

const temp = mkdtempSync(path.join(os.tmpdir(), 'film-parity-build-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

describe('film translation parity in real Astro builds', () => {
  it.each(['resource-missing', 'resource-extra', 'dom-missing', 'dom-extra'] as const)('fails the build for %s', scenario => {
    const configPath = path.join(temp, `${scenario}.mjs`);
    const configUrl = pathToFileURL(path.join(repoRoot, 'astro.config.mjs')).href;
    const mutation = {
      'resource-missing': "const file = new URL('film-copy/en.json', dir); const copy = JSON.parse(await readFile(file, 'utf8')); delete copy['entry.title']; await writeFile(file, JSON.stringify(copy));",
      'resource-extra': "const file = new URL('film-copy/en.json', dir); const copy = JSON.parse(await readFile(file, 'utf8')); copy['fixture.extra'] = 'extra'; await writeFile(file, JSON.stringify(copy));",
      'dom-missing': "const file = new URL('id/index.html', dir); const html = await readFile(file, 'utf8'); if (!html.includes(' data-i18n=\"entry.title\"')) throw new Error('fixture marker missing'); await writeFile(file, html.replace(' data-i18n=\"entry.title\"', ''));",
      'dom-extra': "const file = new URL('id/index.html', dir); const html = await readFile(file, 'utf8'); if (!html.includes('<body>')) throw new Error('fixture body missing'); await writeFile(file, html.replace('<body>', '<body><span data-i18n=\"fixture.extra\">fixture</span>'));",
    }[scenario];
    // Run an ordinary Astro build with a test-only integration immediately before
    // the real parity hook; the emitted resource is corrupted as it reaches CI.
    writeFileSync(configPath, `
      import base from ${JSON.stringify(configUrl)};
      import { readFile, writeFile } from 'node:fs/promises';
      const corrupt = { name: 'parity-fixture', hooks: { 'astro:build:done': async ({ dir }) => {
        ${mutation}
      } } };
      export default { ...base, integrations: [...base.integrations.slice(0, -1), corrupt, base.integrations.at(-1)] };
    `);
    const { run, output } = astroBuild(path.join(temp, `dist-${scenario}`), { SITE_ENV: 'development' }, { configPath });
    expect(run.error, output).toBeUndefined();
    expect(run.status, output).not.toBe(0);
    expect(output).toContain('film-copy-parity');
    const expected = {
      'resource-missing': 'missing [entry.title]',
      'resource-extra': 'extra [fixture.extra]',
      'dom-missing': 'extra [entry.title]',
      'dom-extra': 'missing [fixture.extra]',
    }[scenario];
    expect(output).toContain(expected);
  }, 120_000);
});
