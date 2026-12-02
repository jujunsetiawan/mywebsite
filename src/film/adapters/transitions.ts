import type { FilmTransition } from '../systems/crossings.ts';

/** Broadcast descriptions without coupling pure systems to browser events. */
export function publishTransitions(stage: HTMLElement, transitions: readonly FilmTransition[]) {
  const view = stage.ownerDocument.defaultView;
  if (!view) return;
  for (const transition of transitions) {
    stage.dispatchEvent(new view.CustomEvent('filmtransition', { detail: transition }));
  }
}
