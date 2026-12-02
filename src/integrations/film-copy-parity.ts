import type { AstroIntegration } from 'astro';
import { readFile } from 'node:fs/promises';
import { assertFilmCopyParity, renderedFilmKeys } from '../i18n/film-copy-parity.ts';

export default function filmCopyParity(): AstroIntegration {
  return {
    name: 'film-copy-parity',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        for (const lang of ['id', 'en']) {
          const html = await readFile(new URL(`${lang}/index.html`, dir), 'utf8');
          const keys = renderedFilmKeys(html);
          for (const resourceLang of ['id', 'en']) {
            const copy = JSON.parse(await readFile(new URL(`film-copy/${resourceLang}.json`, dir), 'utf8')) as Record<string, unknown>;
            try { assertFilmCopyParity(keys, copy); }
            catch (error) { throw new Error(`${lang} film page / ${resourceLang} resource: ${String(error)}`); }
          }
        }
      },
    },
  };
}
