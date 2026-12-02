import type { PlaceholderOverlay } from '../systems/overlays.ts';

export function mountOverlay(stage: HTMLElement) {
  const overlay = stage.ownerDocument.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.dataset.placeholderOverlay = '';
  Object.assign(overlay.style, { position: 'absolute', inset: '0', pointerEvents: 'none', color: 'white' });
  const tint = stage.ownerDocument.createElement('div');
  Object.assign(tint.style, { position: 'absolute', inset: '0' });
  const counter = stage.ownerDocument.createElement('span');
  Object.assign(counter.style, { position: 'absolute', right: '1rem', bottom: '1rem' });
  overlay.append(tint, counter);
  stage.append(overlay);
  return { render(description: PlaceholderOverlay) {
    tint.style.backgroundColor = description.tint;
    tint.style.opacity = String(description.opacity);
    counter.textContent = description.counter;
    overlay.dataset.tint = description.tint;
    overlay.dataset.opacity = String(description.opacity);
  } };
}
