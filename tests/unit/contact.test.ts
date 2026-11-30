// Story 2.1: site-config contact block, contact content, link derivation, the
// CSP form-action origin, and real `astro build`s selecting each env's key.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { loadSiteConfig, SiteConfigError } from '../../config/load.ts';
import { SITE_ENVS } from '../../config/site.schema.ts';
import { mailtoUrl, whatsappUrl } from '../../src/content/contact-links.ts';
import { ContentIntegrityError, singleContactEntry } from '../../src/content/integrity.ts';
import { contactSchema, formatIssues } from '../../src/content/schemas.ts';
import { astroBuild, repoRoot } from './helpers/astro-build.ts';

const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'contact-'));

// Copies of the committed env files only (a developer's site.local.json must not leak in).
const committedDir = path.join(tmpRoot, 'committed');
mkdirSync(committedDir);
for (const env of SITE_ENVS) {
  copyFileSync(path.join(repoRoot, `config/site.${env}.json`), path.join(committedDir, `site.${env}.json`));
}

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

function loadError(env: Record<string, unknown>): Error {
  const dir = path.join(tmpRoot, `bad-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'site.preview.json'), JSON.stringify(env));
  try {
    loadSiteConfig({ siteEnv: 'preview', configDir: dir });
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected loadSiteConfig to throw');
}

const base = () => JSON.parse(readFileSync(path.join(committedDir, 'site.preview.json'), 'utf8'));

describe('site config contact block', () => {
  it('is valid in every committed env file', () => {
    for (const env of SITE_ENVS) {
      const config = loadSiteConfig({ siteEnv: env, configDir: committedDir });
      expect(config.contact.endpoint).toBe('https://api.web3forms.com/submit');
      expect(config.contact.accessKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    }
  });

  it('fails naming contact.accessKey when it is missing', () => {
    const data = base();
    delete data.contact.accessKey;
    const error = loadError(data);
    expect(error).toBeInstanceOf(SiteConfigError);
    expect(error.message).toMatch(/^\s+contact\.accessKey: /m);
  });

  it('fails naming contact.endpoint for a non-https endpoint', () => {
    const data = base();
    data.contact.endpoint = 'http://api.web3forms.com/submit';
    expect(loadError(data).message).toMatch(/^\s+contact\.endpoint: /m);
  });

  it('fails naming contact.accessKey for a value that is not a UUID', () => {
    const data = base();
    data.contact.accessKey = 'not-a-key';
    expect(loadError(data).message).toMatch(/^\s+contact\.accessKey: /m);
  });

  it('production and preview keys differ, while development uses the preview test key', () => {
    const key = (env: (typeof SITE_ENVS)[number]) =>
      loadSiteConfig({ siteEnv: env, configDir: committedDir }).contact.accessKey;
    expect(key('production')).not.toBe(key('preview'));
    expect(key('development')).toBe(key('preview'));
  });

  it('_headers form-action origin equals every env endpoint origin', () => {
    const formAction = /form-action 'self' (https:\/\/[^\s;]+)/.exec(
      readFileSync(path.join(repoRoot, 'public/_headers'), 'utf8'),
    )?.[1];
    expect(formAction).toBe('https://api.web3forms.com');
    for (const env of SITE_ENVS) {
      const endpoint = loadSiteConfig({ siteEnv: env, configDir: committedDir }).contact.endpoint;
      expect(formAction).toBe(new URL(endpoint).origin);
    }
  });
});

describe('contact content', () => {
  const source = readFileSync(path.join(repoRoot, 'content/contact/contact.yaml'), 'utf8');
  const raw = parseYaml(source);

  it('the committed entry parses with the approved facts', () => {
    const result = contactSchema.safeParse(raw);
    expect(result.success ? [] : formatIssues('contact', result.error), 'contact').toEqual([]);
    expect(contactSchema.parse(raw)).toEqual({ whatsapp: '+62 856-9507-8232', email: 'jujunsetiawan10@gmail.com' });
  });

  it('derives the wa.me URL from the display phone digits', () => {
    expect(whatsappUrl('+62 856-9507-8232')).toBe('https://wa.me/6285695078232');
    expect(mailtoUrl('jujunsetiawan10@gmail.com')).toBe('mailto:jujunsetiawan10@gmail.com');
  });

  it('rejects a non-phone whatsapp value naming the field', () => {
    const result = contactSchema.safeParse({ ...raw, whatsapp: '0812 3456 7890' });
    expect(result.success).toBe(false);
    expect(formatIssues('contact', result.error!)).toEqual([
      'contact: whatsapp — must be a display phone number, e.g. "+62 856-9507-8232"',
    ]);
  });

  it('rejects a bad email and unknown keys', () => {
    const badEmail = contactSchema.safeParse({ ...raw, email: 'jun' });
    expect(badEmail.success).toBe(false);
    expect(formatIssues('contact', badEmail.error!)[0]).toMatch(/^contact: email — must be an email address/);
    expect(contactSchema.safeParse({ ...raw, extra: 1 }).success).toBe(false);
  });

  it('requires exactly one entry', () => {
    expect(singleContactEntry([{ id: 'contact' }])).toEqual({ id: 'contact' });
    expect(() => singleContactEntry([])).toThrow(ContentIntegrityError);
    expect(() => singleContactEntry([])).toThrow(
      'contact: (collection) — missing entry (expected content/contact/contact.yaml)',
    );
    expect(() => singleContactEntry([{ id: 'contact' }, { id: 'extra' }])).toThrow(
      'contact → contact, extra: (collection) — expected exactly 1 entry, found 2',
    );
  });
});

describe('astro build selects the env key', () => {
  for (const env of ['production', 'preview'] as const) {
    it(`${env}: form action and access_key come from its config`, () => {
      const outDir = path.join(tmpRoot, `dist-${env}`);
      const { run, output } = astroBuild(outDir, { SITE_ENV: env, SITE_CONFIG_DIR: committedDir });
      expect(run.error, output).toBeUndefined();
      expect(run.status, output).toBe(0);
      const html = readFileSync(path.join(outDir, 'id/index.html'), 'utf8');
      const config = loadSiteConfig({ siteEnv: env, configDir: committedDir });
      expect(html).toContain(`action="${config.contact.endpoint}"`);
      expect(html).toContain(`name="access_key" value="${config.contact.accessKey}"`);
    }, 180_000);
  }
});
