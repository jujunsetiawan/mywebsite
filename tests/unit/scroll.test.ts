import { expect, it, vi } from 'vitest';
import { mountScrollAdapter } from '../../src/film/adapters/scroll.ts';

function setup() {
  const view = Object.assign(new EventTarget(), {
    scrollY: 0, innerHeight: 100, setTimeout, clearTimeout,
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16),
    cancelAnimationFrame: clearTimeout,
    scrollTo({ top }: ScrollToOptions) { this.scrollY = top!; },
  });
  const stage = { clientWidth: 100, clientHeight: 100 };
  const doc = Object.assign(new EventTarget(), { defaultView: view });
  const onProgress = vi.fn();
  const onResizeSettled = vi.fn();
  const adapter = mountScrollAdapter(doc as unknown as Document, {
    stage: stage as HTMLElement, spacer: { style: {}, getBoundingClientRect: () => ({ top: -view.scrollY }) } as unknown as HTMLElement,
    totalWeight: 2, onProgress, onResizeSettled,
  });
  return { view, stage, adapter, onProgress, onResizeSettled };
}

it('preserves wheel input during a resize and ignores the layout-induced scroll', () => {
  vi.useFakeTimers();
  try {
    const { view, adapter, onProgress, onResizeSettled } = setup();
    adapter.scrollToProgress(0.25);
    view.dispatchEvent(new Event('resize'));
    view.scrollY = 10;
    view.dispatchEvent(new Event('scroll'));
    view.dispatchEvent(new Event('wheel'));
    view.scrollY = 65;
    view.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(2000);
    expect(onResizeSettled).toHaveBeenCalledOnce();
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.65, cause: 'scroll', inputSource: 'wheel', settled: true }));
    adapter.destroy();
  } finally { vi.useRealTimers(); }
});

it('ignores anchoring scroll delivered before ResizeObserver reports the new stage geometry', () => {
  vi.useFakeTimers();
  try {
    const { view, stage, adapter, onProgress, onResizeSettled } = setup();
    adapter.scrollToProgress(0.5);
    stage.clientHeight = 50;
    view.scrollY = 45;
    view.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(120);
    expect(onResizeSettled).toHaveBeenCalledOnce();
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.5, cause: 'resume' }));
    expect(view.scrollY).toBe(50);
    adapter.destroy();
  } finally { vi.useRealTimers(); }
});

it('keeps a seek authoritative and a hold pinned while resize is still armed', () => {
  vi.useFakeTimers();
  try {
    const { view, adapter, onProgress, onResizeSettled } = setup();
    view.dispatchEvent(new Event('resize'));
    adapter.scrollToProgress(0.5);
    view.scrollY = 10;
    view.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(120);
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.5, cause: 'resume' }));
    view.dispatchEvent(new Event('resize'));
    adapter.pin(0.75);
    view.dispatchEvent(new Event('wheel'));
    view.scrollY = 5;
    view.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(120);
    expect(onResizeSettled).toHaveBeenCalledTimes(2);
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.75, cause: 'resume' }));
    expect(view.scrollY).toBe(75);
    adapter.destroy();
  } finally { vi.useRealTimers(); }
});
