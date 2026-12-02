/** Split without losing text or splitting Unicode grapheme clusters. */
export function captionPages(text: string): { text: string; word: boolean }[][] {
  const pages: { text: string; word: boolean }[][] = [[]];
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let size = 0;
  for (const token of text.match(/\s+|\S+/gu) ?? []) {
    if (/^\s+$/u.test(token)) {
      pages.at(-1)!.push({ text: token, word: false });
      size += 1;
      continue;
    }
    const letters = Array.from(segmenter.segment(token), entry => entry.segment);
    if (size + letters.length > 16 && pages.at(-1)!.some(part => part.word)) {
      pages.push([]);
      size = 0;
    }
    while (letters.length) {
      const part = letters.splice(0, 16 - size).join('');
      pages.at(-1)!.push({ text: part, word: true });
      size += Array.from(segmenter.segment(part)).length;
      if (letters.length) {
        pages.push([]);
        size = 0;
      }
    }
  }
  return pages;
}
