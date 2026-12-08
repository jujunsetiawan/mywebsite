import { expect, it, vi } from 'vitest';
import { mountCanvas } from '../../src/film/adapters/canvas.ts';

function fixture(contextAvailable = true) {
  const callbacks = new Map<number, FrameRequestCallback>();
  const listeners = new Map<string, () => void>();
  const context = { fillStyle: '', font: '', fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    getContext: vi.fn(() => contextAvailable ? context : null),
    remove: vi.fn(),
  };
  const view = {
    performance: { now: () => 123 },
    requestAnimationFrame: vi.fn((callback: FrameRequestCallback) => {
      callbacks.set(1, callback);
      return 1;
    }),
    cancelAnimationFrame: vi.fn((id: number) => callbacks.delete(id)),
    addEventListener: vi.fn((type: string, callback: () => void) => listeners.set(type, callback)),
    removeEventListener: vi.fn((type: string) => listeners.delete(type)),
  };
  const stage = {
    clientWidth: 200,
    clientHeight: 100,
    ownerDocument: { createElement: vi.fn(() => canvas), defaultView: view },
    querySelector: () => canvas,
  };
  return { adapter: mountCanvas(stage as unknown as HTMLElement), callbacks, listeners, context, canvas, view, stage };
}

it('draws the bitmap using cover geometry in device pixels', () => {
  const { adapter, callbacks, context, canvas, stage } = fixture();
  const bitmap = { width: 16, height: 9 } as ImageBitmap;
  adapter.render({ bitmap, drawableWidth: 400, drawableHeight: 200, x: 0, y: -12.5, width: 200, height: 112.5, dpr: 2 });
  stage.clientWidth = 320;
  stage.clientHeight = 160;
  callbacks.get(1)!(0);
  expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, -25, 400, 225);
  expect(canvas.style).toMatchObject({ width: '200px', height: '100px' });
});

it('sizes the canvas on resize while no media frame is available', () => {
  const { adapter, callbacks, listeners, canvas, view } = fixture();
  (view as any).devicePixelRatio = 2;
  listeners.get('resize')!();
  callbacks.get(1)!(0);
  expect(canvas).toMatchObject({ width: 400, height: 200, style: { width: '200px', height: '100px' } });
  adapter.destroy();
});

it('preserves ambient grain and breathing on real bitmap frames', () => {
  const { adapter, callbacks, context, canvas } = fixture();
  const bitmap = { width: 16, height: 9 } as ImageBitmap;
  adapter.render({ bitmap, drawableWidth: 400, drawableHeight: 200, x: 0, y: -12.5, width: 200, height: 112.5, dpr: 2,
    ambient: { frame: 2, breath: 0.01, flashRequest: false } });
  callbacks.get(1)!(0);
  expect(context.drawImage).toHaveBeenCalledOnce();
  expect(context.fillRect).toHaveBeenCalled();
  expect(canvas.style.transform).toBe('scale(1.01)');
});

it('coalesces local draws into one paint with the latest backing dimensions', () => {
  const { adapter, callbacks, context, canvas, view } = fixture();
  adapter.render({ color: '#111111', frame: 1, drawableWidth: 200, drawableHeight: 100 });
  adapter.render({ color: '#222222', frame: 2, drawableWidth: 400, drawableHeight: 200 });

  expect(view.requestAnimationFrame).toHaveBeenCalledTimes(1);
  callbacks.get(1)!(0);
  expect(canvas).toMatchObject({ width: 400, height: 200, style: { width: '200px', height: '100px' } });
  expect(context.fillRect).toHaveBeenCalledWith(0, 0, 400, 200);
  expect(context.fillText).toHaveBeenCalledWith('2', 0, 1);
});

it('repaints the latest description on resize and releases browser resources', () => {
  const { adapter, callbacks, listeners, canvas, view } = fixture();
  adapter.render({ color: '#222222', frame: 2, drawableWidth: 400, drawableHeight: 200 });
  callbacks.get(1)!(0);

  listeners.get('resize')!();
  callbacks.get(1)!(0);
  adapter.destroy();

  expect(canvas.remove).toHaveBeenCalledOnce();
  expect(view.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
});

it('cancels queued paints and ignores resize while paused', () => {
  const { adapter, callbacks, listeners, context } = fixture();
  adapter.render({ color: '#222222', frame: 2, drawableWidth: 400, drawableHeight: 200 });
  const queued = callbacks.get(1)!;
  adapter.setPaused(true);
  queued(0);
  listeners.get('resize')!();
  expect(context.fillRect).not.toHaveBeenCalled();
  expect(callbacks.size).toBe(0);
});

it('draws declared grain and applies the bounded picture transform', () => {
  const { adapter, callbacks, context, canvas } = fixture();
  adapter.render({ color: '#222222', frame: 2, drawableWidth: 400, drawableHeight: 200, ambient: { frame: 2, breath: 0.01, flashRequest: false } });
  callbacks.get(1)!(0);
  expect(context.fillRect.mock.calls.length).toBeGreaterThan(1);
  expect(canvas.style.transform).toBe('scale(1.01)');
});

it('commits only the latest accompanying overlay update with its canvas paint', () => {
  const { adapter, callbacks, canvas } = fixture();
  const updates: string[] = [];
  adapter.render({ color: '#111', frame: 1, drawableWidth: 200, drawableHeight: 100 }, () => updates.push('stale'));
  adapter.render({ color: '#222', frame: 2, drawableWidth: 200, drawableHeight: 100, ambient: { frame: 0, breath: 0.01, flashRequest: false } }, () => updates.push(canvas.style.transform!));
  expect(updates).toEqual([]);
  callbacks.get(1)!(0);
  expect(updates).toEqual(['scale(1.01)']);
});

it('commits the latest overlay when the canvas context is unavailable', () => {
  const { adapter, callbacks } = fixture(false);
  const updates: string[] = [];
  const draw = { color: '#111', frame: 1, drawableWidth: 200, drawableHeight: 100 };
  adapter.render(draw, () => updates.push('stale'));
  adapter.render(draw, () => updates.push('latest'));
  expect(updates).toEqual([]);
  callbacks.get(1)!(0);
  expect(updates).toEqual(['latest']);
});

it('does not draw or report a paint when the queued candidate is invalidated', () => {
  const { adapter, callbacks, context } = fixture();
  const reports: number[] = [];
  const draw = { color: '#111', frame: 1, drawableWidth: 200, drawableHeight: 100 };
  adapter.render(draw, at => reports.push(at), () => false);
  callbacks.get(1)!(0);
  expect(context.fillRect).not.toHaveBeenCalled();
  expect(reports).toEqual([]);
  adapter.render(draw, at => reports.push(at), () => true);
  callbacks.get(1)!(0);
  expect(context.fillRect).toHaveBeenCalledOnce();
  expect(reports).toEqual([123]);
});
