import { chaseProgress, createScrollGeometry, type InputSource, type PlayheadUpdate } from '../core/playhead.ts';

export interface ScrollAdapterOptions {
  stage: HTMLElement;
  spacer: HTMLElement;
  totalWeight: number;
  onProgress(update: PlayheadUpdate): void;
}

export interface ScrollAdapter {
  destroy(): void;
  scrollToProgress(progress: number): void;
  pin(progress: number): void;
  unpin(progress: number): void;
  clearPin(): void;
}

const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

/** The only film module which observes or writes browser scroll state. */
export function mountScrollAdapter(document: Document, options: ScrollAdapterOptions): ScrollAdapter {
  const view = document.defaultView;
  if (!view) return { destroy: () => {}, scrollToProgress: () => {}, pin: () => {}, unpin: () => {}, clearPin: () => {} };
  let current = 0;
  let target = 0;
  let source: InputSource = null;
  let frame = 0;
  let previousTime = 0;
  let resizeTimer = 0;
  let epoch = 0;
  let resizing = false;
  let programmaticY: number | null = null;
  let lastViewportHeight = view.innerHeight || 1;
  let pinned = false;
  let pinnedProgress = 0;
  let pinnedPosition = 0;
  const geometryAtMount = createScrollGeometry(options.totalWeight, lastViewportHeight);

  const geometry = () => {
    const viewportHeight = view.innerHeight || 1;
    const height = geometryAtMount.spacerHeight;
    options.spacer.style.height = `${height}px`;
    const start = view.scrollY + options.spacer.getBoundingClientRect().top;
    return { viewportHeight, start };
  };

  const tick = (time: number, cause: 'scroll' | 'resume', tickEpoch: number) => {
    if (tickEpoch !== epoch) return;
    const update = chaseProgress({
      current,
      target,
      elapsedMs: previousTime ? time - previousTime : 16,
      cause,
      source,
    });
    previousTime = time;
    current = update.progress;
    options.onProgress(update);
    if (!update.settled) frame = view.requestAnimationFrame((next) => tick(next, cause, tickEpoch));
    else {
      frame = 0;
      source = null;
    }
  };

  const startTick = (cause: 'scroll' | 'resume') => {
    if (frame) return;
    const tickEpoch = ++epoch;
    frame = view.requestAnimationFrame((time) => tick(time, cause, tickEpoch));
  };

  const resnap = () => {
    const { viewportHeight, start } = geometry();
    lastViewportHeight = viewportHeight;
    pinnedPosition = start + geometryAtMount.scrollFromProgress(pinnedProgress, viewportHeight);
    if (Math.abs(view.scrollY - pinnedPosition) < 1) return;
    view.scrollTo({ top: pinnedPosition, behavior: 'auto' });
    programmaticY = view.scrollY;
  };

  const publishScroll = () => {
    if (resizing) return;
    if (pinned) {
      resnap();
      return;
    }
    if (source === null && programmaticY !== null && Math.abs(view.scrollY - programmaticY) < 1) return;
    programmaticY = null;
    const { viewportHeight, start } = geometry();
    lastViewportHeight = viewportHeight;
    target = geometryAtMount.progressFromScroll(view.scrollY - start, viewportHeight);
    if (source === null && Math.abs(target - current) < 0.0001) return;
    startTick('scroll');
  };

  const publishResume = (scroll: boolean, progress = target) => {
    view.cancelAnimationFrame(frame);
    frame = 0;
    epoch += 1;
    previousTime = 0;
    const { viewportHeight, start } = geometry();
    lastViewportHeight = viewportHeight;
    current = progress;
    target = progress;
    if (scroll) view.scrollTo({ top: start + geometryAtMount.scrollFromProgress(current, viewportHeight), behavior: 'auto' });
    options.onProgress({ progress: current, target: current, cause: 'resume', inputSource: source, settled: true });
    source = null;
    view.setTimeout(() => { resizing = false; }, 0);
  };

  const pin = (progress: number) => {
    view.cancelAnimationFrame(frame);
    view.clearTimeout(resizeTimer);
    frame = 0;
    epoch += 1;
    previousTime = 0;
    resizing = false;
    source = null;
    const { viewportHeight, start } = geometry();
    lastViewportHeight = viewportHeight;
    pinnedProgress = clamp(progress);
    current = pinnedProgress;
    target = pinnedProgress;
    pinned = true;
    pinnedPosition = start + geometryAtMount.scrollFromProgress(pinnedProgress, viewportHeight);
    view.scrollTo({ top: pinnedPosition, behavior: 'auto' });
    programmaticY = view.scrollY;
  };

  const unpin = (progress: number) => {
    if (!pinned) return;
    pinned = false;
    view.cancelAnimationFrame(frame);
    view.clearTimeout(resizeTimer);
    frame = 0;
    epoch += 1;
    previousTime = 0;
    resizing = false;
    source = null;
    const { viewportHeight, start } = geometry();
    lastViewportHeight = viewportHeight;
    current = clamp(progress);
    target = current;
    view.scrollTo({ top: start + geometryAtMount.scrollFromProgress(current, viewportHeight), behavior: 'auto' });
    programmaticY = view.scrollY;
    options.onProgress({ progress: current, target: current, cause: 'resume', inputSource: null, settled: true });
  };

  const noteWheel = () => { source = 'wheel'; };
  const noteTouch = () => { source = 'touch'; };
  const isBodyOrStage = (target: EventTarget | null) => target === document.body || target === options.stage;
  const blockHeldInput = (event: Event) => {
    if (!pinned || !isBodyOrStage(event.target)) return;
    event.preventDefault();
  };
  const noteKey = (event: KeyboardEvent) => {
    if (
      !event.defaultPrevented &&
      isBodyOrStage(event.target) &&
      [' ', 'PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp'].includes(event.key)
    ) source = 'key';
  };
  const scheduleResume = () => {
    if ((view.innerHeight || 1) === lastViewportHeight) return;
    view.clearTimeout(resizeTimer);
    resizing = true;
    if (pinned) {
      const progress = pinnedProgress;
      resizeTimer = view.setTimeout(() => { resizing = false; pin(progress); }, 120);
      return;
    }
    const progress = current;
    resizeTimer = view.setTimeout(() => publishResume(true, progress), 120);
  };

  view.addEventListener('scroll', publishScroll, { passive: true });
  view.addEventListener('wheel', noteWheel, { passive: true });
  view.addEventListener('wheel', blockHeldInput, { passive: false });
  view.addEventListener('touchstart', noteTouch, { passive: true });
  view.addEventListener('touchmove', blockHeldInput, { passive: false });
  view.addEventListener('keydown', noteKey);
  view.addEventListener('resize', scheduleResume);
  view.addEventListener('orientationchange', scheduleResume);
  document.addEventListener('fullscreenchange', scheduleResume);
  const { viewportHeight, start } = geometry();
  current = geometryAtMount.progressFromScroll(view.scrollY - start, viewportHeight);
  target = current;
  publishResume(false);

  return {
    scrollToProgress(progress: number) {
      pinned = false;
      view.cancelAnimationFrame(frame);
      view.clearTimeout(resizeTimer);
      frame = 0;
      epoch += 1;
      previousTime = 0;
      resizing = false;
      source = null;
      const { viewportHeight, start } = geometry();
      current = progress;
      target = progress;
      view.scrollTo({ top: start + geometryAtMount.scrollFromProgress(progress, viewportHeight), behavior: 'auto' });
      programmaticY = view.scrollY;
    },
    pin,
    unpin,
    clearPin() {
      pinned = false;
    },
    destroy() {
    view.cancelAnimationFrame(frame);
    view.clearTimeout(resizeTimer);
    view.removeEventListener('scroll', publishScroll);
    view.removeEventListener('wheel', noteWheel);
    view.removeEventListener('wheel', blockHeldInput);
    view.removeEventListener('touchstart', noteTouch);
    view.removeEventListener('touchmove', blockHeldInput);
    view.removeEventListener('keydown', noteKey);
    view.removeEventListener('resize', scheduleResume);
    view.removeEventListener('orientationchange', scheduleResume);
    document.removeEventListener('fullscreenchange', scheduleResume);
    },
  };
}
