import { describe, expect, it } from 'vitest';
import { resolveViewport } from '../../src/film/core/viewport.ts';

describe('viewport transform', () => {
  it.each(['cover', 'letterbox'] as const)('maps the normalized centre to the stage centre in %s mode', (fit) => {
    const transform = resolveViewport({ frameWidth: 1920, frameHeight: 1080, stageWidth: 1000, stageHeight: 1000, dpr: 2, fit });
    expect(transform.x + transform.width / 2).toBeCloseTo(500);
    expect(transform.y + transform.height / 2).toBeCloseTo(500);
    expect(transform.drawableWidth).toBe(2000);
    expect(transform.drawableHeight).toBe(2000);
  });

  it('rejects non-finite and non-positive dimensions', () => {
    expect(() => resolveViewport({ frameWidth: 0, frameHeight: 1, stageWidth: 1, stageHeight: 1, dpr: 1, fit: 'cover' })).toThrow();
    expect(() => resolveViewport({ frameWidth: 1, frameHeight: 1, stageWidth: Infinity, stageHeight: 1, dpr: 1, fit: 'cover' })).toThrow();
    expect(() => resolveViewport({ frameWidth: Number.MAX_VALUE, frameHeight: 1, stageWidth: Number.MAX_VALUE, stageHeight: 1, dpr: Number.MAX_VALUE, fit: 'cover' })).toThrow();
  });
});
