export type FitMode = 'cover' | 'letterbox';

export interface ViewportInput {
  frameWidth: number;
  frameHeight: number;
  stageWidth: number;
  stageHeight: number;
  dpr: number;
  fit: FitMode;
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
