import { wireForm } from './adapters/form.ts';
import { mountScrollAdapter } from './adapters/scroll.ts';
import { isBeatMap, totalWeight, type BeatMap } from './core/beat-map.ts';
import { isManifest } from './core/manifest-types.ts';
import { buildTimeline } from './core/timeline.ts';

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
  const timeline = buildTimeline(map, assets);
  if (timeline) {
    mountScrollAdapter(root, {
      stage: host,
      spacer,
      totalWeight: totalWeight(map.beats),
      onProgress: (update) => {
        host.dataset.filmProgress = String(update.progress);
        host.dataset.filmCause = update.cause;
        host.dataset.filmSource = update.inputSource ?? '';
        host.dataset.filmSettled = String(update.settled);
      },
    });
    host.dataset.filmState = 'ready';
  }
  return timeline;
}
