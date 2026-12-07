import { describe, expect, it, vi } from 'vitest';
import { browserEntryAudio, createEntryAudio } from '../../src/film/adapters/audio.ts';
import { prepareEntryScore } from '../../src/film/adapters/entry-score.ts';

function setup() {
  const resumes: Array<{ resolve: () => void; reject: () => void }> = [];
  const stop = vi.fn();
  const start = vi.fn();
  const disconnect = vi.fn();
  const context = Object.assign(new EventTarget(), {
    state: 'suspended', destination: {},
    resume: vi.fn(() => new Promise<void>((resolve, reject) => resumes.push({
      resolve: () => { context.state = 'running'; resolve(); }, reject: () => reject(new Error('denied')),
    }))),
    suspend: vi.fn(async () => { context.state = 'suspended'; }),
    close: vi.fn(async () => { context.state = 'closed'; }),
    createBufferSource: () => ({ connect() {}, disconnect, start, stop }),
  });
  const createContext = vi.fn(() => context as unknown as AudioContext);
  const score = vi.fn(() => ({} as AudioBuffer));
  const report = vi.fn();
  const restoreHint = vi.fn();
  const hintPlayback = vi.fn(() => restoreHint);
  const audio = createEntryAudio({ createContext, prepareScore: score, report, hintPlayback });
  return { audio, context, createContext, resumes, stop, start, score, report, disconnect, hintPlayback, restoreHint };
}

describe('Entry audio', () => {
  it('is lazy and unlocks default Start synchronously without preparing the menu score', async () => {
    const t = setup();
    expect(t.createContext).not.toHaveBeenCalled();
    t.audio.start();
    expect(t.context.resume).toHaveBeenCalledOnce();
    t.resumes[0]!.resolve();
    await Promise.resolve();
    expect(t.score).not.toHaveBeenCalled();
    expect(t.start).not.toHaveBeenCalled();
  });

  it.each(['mute', 'dismiss', 'start', 'destroy'] as const)('never starts a late loop after %s', async action => {
    const t = setup();
    t.audio.toggle();
    expect(t.context.resume).toHaveBeenCalledOnce();
    if (action === 'mute') t.audio.toggle();
    else t.audio[action]();
    t.resumes[0]!.resolve();
    await Promise.resolve();
    expect(t.start).not.toHaveBeenCalled();
    if (action === 'mute') {
      t.audio.start();
      expect(t.context.resume).toHaveBeenCalledOnce();
    }
  });

  it('reports denial, retries, and stops on hide before restoring one loop', async () => {
    const t = setup();
    t.audio.toggle();
    expect(t.report).toHaveBeenLastCalledWith('pending');
    t.resumes[0]!.reject();
    await vi.waitFor(() => expect(t.report).toHaveBeenLastCalledWith('unavailable'));
    expect(t.restoreHint).toHaveBeenCalledOnce();
    t.audio.toggle();
    t.resumes[1]!.resolve();
    await Promise.resolve();
    expect(t.report).toHaveBeenLastCalledWith('on');
    t.audio.setVisible(false);
    expect(t.stop).toHaveBeenCalledOnce();
    t.audio.setVisible(true);
    t.audio.setVisible(true);
    t.resumes[2]!.resolve();
    await Promise.resolve();
    expect(t.start).toHaveBeenCalledTimes(2);
    expect(t.createContext).toHaveBeenCalledOnce();
    expect(t.score).toHaveBeenCalledOnce();
    t.audio.destroy();
    expect(t.stop).toHaveBeenCalledTimes(2);
    expect(t.context.close).toHaveBeenCalledOnce();
  });

  it('times out a stuck resume, ignores its late completion, and lets a retry play', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.audio.toggle();
      expect(t.report).toHaveBeenLastCalledWith('pending');
      await vi.advanceTimersByTimeAsync(5000);
      expect(t.report).toHaveBeenLastCalledWith('unavailable');
      expect(t.restoreHint).toHaveBeenCalledOnce();
      t.audio.toggle();
      t.resumes[0]!.resolve();
      await Promise.resolve();
      expect(t.start).not.toHaveBeenCalled();
      t.resumes[1]!.resolve();
      await Promise.resolve();
      expect(t.start).toHaveBeenCalledOnce();
      expect(t.report).toHaveBeenLastCalledWith('on');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each(['mute', 'hide', 'dismiss', 'start', 'destroy'] as const)('clears the pending timeout on %s', action => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.audio.toggle();
      expect(vi.getTimerCount()).toBe(1);
      if (action === 'mute') t.audio.toggle();
      else if (action === 'hide') t.audio.setVisible(false);
      else t.audio[action]();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each(['interrupted', 'suspended'])('disconnects an active %s loop and makes it retryable', async state => {
    const t = setup();
    t.audio.toggle();
    t.resumes[0]!.resolve();
    await Promise.resolve();
    t.context.state = state;
    t.context.dispatchEvent(new Event('statechange'));
    expect(t.disconnect).toHaveBeenCalledOnce();
    expect(t.restoreHint).toHaveBeenCalledOnce();
    expect(t.report).toHaveBeenLastCalledWith('unavailable');
    t.audio.toggle();
    t.resumes[1]!.resolve();
    await Promise.resolve();
    expect(t.start).toHaveBeenCalledTimes(2);
  });

  it('retains the session through Start and resumes the handoff without a menu loop', async () => {
    const t = setup();
    t.audio.toggle();
    t.resumes[0]!.resolve();
    await Promise.resolve();
    t.audio.start();
    t.audio.dismiss();
    t.resumes[1]!.resolve();
    await Promise.resolve();
    expect(t.stop).toHaveBeenCalledOnce();
    expect(t.restoreHint).not.toHaveBeenCalled();
    t.audio.setVisible(false);
    expect(t.restoreHint).toHaveBeenCalledOnce();
    t.audio.setVisible(true);
    expect(t.hintPlayback).toHaveBeenCalledTimes(2);
    t.resumes[2]!.resolve();
    await Promise.resolve();
    expect(t.start).toHaveBeenCalledOnce();
    t.audio.destroy();
    expect(t.restoreHint).toHaveBeenCalledTimes(2);
  });

  it('restores the browser session type when playback is muted', () => {
    const t = setup();
    const session = { type: 'ambient' };
    const view = { navigator: { audioSession: session }, AudioContext: class { constructor() { return t.context; } } };
    const audio = browserEntryAudio(view as unknown as Window & typeof globalThis, t.report, true);
    audio.toggle();
    expect(session.type).toBe('playback');
    audio.toggle();
    expect(session.type).toBe('ambient');
  });

  it('renders finite samples with an audible signal in the real score', () => {
    const context = {
      createBuffer: (_channels: number, length: number) => {
        const samples = new Float32Array(length);
        return { getChannelData: () => samples };
      },
    } as unknown as AudioContext;
    const samples = prepareEntryScore(context).getChannelData(0);
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(samples.some(value => Math.abs(value) > 0.001)).toBe(true);
  });
});
