import { expect, it, vi } from 'vitest';
import { mountFilmLifecycle } from '../../src/film/adapters/lifecycle.ts';

it('waits for both visibility conditions before resuming', () => {
  let visible = false;
  let intersection: (entries: { isIntersecting: boolean }[]) => void = () => {};
  let visibilityChange = () => {};
  const document = {
    get hidden() { return !visible; },
    addEventListener: (_: string, callback: () => void) => { visibilityChange = callback; },
    removeEventListener: vi.fn(),
    defaultView: { IntersectionObserver: class {
      constructor(callback: typeof intersection) { intersection = callback; }
      observe() {}
      disconnect() {}
    } },
  };
  const states: boolean[] = [];
  const lifecycle = mountFilmLifecycle(document as unknown as Document, {} as HTMLElement, state => states.push(state));
  intersection([{ isIntersecting: true }]);
  expect(states.at(-1)).toBe(false);
  visible = true;
  visibilityChange();
  expect(states.at(-1)).toBe(true);
  intersection([{ isIntersecting: false }]);
  expect(states.at(-1)).toBe(false);
  lifecycle.destroy();
});
