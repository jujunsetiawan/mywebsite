import { prepareEntryScore } from './entry-score.ts';

export type EntryAudioState = 'off' | 'pending' | 'on' | 'unavailable';
const MENU_RESUME_TIMEOUT_MS = 5000;

interface AudioDependencies {
  createContext(): AudioContext;
  prepareScore(context: AudioContext): AudioBuffer;
  report(state: EntryAudioState): void;
  hintPlayback?(): (() => void) | undefined;
}

export function createEntryAudio(deps: AudioDependencies, initiallyVisible = true) {
  let context: AudioContext | undefined;
  let buffer: AudioBuffer | undefined;
  let loop: AudioBufferSourceNode | undefined;
  let visible = initiallyVisible;
  let open = true;
  let disposed = false;
  let preference: 'default' | 'on' | 'off' = 'default';
  let handoff = false;
  let failed = false;
  let attempt = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let restoreHint: (() => void) | undefined;

  const clearResumeTimeout = () => {
    clearTimeout(timeout);
    timeout = undefined;
  };
  const invalidate = () => {
    clearResumeTimeout();
    return ++attempt;
  };

  const silence = () => {
    if (!loop) return;
    loop.disconnect();
    loop.stop();
    loop = undefined;
  };
  const wantsLoop = () => !disposed && visible && open && preference === 'on' && !failed;
  const suspendIfIdle = () => {
    if (!disposed && (wantsLoop() || (handoff && visible))) return;
    try { restoreHint?.(); } catch { /* optional platform hint */ }
    restoreHint = undefined;
    if (!disposed && context?.state === 'running') {
      void context.suspend().catch(() => { /* the loop is already disconnected */ });
    }
  };
  const failMenu = () => {
    invalidate();
    failed = true;
    silence();
    suspendIfIdle();
    deps.report('unavailable');
  };
  const onStateChange = () => {
    const state = String(context?.state);
    if (loop && (state === 'interrupted' || state === 'suspended')) failMenu();
  };
  const resume = (menu: boolean) => {
    const id = invalidate();
    const unavailable = () => {
      if (id !== attempt) return;
      if (menu && wantsLoop()) failMenu();
      else if (!menu) {
        handoff = false;
        suspendIfIdle();
      }
    };
    try {
      try { restoreHint ??= deps.hintPlayback?.(); } catch { /* optional platform hint */ }
      if (!context) {
        context = deps.createContext();
        context.addEventListener('statechange', onStateChange);
      }
      const ctx = context;
      // Call before yielding: browsers may require the original user gesture.
      const resumed = ctx.resume();
      if (menu) {
        timeout = setTimeout(unavailable, MENU_RESUME_TIMEOUT_MS);
        deps.report('pending');
      }
      void resumed.then(() => {
        if (id !== attempt || !menu || !wantsLoop()) {
          suspendIfIdle();
          return;
        }
        clearResumeTimeout();
        if (ctx.state !== 'running') { failMenu(); return; }
        buffer ??= deps.prepareScore(ctx);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(ctx.destination);
        try { source.start(); } catch (error) { source.disconnect(); throw error; }
        loop = source;
        deps.report('on');
      }).catch(unavailable);
    } catch { unavailable(); }
  };
  const dismiss = () => {
    open = false;
    invalidate();
    silence();
    suspendIfIdle();
  };
  return {
    toggle() {
      if (!open || disposed) return;
      if (preference === 'on' && !failed) {
        preference = 'off';
        invalidate();
        silence();
        suspendIfIdle();
        deps.report('off');
      } else {
        preference = 'on';
        failed = false;
        if (visible) resume(true);
      }
    },
    start() {
      if (!open || disposed) return;
      handoff = preference !== 'off';
      dismiss();
      if (handoff) resume(false);
    },
    dismiss,
    setVisible(next: boolean) {
      if (visible === next || disposed) return;
      visible = next;
      if (!visible) {
        invalidate();
        silence();
        suspendIfIdle();
      } else if (wantsLoop()) resume(true);
      else if (handoff) resume(false);
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      dismiss();
      buffer = undefined;
      if (context) {
        context.removeEventListener('statechange', onStateChange);
        void context.close().catch(() => { /* already closed */ });
      }
    },
  };
}

type AudioNavigator = Navigator & { audioSession?: { type: string } };

export function browserEntryAudio(view: Window & typeof globalThis, report: AudioDependencies['report'], visible: boolean) {
  return createEntryAudio({
    createContext: () => {
      const Context = view.AudioContext ?? (view as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      return new Context();
    },
    prepareScore: prepareEntryScore,
    hintPlayback() {
      const session = (view.navigator as AudioNavigator).audioSession;
      if (!session) return;
      const previous = session.type;
      session.type = 'playback';
      return () => { if (session.type === 'playback') session.type = previous; };
    },
    report,
  }, visible);
}
