import { chaseProgress, createScrollGeometry, type InputSource, type PlayheadUpdate } from '../core/playhead.ts';

type PaintAcceptance = (() => boolean) & { isCurrent(): boolean };

export interface ScrollAdapterOptions {
  stage: HTMLElement;
  spacer: HTMLElement;
  totalWeight: number;
  onProgress(update: PlayheadUpdate, acceptPaint?: PaintAcceptance): boolean | void;
  onRetarget?(): void;
  onResizeStart?(): void;
  onResizeSettled?(): void;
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
  let blockedStep = 0;
  let resizeTimer = 0;
  let epoch = 0;
  let resizeInput: { target: number; source: InputSource } | null = null;
  let programmaticY: number | null = null;
  let pinned = false;
  let pinnedProgress = 0;
  let pinnedPosition = 0;
  const geometryAtMount = createScrollGeometry(options.totalWeight, view.innerHeight || 1);

  const geometry = () => {
    const viewportHeight = view.innerHeight || 1;
    const height = geometryAtMount.spacerHeight;
    options.spacer.style.height = `${height}px`;
    const start = view.scrollY + options.spacer.getBoundingClientRect().top;
    return { viewportHeight, start };
  };

  const tick = (time: number, cause: 'scroll' | 'resume', tickEpoch: number) => {
    if (tickEpoch !== epoch) return;
    const elapsedMs = blockedStep || (previousTime ? Math.min(32, time - previousTime) : 16);
    const update = chaseProgress({
      current,
      target,
      elapsedMs,
      cause,
      source,
    });
    previousTime = time;
    let synchronous = true;
    const isCurrent = () => tickEpoch === epoch && target === update.target;
    const acceptPaint = Object.assign(() => {
      if (!isCurrent()) return false;
      current = update.progress;
      blockedStep = 0;
      if (!synchronous && update.settled) {
        view.cancelAnimationFrame(frame);
        frame = 0;
        source = null;
      }
      return true;
    }, { isCurrent });
    const accepted = options.onProgress(update, acceptPaint) !== false;
    synchronous = false;
    if (tickEpoch !== epoch) return;
    blockedStep = accepted ? 0 : elapsedMs;
    if (accepted) current = update.progress;
    if (!accepted || !update.settled) frame = view.requestAnimationFrame((next) => tick(next, cause, tickEpoch));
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
    pinnedPosition = start + geometryAtMount.scrollFromProgress(pinnedProgress, viewportHeight);
    if (Math.abs(view.scrollY - pinnedPosition) < 1) return;
    view.scrollTo({ top: pinnedPosition, behavior: 'auto' });
    programmaticY = view.scrollY;
  };

  const publishScroll = () => {
    // Scroll anchoring can run before ResizeObserver (or the window resize event).
    const inputSource = source;
    if (observeDimensions()) source = inputSource;
    if (pinned) {
      if (!resizeTimer) resnap();
      return;
    }
    if (resizeTimer && source === null) return;
    if (programmaticY !== null && Math.abs(view.scrollY - programmaticY) < 1) return;
    programmaticY = null;
    const { viewportHeight, start } = geometry();
    const next = geometryAtMount.progressFromScroll(view.scrollY - start, viewportHeight);
    if (next !== target && blockedStep) options.onRetarget?.();
    target = next;
    if (resizeTimer) { resizeInput = { target, source }; return; }
    if (source === null && Math.abs(target - current) < 0.0001) return;
    startTick('scroll');
  };

  const publishResume = (scroll: boolean, progress = target, destination = progress) => {
    view.cancelAnimationFrame(frame);
    frame = 0;
    epoch += 1;
    previousTime = 0;
    blockedStep = 0;
    const { viewportHeight, start } = geometry();
    current = progress;
    target = progress;
    if (scroll) {
      view.scrollTo({ top: start + geometryAtMount.scrollFromProgress(destination, viewportHeight), behavior: 'auto' });
      programmaticY = view.scrollY;
    }
    options.onProgress({ progress: current, target: current, cause: 'resume', inputSource: source, settled: true });
    source = null;
  };

  const pin = (progress: number) => {
    view.cancelAnimationFrame(frame);
    frame = 0;
    epoch += 1;
    previousTime = 0;
    blockedStep = 0;
    resizeInput = null;
    source = null;
    const { viewportHeight, start } = geometry();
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
    frame = 0;
    epoch += 1;
    previousTime = 0;
    blockedStep = 0;
    resizeInput = null;
    source = null;
    const { viewportHeight, start } = geometry();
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
    if (!resizeTimer) source = null;
    view.clearTimeout(resizeTimer);
    view.cancelAnimationFrame(frame);
    frame = 0;
    epoch += 1;
    options.onResizeStart?.();
    resizeTimer = view.setTimeout(() => {
      options.onResizeSettled?.();
      const input = pinned ? null : resizeInput;
      resizeInput = null;
      resizeTimer = 0;
      source = null;
      const progress = pinned ? pinnedProgress : current;
      publishResume(true, progress, input?.target ?? progress);
      if (input && input.target !== current) {
        target = input.target;
        source = input.source;
        startTick('scroll');
      }
    }, 120);
  };

  view.addEventListener('scroll', publishScroll, { passive: true });
  view.addEventListener('wheel', noteWheel, { passive: true });
  view.addEventListener('wheel', blockHeldInput, { passive: false });
  view.addEventListener('touchstart', noteTouch, { passive: true });
  view.addEventListener('touchmove', noteTouch, { passive: true });
  view.addEventListener('touchmove', blockHeldInput, { passive: false });
  view.addEventListener('keydown', noteKey);
  view.addEventListener('resize', scheduleResume);
  view.addEventListener('orientationchange', scheduleResume);
  document.addEventListener('fullscreenchange', scheduleResume);
  let width = options.stage.clientWidth, height = options.stage.clientHeight, viewportHeight = view.innerHeight;
  const observeDimensions = () => {
    const nextWidth = options.stage.clientWidth, nextHeight = options.stage.clientHeight;
    if (width === nextWidth && height === nextHeight && viewportHeight === view.innerHeight) return false;
    width = nextWidth; height = nextHeight; viewportHeight = view.innerHeight;
    scheduleResume();
    return true;
  };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(observeDimensions);
  observer?.observe(options.stage);
  const initial = geometry();
  current = geometryAtMount.progressFromScroll(view.scrollY - initial.start, initial.viewportHeight);
  target = current;
  publishResume(false);

  return {
    scrollToProgress(progress: number) {
      pinned = false;
      view.cancelAnimationFrame(frame);
      frame = 0;
      epoch += 1;
      previousTime = 0;
      blockedStep = 0;
      resizeInput = null;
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
    observer?.disconnect();
    view.cancelAnimationFrame(frame);
    view.clearTimeout(resizeTimer);
    view.removeEventListener('scroll', publishScroll);
    view.removeEventListener('wheel', noteWheel);
    view.removeEventListener('wheel', blockHeldInput);
    view.removeEventListener('touchstart', noteTouch);
    view.removeEventListener('touchmove', noteTouch);
    view.removeEventListener('touchmove', blockHeldInput);
    view.removeEventListener('keydown', noteKey);
    view.removeEventListener('resize', scheduleResume);
    view.removeEventListener('orientationchange', scheduleResume);
    document.removeEventListener('fullscreenchange', scheduleResume);
    },
  };
}
