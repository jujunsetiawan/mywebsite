import type { FilmStore } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';
import { captionPages } from '../../content/caption-pages.ts';

/** Reuse existing caption elements while adjusting page and word counts. */
export function translateCaption(node: HTMLElement, text: string): void {
  const document = node.ownerDocument;
  const existingPages = Array.from(node.querySelectorAll<HTMLElement>('[data-caption-page]'));
  const translatedPages = captionPages(text);
  translatedPages.forEach((tokens, index) => {
    const page = existingPages[index] ?? document.createElement('span');
    page.dataset.captionPage = '';
    const existingWords = Array.from(page.querySelectorAll<HTMLElement>('[data-caption-word]'));
    let wordIndex = 0;
    const children = tokens.map(token => {
      if (!token.word) return document.createTextNode(token.text);
      const word = existingWords[wordIndex++] ?? document.createElement('span');
      word.dataset.captionWord = '';
      word.textContent = token.text;
      word.hidden = false;
      return word;
    });
    // Preserve unused elements as empty nodes so existing references stay valid.
    for (const word of existingWords.slice(wordIndex)) { word.textContent = ''; word.hidden = true; children.push(word); }
    page.replaceChildren(...children);
    page.hidden = false;
    if (!page.isConnected) node.append(page);
  });
  for (const page of existingPages.slice(translatedPages.length)) {
    page.hidden = true;
    page.removeAttribute('data-caption-page-active');
    for (const child of page.childNodes) if (child.nodeType === 3) child.textContent = '';
    page.querySelectorAll<HTMLElement>('[data-caption-word]').forEach(word => { word.textContent = ''; });
  }
}

export function captionPosition(localT: number, counts: readonly number[]) {
  const position = Math.max(0, Math.min(1, localT)) * counts.length;
  const cue = Math.min(counts.length - 1, Math.floor(position));
  const count = counts[cue] ?? 0;
  return { cue, words: Math.min(count, Math.max(1, Math.ceil((position === counts.length ? 1 : position - cue) * count))) };
}

export function mountCaptions(root: Document, timeline: Timeline, store: FilmStore) {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('.film-text[data-beat]'));
  const button = root.querySelector<HTMLButtonElement>('[data-chrome="cc"]');
  button?.addEventListener('click', () => store.setCc(!store.getSnapshot().cc));
  const render = () => {
    const state = store.getSnapshot();
    button?.setAttribute('aria-pressed', String(state.cc));
    const frame = timeline.resolve(state.progress);
    const eligible = nodes.filter(node => node.dataset.beat === frame.beat);
    const position = captionPosition(frame.localT, eligible.map(() => 1));
    for (const node of nodes) {
      const index = eligible.indexOf(node);
      const active = state.cc && index >= 0 && index === position.cue;
      node.classList.toggle('caption-active', active);
      if (active) {
        const pages = Array.from(node.querySelectorAll<HTMLElement>('[data-caption-page]:not([hidden])'));
        const words = pages.map(page => Array.from(page.querySelectorAll<HTMLElement>('[data-caption-word]:not([hidden])')));
        const local = frame.localT === 1 ? 1 : frame.localT * eligible.length - index;
        const pagePosition = captionPosition(local, words.map(group => group.length));
        pages.forEach((page, pageIndex) => {
          page.toggleAttribute('data-caption-page-active', pageIndex === pagePosition.cue);
          words[pageIndex]!.forEach((word, wordIndex) => word.toggleAttribute('data-revealed', pageIndex === pagePosition.cue && wordIndex < pagePosition.words));
        });
      }
    }
  };
  store.subscribe(render);
  render();
  return { render };
}
