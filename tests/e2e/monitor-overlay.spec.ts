import { expect } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { readFileSync } from 'node:fs';
const monitorFrames = JSON.parse(readFileSync('public/film-frames/act-three.json', 'utf8')) as { frames: number[][][] };

// Exercise the legacy-manifest compatibility path explicitly. Streaming media
// uses per-act /media metadata and has its own end-to-end coverage.
test.beforeEach(async ({ page }) => {
  await page.route(/\/(id|en)\/$/, async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/data-manifest="([^"]*)"/, (_match, encoded: string) => {
      const manifest = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
      const shots = manifest.shots.map(({ id, frameCount, authoringFps, monitorFrames, ambient }: any) => ({ id, frameCount, authoringFps, ...(monitorFrames ? { monitorFrames } : {}), ...(ambient ? { ambient } : {}) }));
      const legacy = { schemaVersion: 1, mediaVersion: 'placeholder-v1', assetTier: 'placeholder', shots };
      return `data-manifest="${JSON.stringify(legacy).replaceAll('"', '&quot;')}"`;
    });
    await route.fulfill({ response, body: html });
  });
});

for (const lang of ['id', 'en']) {
  test(`${lang}: monitor loads on demand, follows seeks and has an accessible mirror`, async ({ page }) => {
    let requests = 0;
    page.on('request', request => { if (request.url().includes('/film-frames/act-three.json')) requests++; });
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    expect(requests).toBe(0);
    const stage = page.locator('[data-film-stage]');
    const seek = async (beat: string) => stage.evaluate((element, id) => element.dispatchEvent(new CustomEvent('filmseek', { detail: id })), beat);
    await seek('III.1');
    const monitor = page.locator('.terminal-screen');
    await expect(monitor).toBeVisible();
    await expect(monitor).toHaveCSS('background-color', 'rgb(22, 11, 11)');
    expect(requests).toBe(1);
    await expect(monitor).toHaveAttribute('aria-hidden', 'true');
    const text = await monitor.textContent();
    const mirror = page.locator('[data-i18n="film.mirror.three"]');
    await expect(mirror).toHaveCount(1);
    await expect(mirror).toHaveText(text!);
    expect(await monitor.evaluate(el => getComputedStyle(el).userSelect)).toBe('text');
    expect(await monitor.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    })).toBe(text);
    const transform = await monitor.evaluate(el => getComputedStyle(el).transform);
    await seek('IV.1');
    await expect(monitor).toBeHidden();
    await seek('III.1');
    await expect(monitor).toBeVisible();
    expect(await monitor.evaluate(el => getComputedStyle(el).transform)).toBe(transform);
    expect(requests).toBe(1);
    const bounds = await monitor.boundingBox();
    const stageBounds = await stage.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(stageBounds!.x);
    expect(bounds!.y).toBeGreaterThanOrEqual(stageBounds!.y);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(stageBounds!.x + stageBounds!.width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(stageBounds!.y + stageBounds!.height);
  });
}

test('a late frame-data response cannot display a stale monitor', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let requested!: () => void;
  const started = new Promise<void>(resolve => { requested = resolve; });
  await page.route('**/film-frames/act-three.json', async route => {
    requested();
    await gate;
    await route.continue();
  });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  const seek = async (beat: string) => stage.evaluate((el, id) => el.dispatchEvent(new CustomEvent('filmseek', { detail: id })), beat);
  await seek('III.1');
  await started;
  await seek('IV.1');
  const response = page.waitForResponse('**/film-frames/act-three.json');
  release();
  await response;
  await expect(page.locator('.terminal-screen')).toBeHidden();
  await seek('III.1');
  await expect(page.locator('.terminal-screen')).toBeVisible();
});

