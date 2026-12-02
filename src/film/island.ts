import { wireForm } from './adapters/form.ts';
import { mountCanvas } from './adapters/canvas.ts';
import { mountChrome } from './adapters/chrome.ts';
import { mountCaptions } from './adapters/captions.ts';
import { mountHolds } from './adapters/holds.ts';
import { mountKeyboard } from './adapters/keyboard.ts';
import { mountOverlay } from './adapters/overlay.ts';
import { mountScrollAdapter } from './adapters/scroll.ts';
import { publishTransitions } from './adapters/transitions.ts';
import { isBeatMap, totalWeight, type BeatMap } from './core/beat-map.ts';
import { resolveCapability } from './core/capability.ts';
import { isManifest } from './core/manifest-types.ts';
import { createFilmStore } from './core/store.ts';
import { buildTimeline } from './core/timeline.ts';
import { describeSequenceFrame } from './systems/sequence.ts';
import { describeOverlayFrame } from './systems/overlays.ts';
import { describeTransitions } from './systems/crossings.ts';

export function mountIsland(root: Document) {
  const form = root.querySelector<HTMLFormElement>('#contact-form');
  if (form) wireForm(form, (key) => key);

  const host = root.querySelector<HTMLElement>('[data-film-stage]');
  const spacer = root.querySelector<HTMLElement>('[data-film-spacer]');
  const entry = root.querySelector<HTMLElement>('[data-film-entry]');
  const offerPresentation = root.querySelector<HTMLElement>('[data-offer-presentation]');
  entry?.focus({ preventScroll: true });
  if (!host || !spacer) return null;
  let assets: unknown;
  let map: BeatMap;
  try {
    assets = JSON.parse(host.dataset.manifest ?? '');
    map = JSON.parse(host.dataset.beatMap ?? '') as BeatMap;
  } catch {
    return null;
  }
  if (!isManifest(assets) || !isBeatMap(map)) return null;
  const capability = resolveCapability(assets);
  if (!capability) return null;
  const timeline = buildTimeline(map, assets);
  const view = root.defaultView;
  if (timeline && view) {
    const store = createFilmStore(timeline);
    store.subscribeProgress(({ from, to, cause }) => {
      publishTransitions(host, describeTransitions(timeline, from, to, cause));
    });
    let canvas: ReturnType<typeof mountCanvas> | null = null;
    let overlay: ReturnType<typeof mountOverlay> | null = null;
    const render = (state = store.getSnapshot()) => {
      const context = { timeline, state, time: 0, geometry: {
        stageWidth: host.clientWidth, stageHeight: host.clientHeight, dpr: view.devicePixelRatio || 1,
      } };
      canvas?.render(describeSequenceFrame(context));
      overlay?.render(describeOverlayFrame(context));
    };
    store.subscribe((state) => {
      host.dataset.filmProgress = String(state.progress);
      host.dataset.filmCause = state.cause;
      offerPresentation?.toggleAttribute('data-active', host.hasAttribute('data-activated') && timeline.resolve(state.progress).beat === 'offer');
      render(state);
    });
    const scroll = mountScrollAdapter(root, {
      stage: host,
      spacer,
      totalWeight: totalWeight(map.beats),
      onProgress: (update) => {
        store.setProgress(update.progress, update.cause);
        host.dataset.filmSource = update.inputSource ?? '';
        host.dataset.filmSettled = String(update.settled);
      },
    });
    const chrome = mountChrome(root, timeline, store, scroll);
    mountCaptions(root, timeline, store);
    mountHolds(root, store, scroll);
    const media = view.matchMedia('(max-width: 320px), (max-height: 480px)');
    const topBar = root.querySelector<HTMLElement>('.film-bar--top');
    const bottomBar = root.querySelector<HTMLElement>('.film-bar--bottom');
    const topControls = topBar?.querySelector<HTMLElement>('.film-scroll-controls');
    const bottomControls = bottomBar?.querySelector<HTMLElement>('.film-scroll-controls');
    const menuControls = root.querySelector<HTMLElement>('[data-menu-controls]');
    const menuPanel = root.querySelector<HTMLElement>('[data-hold-panel="menu"]');
    const reflow = () => {
      if (!topControls || !bottomControls || !menuControls || !topBar || !bottomBar) return;
      if (media.matches) {
        const focusWasInChrome = topControls.contains(root.activeElement) || bottomControls.contains(root.activeElement);
        menuControls.append(topControls, bottomControls);
        if (focusWasInChrome) root.querySelector<HTMLElement>('[data-hold-trigger="menu"]')?.focus({ preventScroll: true });
      } else {
        const focusWasInMenu = !!menuPanel?.contains(root.activeElement);
        const focusWasTrigger = root.activeElement === root.querySelector('[data-hold-trigger="menu"]');
        store.releaseHold('menu');
        topBar.append(topControls);
        bottomBar.append(bottomControls);
        if (focusWasInMenu || focusWasTrigger) {
          const remaining = store.getHolds().at(-1);
          const target = remaining
            ? root.querySelector<HTMLElement>(`[data-hold-panel="${remaining}"] [data-hold-close]`)
            : topControls.querySelector<HTMLElement>('a, button');
          target?.focus({ preventScroll: true });
        }
      }
    };
    media.addEventListener('change', reflow);
    reflow();
    mountKeyboard(root, host, destination => { chrome[destination](); }, () => store.getHolds().length > 0);
    store.setTier(capability.tier);
    store.setMotion(capability.motion);
    root.documentElement.dataset.tier = capability.mode;
    root.documentElement.dataset.motion = capability.motion;
    host.addEventListener('filmseek', (event) => {
      const beatId = (event as CustomEvent<string>).detail;
      if (store.seek(beatId)) scroll.scrollToProgress(store.getSnapshot().progress);
    });
    view.addEventListener('resize', () => {
      store.setAspect(host.clientWidth / Math.max(host.clientHeight, 1));
    });
    store.setAspect(host.clientWidth / Math.max(host.clientHeight, 1));
    host.dataset.filmState = 'ready';
    if (entry) {
      entry.dataset.active = '';
      entry.setAttribute('aria-modal', 'true');
      const inertBackground: Element[] = [];
      for (let current: Element = entry; current.parentElement; current = current.parentElement) {
        for (const sibling of Array.from(current.parentElement.children)) {
          if (sibling !== current && !sibling.hasAttribute('inert')) {
            sibling.setAttribute('inert', '');
            inertBackground.push(sibling);
          }
        }
        if (current.parentElement === root.body) break;
      }
      const dismiss = () => {
        inertBackground.forEach(element => element.removeAttribute('inert'));
        entry.hidden = true;
        entry.removeAttribute('aria-modal');
      };
      const startContainer = entry.querySelector<HTMLElement>('[data-entry-start-container]');
      if (startContainer) startContainer.hidden = false;
      entry.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(entry.querySelectorAll<HTMLElement>('#entry-title, [data-entry-start], [data-entry-skip], [data-entry-contact]'));
        const index = controls.indexOf(root.activeElement as HTMLElement);
        const next = event.shiftKey ? (index <= 0 ? controls.length - 1 : index - 1) : (index + 1) % controls.length;
        if (controls[next]) {
          event.preventDefault();
          controls[next].focus();
        }
      });
      const activate = () => {
        dismiss();
        host.dataset.activated = '';
        root.documentElement.dataset.filmActive = '';
        root.querySelectorAll<HTMLElement>('[data-film-chrome]').forEach(element => { element.hidden = false; });
        canvas ??= mountCanvas(host);
        overlay ??= mountOverlay(host);
        render();
      };
      entry.querySelector<HTMLButtonElement>('[data-entry-start]')?.addEventListener('click', () => {
        activate();
        scroll.scrollToProgress(0);
        store.setProgress(0, 'boot');
        root.querySelector<HTMLElement>('[data-act-one]')?.focus({ preventScroll: true });
      });
      const skip = timeline.beats.findIndex(beat => beat.id === 'offer');
      const bindSeek = (selector: string, beat: string | undefined, focus?: string) => {
        entry.querySelector<HTMLAnchorElement>(selector)?.addEventListener('click', event => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (!beat || timeline.startOf(beat) === null) {
            dismiss();
            return;
          }
          event.preventDefault();
          activate();
          if (store.seek(beat)) scroll.scrollToProgress(store.getSnapshot().progress);
          if (focus) root.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
        });
      };
      bindSeek('[data-entry-skip]', skip > 0 ? timeline.beats[skip - 1]?.id : undefined, '[data-act-five]');
      bindSeek('[data-entry-contact]', timeline.startOf('offer') === null ? undefined : 'offer', '[data-offer-heading]');
    } else {
      host.dataset.activated = '';
      root.documentElement.dataset.filmActive = '';
      root.querySelectorAll<HTMLElement>('[data-film-chrome]').forEach(element => { element.hidden = false; });
      canvas = mountCanvas(host);
      overlay = mountOverlay(host);
      render();
    }
  }
  return timeline;
}
