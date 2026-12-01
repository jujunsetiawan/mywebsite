import { wireForm } from './adapters/form.ts';
import { isManifest } from './core/manifest-types.ts';
import type { BeatMap } from './core/beat-map.ts';
import { loadTimeline } from './systems/timeline.ts';

export function mountIsland(root: Document) {
  const form = root.querySelector<HTMLFormElement>('#contact-form');
  if (form) wireForm(form, (key) => key);

  const host = root.querySelector<HTMLElement>('[data-beat-map]');
  if (!host) return null;
  const assets: unknown = JSON.parse(host.dataset.manifest!);
  if (!isManifest(assets)) return null;
  const timeline = loadTimeline(JSON.parse(host.dataset.beatMap!) as BeatMap, assets);
  if (timeline) host.dataset.filmState = 'ready';
  return timeline;
}
