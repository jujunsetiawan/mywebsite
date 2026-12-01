import { wireForm } from './adapters/form.ts';
import { mountCanvas } from './adapters/canvas.ts';
import { mountScrollAdapter } from './adapters/scroll.ts';
import { isBeatMap, totalWeight, type BeatMap } from './core/beat-map.ts';
import { resolveCapability } from './core/capability.ts';
import { isManifest } from './core/manifest-types.ts';
import { createFilmStore } from './core/store.ts';
import { buildTimeline } from './core/timeline.ts';
import { describePlaceholderFrame } from './systems/sequence.ts';

export function mountIsland(root: Document) {
  const form = root.querySelector<HTMLFormElement>('#contact-form');
  if (form) wireForm(form, (key) => key);

  const host = root.querySelector<HTMLElement>('[data-film-stage]');
  const spacer = root.querySelector<HTMLElement>('[data-film-spacer]');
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
    const canvas = mountCanvas(host);
    const render = (state = store.getSnapshot()) => {
      canvas.render(describePlaceholderFrame(timeline.resolve(state.progress), state, {
        stageWidth: host.clientWidth,
        stageHeight: host.clientHeight,
        dpr: view.devicePixelRatio || 1,
      }));
    };
    store.subscribe((state) => {
      host.dataset.filmProgress = String(state.progress);
      host.dataset.filmCause = state.cause;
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
  }
  return timeline;
}
