import type { PlaceholderDraw } from '../systems/sequence.ts';

/** Owns local canvas sizing and coalesces all painting to one frame. */
export function mountCanvas(stage: HTMLElement) {
  const canvas = stage.ownerDocument.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  stage.replaceChildren(canvas);
  const context = canvas.getContext('2d');
  const view = stage.ownerDocument.defaultView;
  let scheduled = 0;
  let pending: PlaceholderDraw | null = null;
  const paint = () => {
    scheduled = 0;
    const draw = pending;
    pending = null;
    if (!draw || !context) return;
    canvas.width = draw.drawableWidth;
    canvas.height = draw.drawableHeight;
    canvas.style.width = `${stage.clientWidth}px`;
    canvas.style.height = `${stage.clientHeight}px`;
    context.fillStyle = draw.color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    context.font = '1px sans-serif';
    context.fillText(String(draw.frame), 0, 1);
  };
  const resize = () => {
    if (pending === null) pending = lastDraw;
    if (!scheduled && view) scheduled = view.requestAnimationFrame(paint);
  };
  let lastDraw: PlaceholderDraw | null = null;
  view?.addEventListener('resize', resize);
  return {
    render(draw: PlaceholderDraw | null) {
      pending = draw;
      lastDraw = draw;
      if (!scheduled && view) scheduled = view.requestAnimationFrame(paint);
    },
    destroy() {
      if (scheduled && view) view.cancelAnimationFrame(scheduled);
      view?.removeEventListener('resize', resize);
      canvas.remove();
    },
  };
}
