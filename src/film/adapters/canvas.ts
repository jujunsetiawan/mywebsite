import type { PlaceholderDraw } from '../systems/sequence.ts';
import type { FlashDraw } from '../systems/flash.ts';
import type { ViewportTransform } from '../core/viewport.ts';

type BitmapLayer = ViewportTransform & { bitmap: ImageBitmap };
export type BitmapDraw = BitmapLayer & { dpr: number; ambient?: PlaceholderDraw['ambient']; flash?: FlashDraw | null; blend?: BitmapLayer & { weight: number }; layers?: readonly BitmapLayer[] };
type CanvasDraw = PlaceholderDraw | BitmapDraw;
type NormalizedPoint = readonly [number, number];

/** Owns local canvas sizing and coalesces all painting to one frame. */
export function mountCanvas(stage: HTMLElement) {
  const canvas = stage.querySelector('canvas') ?? stage.appendChild(stage.ownerDocument.createElement('canvas'));
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  const view = stage.ownerDocument.defaultView;
  let scheduled = 0;
  let paused = false;
  let pending: CanvasDraw | null = null;
  let commit: ((paintedAt: number) => void) | undefined;
  let isCurrent: (() => boolean) | undefined;
  let painted = false;
  const paint = () => {
    scheduled = 0;
    const draw = pending;
    pending = null;
    if (paused) return;
    if (!draw) {
      if (painted) return;
      const dpr = view?.devicePixelRatio || 1;
      canvas.width = stage.clientWidth * dpr;
      canvas.height = stage.clientHeight * dpr;
      canvas.style.width = `${stage.clientWidth}px`;
      canvas.style.height = `${stage.clientHeight}px`;
      return;
    }
    if (isCurrent?.() === false) return;
    if (!context) {
      // The static overlay can still update; no media frame was painted.
      if (!('bitmap' in draw)) commit?.(0);
      return;
    }
    if ('bitmap' in draw && draw.layers && canvas.width === Math.floor(draw.drawableWidth) && canvas.height === Math.floor(draw.drawableHeight)) {
      context.clearRect(0, 0, canvas.width, canvas.height);
    } else {
      canvas.width = draw.drawableWidth;
      canvas.height = draw.drawableHeight;
    }
    canvas.style.width = `${'bitmap' in draw ? draw.drawableWidth / draw.dpr : stage.clientWidth}px`;
    canvas.style.height = `${'bitmap' in draw ? draw.drawableHeight / draw.dpr : stage.clientHeight}px`;
    canvas.style.transform = `scale(${1 + (draw.ambient?.breath ?? 0)})`;
    if ('bitmap' in draw) {
      const image = (layer: BitmapLayer) => context.drawImage(layer.bitmap, layer.x * draw.dpr, layer.y * draw.dpr, layer.width * draw.dpr, layer.height * draw.dpr);
      if (draw.layers) draw.layers.forEach(image);
      else image(draw);
      if (draw.blend) {
        context.globalAlpha = draw.blend.weight;
        image(draw.blend);
        context.globalAlpha = 1;
      }
    }
    else { context.fillStyle = draw.color; context.fillRect(0, 0, canvas.width, canvas.height); }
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
    if (draw.flash && !draw.flash.text) {
      const flash = draw.flash;
      const map = 'bitmap' in draw
        ? (point: NormalizedPoint): NormalizedPoint => [(draw.x + point[0] * draw.width) * draw.dpr, (draw.y + point[1] * draw.height) * draw.dpr]
        : (point: NormalizedPoint): NormalizedPoint => [point[0] * canvas.width, point[1] * canvas.height];
      const trace = (quad: readonly NormalizedPoint[]) => {
        const points = quad.map(map);
        context.beginPath();
        context.moveTo(points[0]![0], points[0]![1]);
        for (const point of points.slice(1)) context.lineTo(point[0], point[1]);
        context.closePath();
      };
      context.fillStyle = flash.color;
      context.globalAlpha = flash.opacity;
      if (flash.fullFrame) context.fillRect(0, 0, canvas.width, canvas.height);
      if (flash.mask) {
        context.save();
        trace(flash.mask);
        context.clip();
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.restore();
      }
      for (const quad of flash.quads ?? []) {
        trace(quad);
        context.fill();
      }
      context.globalAlpha = 1;
    }
    if (!('bitmap' in draw)) {
      context.fillStyle = '#ffffff';
      context.font = '1px sans-serif';
      context.fillText(String(draw.frame), 0, 1);
    }
    painted = 'bitmap' in draw;
    commit?.(view?.performance.now() ?? 0);
  };
  const resize = () => {
    if (paused) return;
    // Streamed draws and their overlay commit share geometry measured by the island.
    if (lastDraw && 'bitmap' in lastDraw) return;
    if (pending === null) pending = lastDraw;
    if (!scheduled && view) scheduled = view.requestAnimationFrame(paint);
  };
  let lastDraw: CanvasDraw | null = null;
  view?.addEventListener('resize', resize);
  return {
    hasPainted: () => painted,
    resetTransform() { canvas.style.transform = 'scale(1)'; },
    render(draw: CanvasDraw | null, onPaint?: (paintedAt: number) => void, canPaint?: () => boolean) {
      pending = draw;
      lastDraw = draw;
      commit = onPaint;
      isCurrent = canPaint;
      if (!paused && !scheduled && view) scheduled = view.requestAnimationFrame(paint);
    },
    discardPending() {
      if (scheduled && view) view.cancelAnimationFrame(scheduled);
      scheduled = 0;
      pending = lastDraw = null;
      commit = undefined;
      isCurrent = undefined;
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
