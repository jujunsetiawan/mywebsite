import type { FilmStore } from '../core/store.ts';
import type { Timeline } from '../core/timeline.ts';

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
        const pages = Array.from(node.querySelectorAll<HTMLElement>('[data-caption-page]'));
        const words = pages.map(page => Array.from(page.querySelectorAll<HTMLElement>('[data-caption-word]')));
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
}
