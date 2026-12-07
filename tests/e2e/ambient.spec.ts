import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
const monitorFrames = JSON.parse(readFileSync('public/film-frames/act-three.json', 'utf8')) as { frames: number[][][] };

// These assertions exercise the legacy placeholder renderer and its ambient loop.
test.beforeEach(async ({ page }) => {
  await page.route(/\/(id|en)\/$/, async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/data-manifest="([^"]*)"/, (_match, encoded: string) => {
      const manifest = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
      const shots = manifest.shots.map(({ id, frameCount, authoringFps, monitorFrames, ambient }: any) => ({ id, frameCount, authoringFps, ...(monitorFrames ? { monitorFrames } : {}), ...(ambient ? { ambient } : {}) }));
      return `data-manifest="${JSON.stringify({ schemaVersion: 1, mediaVersion: 'placeholder-v1', assetTier: 'placeholder', shots }).replaceAll('"', '&quot;')}"`;
    });
    await route.fulfill({ response, body: html });
  });
});

// Serve the real film modules, exposing the existing store only in this browser fixture.
async function useFilmFixture(page: Page, monitorLoop = false) {
  await page.route('**/_astro/index.astro*js', route => route.fulfill({ contentType: 'text/javascript', body: `
    import { mountIsland } from '/__film/island.ts';
    const stage = document.querySelector('[data-film-stage]');
    if (${monitorLoop}) {
      const manifest = JSON.parse(stage.dataset.manifest);
      manifest.shots.find(shot => shot.id === 'act-three').ambient = { id: 'test-grain', frameCount: 8, fps: 6, breathAmplitude: 0.04, breathFrequency: 0.3 };
      stage.dataset.manifest = JSON.stringify(manifest);
    }
    mountIsland(document);
  ` }));
  await page.route('**/__film/**/*.ts', async route => {
    const relative = new URL(route.request().url()).pathname.slice('/__film/'.length);
    let source = (await readFile(resolve('src/film', relative), 'utf8')).replaceAll('import.meta.env.DEV', 'false');
    if (relative === 'island.ts') {
      const needle = 'const store = createFilmStore(timeline, capability);';
      if (!source.includes(needle)) throw new Error('Film store fixture injection point missing');
      source = source.replace(needle, `${needle}\n    (window as any).__filmTestStore = store;`);
    }
    const body = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.route('**/content/caption-pages.ts', async route => {
    const source = await readFile(resolve('src/content/caption-pages.ts'), 'utf8');
    await route.fulfill({ contentType: 'text/javascript', body: ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText });
  });
}

test('reduced motion stays still at rest and while scrolling', async ({ page }) => {
  await useFilmFixture(page);
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  const canvas = stage.locator('canvas');
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL())).not.toBe('');
  await page.evaluate(() => (window as any).__filmTestStore.setMotion('reduced'));
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  await expect(canvas).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await page.waitForTimeout(100);
  const still = await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  // The placeholder paints its scroll-driven frame index at the top left.
  // Exclude that label when comparing the ambient grain across scroll positions.
  const ambientPixels = () => canvas.evaluate((el: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = el.width;
    copy.height = el.height;
    const context = copy.getContext('2d')!;
    context.drawImage(el, 0, 0);
    context.clearRect(0, 0, 64, 8);
    return copy.toDataURL();
  });
  const ambientStill = await ambientPixels();
  await page.waitForTimeout(300);
  expect(await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL())).toBe(still);
  for (const progress of [0.02, 0.04, 0.06]) {
    await page.evaluate(value => {
      const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
      window.scrollTo(0, scrollY + spacer.getBoundingClientRect().top + (spacer.offsetHeight - innerHeight) * value);
    }, progress);
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(progress - 0.005);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(canvas).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
    await expect.poll(ambientPixels).toBe(ambientStill);
    await page.waitForTimeout(300);
    expect(await ambientPixels()).toBe(ambientStill);
  }
  expect(await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL())).not.toBe(still);
});

test('idle grain changes without changing film progress', async ({ page }) => {
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  const canvas = stage.locator('canvas');
  await expect(canvas).toBeVisible();
  const progress = await stage.getAttribute('data-film-progress');
  const first = await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())).not.toBe(first);
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
});

