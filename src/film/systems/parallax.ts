import type { LiteLayer } from '../core/manifest-types.ts';
import type { ViewportTransform } from '../core/viewport.ts';

/** Time is the film clock in milliseconds, never wall time or scroll velocity. */
export function translateLayer(viewport: ViewportTransform, { depth, factor }: Pick<LiteLayer, 'depth' | 'factor'>,
  localT: number, time: number, coverEdges = false): ViewportTransform {
  const travel = 2 * Math.min(1, Math.max(0, localT)) - 1;
  const speed = (1 - depth) * factor;
  const breath = Math.sin(time * 0.001 * (0.65 + speed));
  const range = Math.min(viewport.width, viewport.height) * speed;
  // Reserve the maximum excursion symmetrically so the base never exposes an edge.
  const scale = coverEdges ? 1 + 2 * Math.max(0.026 * range / viewport.width, 0.009 * range / viewport.height) : 1;
  return { ...viewport, width: viewport.width * scale, height: viewport.height * scale,
    x: viewport.x - viewport.width * (scale - 1) / 2 + range * (0.022 * travel + 0.004 * breath),
    y: viewport.y - viewport.height * (scale - 1) / 2 + range * (0.006 * travel + 0.003 * breath) };
}
