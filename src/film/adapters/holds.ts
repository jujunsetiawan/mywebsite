import { HOLD_REASONS, type FilmStore, type HoldChange, type HoldReason } from '../core/store.ts';
import type { ScrollAdapter } from './scroll.ts';

const isReason = (value: string | undefined): value is HoldReason =>
  value !== undefined && (HOLD_REASONS as readonly string[]).includes(value);

export function mountHolds(document: Document, store: FilmStore, scroll: ScrollAdapter) {
  const triggers = Array.from(document.querySelectorAll<HTMLElement>('[data-hold-trigger]'));
  const panels = Array.from(document.querySelectorAll<HTMLElement>('[data-hold-panel]'));
  const triggerByReason = new Map<HoldReason, HTMLElement>();
  const panelByReason = new Map<HoldReason, HTMLElement>();
  const focusReturn = new Map<HoldReason, HTMLElement>();
  const order: HoldReason[] = [];
  let previousHolds: readonly HoldReason[] = store.getHolds();

  const closeButton = (panel: HTMLElement) => panel.querySelector<HTMLElement>('[data-hold-close]');

  for (const trigger of triggers) {
    const reason = trigger.dataset.holdTrigger;
    if (!isReason(reason)) continue;
    if (!triggerByReason.has(reason)) triggerByReason.set(reason, trigger);
    trigger.addEventListener('click', () => {
      focusReturn.set(reason, trigger);
      store.addHold(reason);
    });
  }

  for (const panel of panels) {
    const reason = panel.dataset.holdPanel;
    if (!isReason(reason)) continue;
    if (!panelByReason.has(reason)) panelByReason.set(reason, panel);
    const close = closeButton(panel);
    close?.addEventListener('click', () => {
      const own = close.dataset.holdClose;
      store.releaseHold(isReason(own) ? own : reason);
    });
  }

  const syncPanels = (before: readonly HoldReason[], after: readonly HoldReason[], cause: HoldChange['cause']) => {
    for (const [reason, panel] of panelByReason) {
      const wasOpen = before.includes(reason);
      const open = after.includes(reason);
      const active = document.activeElement;
      const hadFocus = active instanceof HTMLElement && panel.contains(active);
      panel.hidden = !open;
      if (open) {
        const index = after.indexOf(reason);
        if (index >= 0) panel.style.zIndex = String(15 + index);
        if (!wasOpen) {
          if (reason === 'menu') panel.scrollTop = 0;
          (reason === 'menu' ? panel.querySelector<HTMLElement>('[data-menu-controls] a, [data-menu-controls] button') : closeButton(panel) ?? panel)?.focus({ preventScroll: true });
        }
      } else {
        panel.style.removeProperty('z-index');
        if (wasOpen && cause !== 'seek' && (reason === 'menu' || hadFocus)) {
          (focusReturn.get(reason) ?? triggerByReason.get(reason))?.focus({ preventScroll: true });
        }
      }
    }
    triggerByReason.get('menu')?.setAttribute('aria-expanded', String(after.includes('menu')));
  };

  const apply = (change: Readonly<HoldChange>) => {
    const before = previousHolds;
    const after = change.holds;
    const wasHeld = before.length > 0;
    const isHeld = after.length > 0;
    if (!wasHeld && isHeld) scroll.pin(store.getSnapshot().progress);
    else if (wasHeld && !isHeld) {
      if (change.cause === 'seek') scroll.clearPin();
      else scroll.unpin(store.getSnapshot().progress);
    }
    previousHolds = after;
    for (const reason of after) if (!order.includes(reason)) order.push(reason);
    for (let index = order.length - 1; index >= 0; index -= 1) {
      if (!after.includes(order[index]!)) order.splice(index, 1);
    }
    if (before.join(',') !== after.join(',')) queueMicrotask(() => syncPanels(before, after, change.cause));
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.key !== 'Escape') return;
    for (let index = order.length - 1; index >= 0; index -= 1) {
      const reason = order[index]!;
      const panel = panelByReason.get(reason);
      if (!panel || panel.hidden) continue;
      event.preventDefault();
      store.releaseHold(reason);
      return;
    }
  };

  const unsubscribe = store.subscribeHolds(apply);
  document.addEventListener('keydown', onKey);
  syncPanels(previousHolds, previousHolds, 'hold');

  return {
    destroy() {
      unsubscribe();
      document.removeEventListener('keydown', onKey);
    },
  };
}
