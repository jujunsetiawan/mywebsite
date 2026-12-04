import type { Timeline } from '../core/timeline.ts';
import type { FilmStore } from '../core/store.ts';
import type { ScrollAdapter } from './scroll.ts';

export function mountChrome(document: Document, timeline: Timeline, store: FilmStore, scroll: ScrollAdapter) {
  const chapters = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-film-chapter]'));
  const tierControls = document.querySelectorAll<HTMLButtonElement>('[data-chrome="tier"]');
  let currentTier: string | undefined;
  const renderTier = ({ tier }: ReturnType<FilmStore['getSnapshot']>) => {
    if (tier === currentTier) return;
    currentTier = tier;
    document.documentElement.dataset.tier = tier;
    tierControls.forEach(button => button.setAttribute('aria-pressed', String(tier === 'lite')));
  };
  tierControls.forEach(button => button.addEventListener('click', () => {
    store.setTier(store.getSnapshot().tier === 'lite' ? 'cinematic' : 'lite');
  }));
  store.subscribe(renderTier);
  renderTier(store.getSnapshot());
  for (const toolbar of document.querySelectorAll<HTMLElement>('.film-scroll-controls')) toolbar.addEventListener('focusin', event => {
    const target = event.target as HTMLElement;
    const box = target.getBoundingClientRect();
    const bounds = toolbar.getBoundingClientRect();
    if (box.left < bounds.left + 5) toolbar.scrollLeft += Math.floor(box.left - bounds.left - 5);
    if (box.right > bounds.right - 5) toolbar.scrollLeft += Math.ceil(box.right - bounds.right + 5);
  });
  const seek = (beat: string | undefined, heading: string) => {
    if (!beat || !store.seek(beat)) return false;
    scroll.scrollToProgress(store.getSnapshot().progress);
    document.querySelector<HTMLElement>(heading)?.focus({ preventScroll: true });
    return true;
  };
  const firstOf = (act: string) => timeline.beats.find(beat => beat.id.split('.')[0] === act)?.id;
  for (const chapter of chapters) {
    const act = chapter.dataset.filmChapter!;
    chapter.addEventListener('click', () => seek(firstOf(act), `[data-act="${act}"]`));
  }
  const bindAnchor = (selector: string, beat: () => string | undefined, heading: string) => {
    document.querySelectorAll<HTMLAnchorElement>(selector).forEach(anchor => anchor.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (seek(beat(), heading)) event.preventDefault();
    }));
  };
  bindAnchor('[data-chrome="skip-story"]', () => {
    const index = timeline.beats.findIndex(beat => beat.id === 'offer');
    return index > 0 ? timeline.beats[index - 1]?.id : undefined;
  }, '[data-act-five]');
  bindAnchor('[data-chrome="contact"]', () => timeline.startOf('offer') === null ? undefined : 'offer', '[data-offer-heading]');
  const update = (progress: number) => {
    const frame = timeline.resolve(progress);
    const act = frame.beat === 'offer' ? 'V' : frame.act;
    for (const chapter of chapters) {
      if (chapter.dataset.filmChapter === act) chapter.setAttribute('aria-current', 'true');
      else chapter.removeAttribute('aria-current');
    }
  };
  store.subscribe(snapshot => update(snapshot.progress));
  update(store.getSnapshot().progress);
  return {
    first: () => seek(timeline.beats[0]?.id, '[data-act-one]'),
    offer: () => seek(timeline.startOf('offer') === null ? undefined : 'offer', '[data-offer-heading]'),
  };
}
