import type { PlaceholderOverlay } from '../systems/overlays.ts';
import { monitorMatrix, resolveViewport } from '../core/viewport.ts';
import type { Quad } from '../core/manifest-types.ts';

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
  const monitor = stage.ownerDocument.createElement('div');
  monitor.className = 'terminal-screen';
  monitor.setAttribute('aria-hidden', 'true');
  monitor.textContent = stage.dataset.monitorText ?? '';
  monitor.hidden = true;
  stage.append(monitor);
  return { render(description: PlaceholderOverlay) {
    tint.style.backgroundColor = description.tint;
    tint.style.opacity = String(description.opacity);
    counter.textContent = description.counter;
    overlay.dataset.tint = description.tint;
    overlay.dataset.opacity = String(description.opacity);
  }, renderMonitor(quad: Quad | null, dpr: number, fit: 'cover' | 'letterbox' = 'letterbox') {
    monitor.hidden = true;
    if (!quad || !monitor.textContent) return;
    try {
      const viewport = resolveViewport({ frameWidth: 16, frameHeight: 9, stageWidth: stage.clientWidth, stageHeight: stage.clientHeight, dpr, fit });
      const matrix = monitorMatrix(quad, viewport, 400, 225);
      if (!matrix) return;
      monitor.style.transform = `matrix3d(${matrix.join(',')})`;
      monitor.hidden = false;
    } catch { /* A hidden monitor leaves the film usable. */ }
  } };
}
