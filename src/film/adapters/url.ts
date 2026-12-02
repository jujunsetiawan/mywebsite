import type { Locale } from '../../content/schemas.ts';

/** Replace only the language segment; retain the visitor's query, hash and history state. */
export function replaceFilmLanguage(view: { location: Pick<Location, 'href'>; history: Pick<History, 'state' | 'replaceState'> }, language: Locale): void {
  const url = new URL(view.location.href);
  url.pathname = `/${language}/`;
  view.history.replaceState(view.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
