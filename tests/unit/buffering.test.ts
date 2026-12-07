import { expect, it, vi } from 'vitest';
import * as playhead from '../../src/film/core/playhead.ts';

it('expires once per blocked beat and gives recovered or retargeted work a fresh deadline', () => {
  const expired = vi.fn();
  const deadline = playhead.createBufferDeadline(undefined, expired);
  deadline.block('one', 100);
  deadline.block('one', 4099);
  expect(expired).not.toHaveBeenCalled();
  deadline.block('one', 4100);
  deadline.block('one', 4200);
  expect(expired.mock.calls).toEqual([['one']]);
  deadline.block('two', 4300);
  deadline.clear(); // readiness, seek, variant or lifecycle invalidation
  deadline.block('two', 8000);
  deadline.block('two', 8300); // Would expire now if the original deadline survived clear().
  expect(expired).toHaveBeenCalledOnce();
  deadline.block('three', 12000);
  deadline.block('three', 15999);
  expect(expired).toHaveBeenCalledOnce();
  deadline.block('three', 16000);
  expect(expired.mock.calls).toEqual([['one'], ['three']]);
});

it('uses a configured deadline instead of the four-second default', () => {
  const expired = vi.fn();
  const deadline = playhead.createBufferDeadline(250, expired);
  deadline.block('one', 100);
  deadline.block('one', 349);
  expect(expired).not.toHaveBeenCalled();
  deadline.block('one', 350);
  expect(expired).toHaveBeenCalledExactlyOnceWith('one');
});
