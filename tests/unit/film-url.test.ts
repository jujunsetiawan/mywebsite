import { expect, it } from 'vitest';
import { replaceFilmLanguage } from '../../src/film/adapters/url.ts';

it('replaces the language while preserving query, hash, and history state', () => {
  let replacement = '';
  const state = { retained: true };
  const view = {
    location: { href: 'https://preview.example/id/?utm_source=x#hubungi' },
    history: { state, replaceState: (value: unknown, _unused: string, url: string | URL | null | undefined) => {
      expect(value).toBe(state);
      replacement = String(url);
    } },
  };
  replaceFilmLanguage(view, 'en');
  expect(replacement).toBe('/en/?utm_source=x#hubungi');
});
