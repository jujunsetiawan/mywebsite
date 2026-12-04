export type FitMode = 'cover' | 'letterbox';
import type { Aspect, Quad } from './manifest-types.ts';

export const stageAspect = (width: number, height: number): Aspect => height > width ? '9x16' : '16x9';
export const aspectRatio = (aspect: Aspect): number => aspect === '9x16' ? 9 / 16 : 16 / 9;

export interface ViewportInput {
  frameWidth: number;
  frameHeight: number;
  stageWidth: number;
  stageHeight: number;
  dpr: number;
  fit: FitMode;
}

/** Project a rectangular HTML element onto a normalized picture quad, in CSS pixels. */
export function monitorMatrix(quad: Quad, viewport: ViewportTransform, width: number, height: number): number[] | null {
  if (!(width > 0 && height > 0)) return null;
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad.map(([x, y]) => [viewport.x + x * viewport.width, viewport.y + y * viewport.height]) as Quad;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-10) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  const result = [(x1 - x0 + g * x1) / width, (y1 - y0 + g * y1) / width, 0, g / width,
    (x3 - x0 + h * x3) / height, (y3 - y0 + h * y3) / height, 0, h / height,
    0, 0, 1, 0, x0, y0, 0, 1];
  return result.every(Number.isFinite) ? result : null;
}

export interface ViewportTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  drawableWidth: number;
  drawableHeight: number;
}

export function resolveViewport(input: ViewportInput): ViewportTransform {
  for (const value of [input.frameWidth, input.frameHeight, input.stageWidth, input.stageHeight, input.dpr]) {
    if (!Number.isFinite(value) || value <= 0) throw new Error('Viewport dimensions must be finite and positive');
  }
  const scale = input.fit === 'cover'
    ? Math.max(input.stageWidth / input.frameWidth, input.stageHeight / input.frameHeight)
    : Math.min(input.stageWidth / input.frameWidth, input.stageHeight / input.frameHeight);
  const width = input.frameWidth * scale;
  const height = input.frameHeight * scale;
  const drawableWidth = input.stageWidth * input.dpr;
  const drawableHeight = input.stageHeight * input.dpr;
  if (![width, height, drawableWidth, drawableHeight].every(Number.isFinite)) {
    throw new Error('Viewport geometry must be finite');
  }
  return {
    x: (input.stageWidth - width) / 2,
    y: (input.stageHeight - height) / 2,
    width,
    height,
    drawableWidth,
    drawableHeight,
  };
}