for (const failure of ['http', 'invalid', 'degenerate', 'network'] as const) {
  test(`${failure} frame data hides the monitor and leaves seeking usable`, async ({ page }) => {
    await page.route('**/film-frames/act-three.json', async route => {
      if (failure === 'network') return route.abort();
      if (failure === 'http') return route.fulfill({ status: 503, body: 'unavailable' });
      const frames = failure === 'invalid' ? [] : Array.from({ length: 3 }, () => [[0, 0], [0, 0], [0, 0], [0, 0]]);
      await route.fulfill({ json: { frames } });
    });
    await page.goto('/en/');
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const seek = async (beat: string) => stage.evaluate((el, id) => el.dispatchEvent(new CustomEvent('filmseek', { detail: id })), beat);
    const completed = failure === 'network'
      ? page.waitForEvent('requestfailed', request => request.url().includes('/film-frames/act-three.json'))
      : page.waitForResponse('**/film-frames/act-three.json');
    await seek('III.1');
    await completed;
    await expect(page.locator('.terminal-screen')).toBeHidden();
    await seek('IV.1');
    await expect(stage).toHaveAttribute('data-film-progress', '0.625');
    await expect(stage.locator('canvas')).toBeVisible();
    await seek('III.1');
    await expect(page.locator('.terminal-screen')).toBeHidden();
  });
}

test('rotation preserves progress and projects the current frame into the letterboxed picture', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
  const monitor = page.locator('.terminal-screen');
  await expect(monitor).toBeVisible();
  const progress = await stage.getAttribute('data-film-progress');
  const check = async () => {
    const data = await monitor.evaluate(el => {
      const stage = el.parentElement!;
      const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      const corners = [[0, 0], [400, 0], [400, 225], [0, 225]].map(([x, y]) => {
        const p = new DOMPoint(x, y).matrixTransform(matrix);
        return [p.x / p.w, p.y / p.w];
      });
      return { corners, width: stage.clientWidth, height: stage.clientHeight };
    });
    const scale = Math.min(data.width / 16, data.height / 9);
    const picture = { x: (data.width - 16 * scale) / 2, y: (data.height - 9 * scale) / 2, width: 16 * scale, height: 9 * scale };
    const quad = monitorFrames.frames[0]!;
    data.corners.forEach(([x, y], i) => {
      expect(Math.abs(x! - (picture.x + quad[i]![0]! * picture.width))).toBeLessThan(1);
      expect(Math.abs(y! - (picture.y + quad[i]![1]! * picture.height))).toBeLessThan(1);
      expect(x!).toBeGreaterThanOrEqual(picture.x);
      expect(x!).toBeLessThanOrEqual(picture.x + picture.width);
      expect(y!).toBeGreaterThanOrEqual(picture.y);
      expect(y!).toBeLessThanOrEqual(picture.y + picture.height);
    });
  };
  await check();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(() => stage.getAttribute('data-film-cause')).toBe('resume');
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
  await check();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250); // scroll adapter debounces resize resumption by 120 ms
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
  await check();
});

test('scrolling through monitor frames and back restores the first frame placement', async ({ page }) => {
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  const seekFirst = () => stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
  await seekFirst();
  const monitor = page.locator('.terminal-screen');
  await expect(monitor).toBeVisible();
  const first = await monitor.evaluate(el => getComputedStyle(el).transform);
  await page.evaluate(() => {
    const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
    const start = scrollY + spacer.getBoundingClientRect().top;
    window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * 0.5);
  });
  await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(0.49);
  await expect.poll(() => monitor.evaluate(el => getComputedStyle(el).transform)).not.toBe(first);
  const point = await monitor.evaluate(el => {
    const parent = el.parentElement!;
    const p = new DOMPoint(0, 0).matrixTransform(new DOMMatrixReadOnly(getComputedStyle(el).transform));
    return { x: p.x / p.w, y: p.y / p.w, width: parent.clientWidth, height: parent.clientHeight };
  });
  const scale = Math.min(point.width / 16, point.height / 9);
  const progress = Number(await stage.getAttribute('data-film-progress'));
  const index = Math.floor(((progress - 3 / 8) / (2 / 8)) * monitorFrames.frames.length);
  const corner = monitorFrames.frames[index]![0]!;
  expect(Math.abs(point.x - ((point.width - 16 * scale) / 2 + corner[0]! * 16 * scale))).toBeLessThan(1);
  expect(Math.abs(point.y - ((point.height - 9 * scale) / 2 + corner[1]! * 9 * scale))).toBeLessThan(1);
  await seekFirst();
  await expect.poll(() => monitor.evaluate(el => getComputedStyle(el).transform)).toBe(first);
});
