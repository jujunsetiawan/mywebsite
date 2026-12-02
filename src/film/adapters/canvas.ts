import type { PlaceholderDraw } from '../systems/sequence.ts';

/** Owns local canvas sizing and coalesces all painting to one frame. */
export function mountCanvas(stage: HTMLElement) {
  const canvas = stage.ownerDocument.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  stage.replaceChildren(canvas);
  const context = canvas.getContext('2d');
  const view = stage.ownerDocument.defaultView;
  let scheduled = 0;
  let paused = false;
  let pending: PlaceholderDraw | null = null;
  let commit: (() => void) | undefined;
  const paint = () => {
    scheduled = 0;
    const draw = pending;
    pending = null;
    if (paused || !draw) return;
    if (!context) {
      commit?.();
      return;
    }
    canvas.width = draw.drawableWidth;
    canvas.height = draw.drawableHeight;
    canvas.style.width = `${stage.clientWidth}px`;
    canvas.style.height = `${stage.clientHeight}px`;
    canvas.style.transform = `scale(${1 + (draw.ambient?.breath ?? 0)})`;
    context.fillStyle = draw.color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (draw.ambient) {
      context.fillStyle = 'rgba(255,255,255,0.055)';
      let seed = draw.ambient.frame + 1;
      for (let i = 0; i < 120; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const x = seed % canvas.width;
        seed = (seed * 1664525 + 1013904223) >>> 0;
        context.fillRect(x, seed % canvas.height, 2, 2);
      }
    }
    context.fillStyle = '#ffffff';
    context.font = '1px sans-serif';
    context.fillText(String(draw.frame), 0, 1);
    commit?.();
  };
  const resize = () => {
    if (paused) return;
    if (pending === null) pending = lastDraw;
    if (!scheduled && view) scheduled = view.requestAnimationFrame(paint);
  };
  let lastDraw: PlaceholderDraw | null = null;
  view?.addEventListener('resize', resize);
  return {
    render(draw: PlaceholderDraw | null, onPaint?: () => void) {
      pending = draw;
      lastDraw = draw;
      commit = onPaint;
      if (!paused && !scheduled && view) scheduled = view.requestAnimationFrame(paint);
    },
    setPaused(value: boolean) {
      paused = value;
      if (paused && scheduled && view) {
        view.cancelAnimationFrame(scheduled);
        scheduled = 0;
      }
      if (!paused) resize();
    },
    destroy() {
      if (scheduled && view) view.cancelAnimationFrame(scheduled);
      view?.removeEventListener('resize', resize);
      canvas.remove();
    },
  };
}
