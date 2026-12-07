import { getCollection } from 'astro:content';
import { loadSiteConfig } from '../../config/load.ts';
import { loadFilmContent } from '../content/beat-map.ts';
import { loadFilmActs } from '../content/film-acts.ts';
import { loadHomeContent } from '../content/home.ts';
import { loadProfileContent } from '../content/profile.ts';
import type { Locale } from '../content/schemas.ts';
import { personJsonLd, serializeJsonLd } from '../seo/person.ts';
import { formatDate } from './dates.ts';
import { canonical, localePath } from './routes.ts';

/** Copy used by the film page, including copy used by its live form. */
export async function filmResources(lang: Locale): Promise<Record<string, string>> {
  const [entries, film, acts, home, profile] = await Promise.all([
    getCollection('film-copy'), loadFilmContent(), loadFilmActs(), loadHomeContent(), loadProfileContent(),
  ]);
  const site = loadSiteConfig();
  const keys = [
    'entry.eyebrow', 'entry.title', 'entry.instruction', 'entry.enter', 'entry.skip', 'entry.tier', 'entry.tier-lite-help',
    'entry.sound', 'entry.sound-default', 'entry.sound-off', 'entry.sound-pending', 'entry.sound-on', 'entry.sound-unavailable',
    'chrome.credit', 'chrome.skip-to-content', 'chrome.projects', 'chrome.skip-story',
    'chrome.awards', 'chrome.footer-label', 'chrome.privacy', 'chrome.lang-switch-label',
    'film.chapter-start', 'film.chapter-alone', 'film.chapter-tense', 'film.chapter-success',
    'film.chapter-ending', 'film.chapters', 'film.controls', 'film.hold-close', 'film.menu',
    'film.mute', 'film.cc', 'film.fullscreen', 'film.motion', 'film.motion-reduced', 'film.tier', 'film.language',
    'page.home.title', 'page.home.intro', 'page.home.description',
    'page.home.projects-heading', 'page.home.awards-heading',
  ];
  if (home.awards.length) keys.push('page.home.verify', 'page.home.verify-new-tab');
  if (site.features.contact) keys.push(
    'entry.contact', 'chrome.contact', 'offer.eyebrow', 'offer.headline', 'offer.headline-accent',
    'offer.lead', 'offer.form-heading', 'offer.whatsapp', 'offer.email-label',
    'form.label-name', 'form.label-contact', 'form.label-company', 'form.label-message',
    'form.message-placeholder', 'form.consent', 'form.privacy-link', 'form.submit',
    'form.error.required-name', 'form.error.name-too-long', 'form.error.required-contact',
    'form.error.contact-format', 'form.error.required-message', 'form.error.required-consent',
    'form.sending', 'form.sent', 'form.error.network', 'form.error.provider', 'form.error.captcha', 'form.retry',
  );
  const result: Record<string, string> = {};
  for (const key of keys) {
    const entry = entries.find(item => item.id === key);
    if (!entry) throw new Error(`Missing film copy ${key}`);
    result[key] = entry.data.text[lang];
  }
  for (const cue of film.cues) result[cue.key] = cue.kind === 'scene' || cue.kind === 'sfx' ? `[${cue.text[lang]}]` : cue.text[lang];
  for (const act of acts) result[`act.${act.id}`] = act.heading[lang];
  for (const { data } of home.projects) {
    result[`project.${data.slug}.name`] = data.name[lang];
    result[`project.${data.slug}.outcome`] = data.oneLineOutcome[lang];
    result[`project.${data.slug}.href`] = localePath(lang, `proyek/${data.slug}/`);
  }
  for (const { id, data } of home.awards) {
    result[`award.${id}.title`] = data.title[lang];
    result[`award.${id}.date`] = formatDate(data.date, lang);
  }
  for (let index = 0; index < 5; index++) {
    const key = ['film.chapter-start', 'film.chapter-alone', 'film.chapter-tense', 'film.chapter-success', 'film.chapter-ending'][index]!;
    result[`chapter.${index + 1}.label`] = lang === 'id' ? `Babak ${index + 1} dari 5: ${result[key]}` : `Act ${index + 1} of 5: ${result[key]}`;
  }
  result['route.home'] = localePath(lang, '');
  result['route.privacy'] = localePath(lang, 'privasi/');
  result['route.projects'] = `${result['route.home']}#proyek`;
  if (site.features.hubLinks) {
    result['route.hub'] = `${result['route.home']}#hub`;
    result['route.awards'] = `${result['route.home']}#penghargaan`;
  }
  if (site.features.contact) result['route.contact'] = `${result['route.home']}#hubungi`;
  result['seo.canonical'] = canonical(site.productionOrigin, lang, '');
  result['seo.jsonld'] = serializeJsonLd(personJsonLd(profile.data, lang, site.productionOrigin));
  result['seo.image'] = `${site.productionOrigin}/og/site-${lang}.png`;
  result['seo.locale'] = lang === 'id' ? 'id_ID' : 'en_US';
  result['seo.locale-alternate'] = lang === 'id' ? 'en_US' : 'id_ID';
  return result;
}
