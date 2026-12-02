import { expect, it } from 'vitest';
import { assertFilmCopyParity, renderedFilmKeys } from '../../src/i18n/film-copy-parity.ts';

it('accepts exactly the rendered text and attribute keys', () => {
  expect(() => assertFilmCopyParity(['entry.title', 'form.placeholder'], { 'entry.title': 'Judul', 'form.placeholder': 'Pesan' })).not.toThrow();
});

it('extracts text and localized attribute keys from rendered markup', () => {
  const html = '<p data-i18n="entry.title">Hello</p><input data-i18n-attr="placeholder:form.placeholder;aria-label:form.label">';
  expect([...renderedFilmKeys(html)].sort()).toEqual(['entry.title', 'form.label', 'form.placeholder']);
});

it('rejects missing and extra keys with actionable names', () => {
  expect(() => assertFilmCopyParity(['entry.title', 'form.placeholder'], { 'entry.title': 'Title', extra: 'unexpected' })).toThrow(/form\.placeholder.*extra/);
});
