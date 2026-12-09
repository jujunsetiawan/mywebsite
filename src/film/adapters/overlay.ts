import type { PlaceholderOverlay } from '../systems/overlays.ts';
import type { FlashDraw } from '../systems/flash.ts';
import { monitorMatrix, resolveViewport, type ViewportTransform } from '../core/viewport.ts';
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
  return { render(description: PlaceholderOverlay, streamed = false) {
    const opacity = streamed ? 0 : description.opacity;
    tint.style.backgroundColor = description.tint;
    tint.style.opacity = String(opacity);
    counter.textContent = description.counter;
    overlay.dataset.tint = description.tint;
    overlay.dataset.opacity = String(opacity);
  }, renderMonitor(quad: Quad | null, geometry: ViewportTransform | number) {
    if (!quad || !monitor.textContent) { monitor.hidden = true; return; }
    try {
      const viewport = typeof geometry === 'number'
        ? resolveViewport({ frameWidth: 16, frameHeight: 9, stageWidth: stage.clientWidth, stageHeight: stage.clientHeight, dpr: geometry, fit: 'letterbox' })
        : geometry;
      const matrix = monitorMatrix(quad, viewport, 400, 225);
      if (!matrix) { monitor.hidden = true; return; }
      monitor.style.transform = `matrix3d(${matrix.join(',')})`;
      monitor.hidden = false;
    } catch { monitor.hidden = true; }
  }, renderFlash(draw: FlashDraw | null) {
    if (!draw || !draw.text) {
      delete monitor.dataset.flash;
      monitor.style.removeProperty('--flash-color');
      return;
    }
    monitor.dataset.flash = draw.cueId;
    monitor.style.setProperty('--flash-color', draw.color);
  } };
}
