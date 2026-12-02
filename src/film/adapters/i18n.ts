import { translateCaption } from './captions.ts';
import { createLanguageSwitch, type FilmCopy } from './language-switch.ts';
import { replaceFilmLanguage } from './url.ts';

type Language = 'id' | 'en';

export function mountFilmLanguage(root: Document, onCopy: (copy: FilmCopy) => void, refreshCaptions: () => void): void {
  const view = root.defaultView;
  const initial = root.querySelector('#film-copy')?.textContent;
  const language = root.documentElement.lang;
  if (!view || !initial || (language !== 'id' && language !== 'en')) return;
  let copy: FilmCopy;
  try { copy = JSON.parse(initial) as FilmCopy; } catch { return; }
  const change = createLanguageSwitch(language, copy, async target => {
    const response = await view.fetch(`/film-copy/${target}.json`);
    if (!response.ok) throw new Error('Film translation unavailable');
    const candidate: unknown = await response.json();
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('Invalid film translation');
    const values = candidate as Record<string, unknown>;
    const canonical = new URL(copy['seo.canonical']!);
    if (values['seo.canonical'] !== `${canonical.origin}/${target}/` ||
        values['route.home'] !== `/${target}/` || values['route.privacy'] !== `/${target}/privasi/` ||
        values['seo.image'] !== `${canonical.origin}/og/site-${target}.png`) throw new Error('Invalid localized routes');
    for (const [key, hash] of [['route.projects', 'proyek'], ['route.hub', 'hub'], ['route.awards', 'penghargaan'], ['route.contact', 'hubungi']]) {
      if (key! in values && values[key!] !== `/${target}/#${hash}`) throw new Error('Invalid localized anchor');
    }
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith('project.') && key.endsWith('.href') &&
          (typeof value !== 'string' || !value.startsWith(`/${target}/proyek/`) || !/^\/[a-z0-9/-]+\/$/.test(value))) throw new Error('Invalid project route');
    }
    try { JSON.parse(String(values['seo.jsonld'])); } catch { throw new Error('Invalid localized metadata'); }
    return candidate;
  }, (next, target) => {
    for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
      const key = element.dataset.i18n!;
      if (!(key in next)) continue;
      if (element.classList.contains('film-text')) translateCaption(element, next[key]!);
      else element.textContent = next[key]!;
    }
    for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-attr]')) {
      for (const binding of element.dataset.i18nAttr!.split(';')) {
        const separator = binding.indexOf(':');
        const attr = binding.slice(0, separator);
        const key = binding.slice(separator + 1);
        if (separator > 0 && key in next) element.setAttribute(attr, next[key]!);
      }
    }
    const monitor = root.querySelector<HTMLElement>('.terminal-screen');
    if (monitor) monitor.textContent = next['film.mirror.three'] ?? '';
    root.documentElement.lang = target;
    root.querySelectorAll<HTMLButtonElement>('[data-film-language]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filmLanguage === target)));
    root.querySelectorAll<HTMLAnchorElement>('[data-chrome="lang-id"], [data-chrome="lang-en"]').forEach(link => {
      if (link.dataset.chrome === `lang-${target}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
    copy = next;
    onCopy(copy);
    root.dispatchEvent(new view.Event('film-language-change'));
    refreshCaptions();
    replaceFilmLanguage(view, target);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-film-language]').forEach(button => {
    button.addEventListener('click', () => { void change(button.dataset.filmLanguage as Language); });
  });
  root.querySelectorAll<HTMLAnchorElement>('[data-chrome="lang-id"], [data-chrome="lang-en"]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void change(link.dataset.chrome === 'lang-id' ? 'id' : 'en');
    });
  });
}
