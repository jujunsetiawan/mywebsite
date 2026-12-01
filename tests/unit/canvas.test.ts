import { expect, it, vi } from 'vitest';
import { mountCanvas } from '../../src/film/adapters/canvas.ts';

function fixture() {
  const callbacks = new Map<number, FrameRequestCallback>();
  const listeners = new Map<string, () => void>();
  const context = { fillStyle: '', font: '', fillRect: vi.fn(), fillText: vi.fn() };
  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    getContext: vi.fn(() => context),
    remove: vi.fn(),
  };
  const view = {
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
    replaceChildren: vi.fn(),
  };
  return { adapter: mountCanvas(stage as unknown as HTMLElement), callbacks, listeners, context, canvas, view };
}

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
