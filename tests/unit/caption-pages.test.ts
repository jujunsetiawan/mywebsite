import { expect, it } from 'vitest';
import { captionPages } from '../../src/content/caption-pages.ts';

it('preserves tabs, newlines and long unbroken text while distributing it over bounded pages', () => {
  const text = 'Satu\tdua\ntiga ' + 'W'.repeat(60) + ' selesai';
  const pages = captionPages(text);
  expect(pages.length).toBeGreaterThan(2);
  expect(pages.flat().map(token => token.text).join('')).toBe(text);
  expect(pages.every(page => Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(page.map(token => token.text).join(''))).length <= 16)).toBe(true);
  expect(pages.flat().some(token => token.text.includes('\t'))).toBe(true);
  expect(pages.flat().some(token => token.text.includes('\n'))).toBe(true);
});

it('keeps ordinary words intact across page boundaries', () => {
  const pages = captionPages('Scene: Rain outside the window.');
  expect(pages.flat().filter(token => token.word).map(token => token.text)).toEqual(['Scene:', 'Rain', 'outside', 'the', 'window.']);
});