test('hidden documents stop queued canvas paints and resume when visible', async ({ page }) => {
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.assign(window, { setTestHidden: (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); } });
    const original = CanvasRenderingContext2D.prototype.fillRect;
    Object.assign(window, { paintCount: 0 });
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      (window as unknown as { paintCount: number }).paintCount++;
      original.apply(this, args);
    };
  });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const count = () => page.evaluate(() => (window as unknown as { paintCount: number }).paintCount);
  await expect.poll(count).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { setTestHidden(value: boolean): void }).setTestHidden(true));
  const paused = await count();
  await page.waitForTimeout(300);
  expect(await count()).toBe(paused);
  await page.evaluate(() => (window as unknown as { setTestHidden(value: boolean): void }).setTestHidden(false));
  await expect.poll(count).toBeGreaterThan(paused);
});

test('overlapping hidden and off-viewport pauses resume only after both clear', async ({ page }) => {
  await page.addInitScript(() => {
    let hidden = false;
    let now = 0;
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.assign(window, { setTestHidden: (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); }, setFilmNow: (value: number) => { now = value; }, paintCount: 0 });
    const original = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      (window as any).paintCount++;
      original.apply(this, args);
    };
  });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  const canvas = stage.locator('canvas');
  const count = () => page.evaluate(() => (window as any).paintCount as number);
  await expect.poll(count).toBeGreaterThan(0);
  await page.evaluate(() => (window as any).setFilmNow(1000));
  await expect.poll(() => canvas.evaluate(el => getComputedStyle(el).transform)).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
  await stage.evaluate(el => { (el as HTMLElement).style.transform = 'translateY(-10000px)'; });
  await page.waitForTimeout(250);
  const offscreen = await count();
  await page.waitForTimeout(150);
  expect(await count()).toBe(offscreen);
  await page.evaluate(() => (window as any).setTestHidden(true));
  const paused = await count();
  const scale = await canvas.evaluate(el => getComputedStyle(el).transform);
  await page.evaluate(() => (window as any).setFilmNow(5000));
  await page.waitForTimeout(300);
  expect(await count()).toBe(paused);
  await page.evaluate(() => (window as any).setTestHidden(false));
  await page.waitForTimeout(250);
  expect(await count()).toBe(paused);
  await stage.evaluate(el => { (el as HTMLElement).style.transform = ''; });
  await expect.poll(count).toBeGreaterThan(paused);
  const resumed = await canvas.evaluate(el => getComputedStyle(el).transform);
  expect(resumed).toBe(scale);
});

test('monitor and canvas commit the same active breath on every animation frame', async ({ page }) => {
  await useFilmFixture(page, true);
  await page.addInitScript(([cornerX, cornerY]) => {
    const raf = window.requestAnimationFrame;
    (window as any).breathSamples = [];
    window.requestAnimationFrame = callback => raf.call(window, time => {
      callback(time);
      const stage = document.querySelector<HTMLElement>('[data-film-stage]');
      const canvas = stage?.querySelector('canvas');
      const monitor = stage?.querySelector<HTMLElement>('.terminal-screen');
      if (!stage || !canvas || !monitor || monitor.hidden) return;
      const scale = new DOMMatrixReadOnly(getComputedStyle(canvas).transform).a;
      const p = new DOMPoint(0, 0).matrixTransform(new DOMMatrixReadOnly(getComputedStyle(monitor).transform));
      const fit = Math.min(stage.clientWidth / 16, stage.clientHeight / 9);
      const x = (stage.clientWidth - 16 * fit) / 2 + cornerX! * 16 * fit;
      const y = (stage.clientHeight - 9 * fit) / 2 + cornerY! * 9 * fit;
      const expectedX = stage.clientWidth / 2 + (x - stage.clientWidth / 2) * scale;
      const expectedY = stage.clientHeight / 2 + (y - stage.clientHeight / 2) * scale;
      (window as any).breathSamples.push({ scale, error: Math.hypot(p.x / p.w - expectedX, p.y / p.w - expectedY) });
    });
  }, monitorFrames.frames[0]![0]!);
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  await page.locator('[data-film-stage]').evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
  await expect(page.locator('.terminal-screen')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).breathSamples.length)).toBeGreaterThan(12);
  await expect.poll(() => page.evaluate(() => {
    const scales = ((window as any).breathSamples as { scale: number }[]).map(sample => sample.scale);
    return Math.max(...scales) - Math.min(...scales);
  })).toBeGreaterThan(0.001);
  const samples = await page.evaluate(() => (window as any).breathSamples as { scale: number; error: number }[]);
  expect(Math.max(...samples.map(sample => sample.scale)) - Math.min(...samples.map(sample => sample.scale))).toBeGreaterThan(0.001);
  expect(Math.max(...samples.map(sample => sample.error))).toBeLessThan(0.1);
});
