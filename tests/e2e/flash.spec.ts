import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import ts from 'typescript';

// Exercise the real film modules over the legacy placeholder renderer.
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

async function useFilmFixture(page: Page) {
  await page.addInitScript(() => {
    (window as any).__flashGrants = [];
    (window as any).__flashFills = [];
    (window as any).__fillStyles = [];
    window.addEventListener('flashGranted', event => {
      const detail = (event as CustomEvent).detail;
      (window as any).__flashGrants.push({ cueId: detail.cueId, at: detail.at, seen: performance.now() });
    });
    const isFlashColor = (style: unknown) => {
      const compact = String(style).toLowerCase().replaceAll(' ', '');
      return compact === '#f4f1e8' || compact === 'rgb(244,241,232)';
    };
    const original = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      if (!(window as any).__fillStyles.includes(String(this.fillStyle))) (window as any).__fillStyles.push(String(this.fillStyle));
      if (isFlashColor(this.fillStyle)) (window as any).__flashFills.push({ at: performance.now(), args });
      original.apply(this, args);
    };
  });
  await page.route('**/_astro/index.astro*js', route => route.fulfill({ contentType: 'text/javascript', body: `
    import { mountIsland } from '/__film/island.ts';
    const stage = document.querySelector('[data-film-stage]');
    stage.dataset.flashPolicy = JSON.stringify({ pulseMs: 1000 });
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

const grants = (page: Page) => page.evaluate(() => (window as any).__flashGrants as { cueId: string; at: number; seen: number }[]);
const fills = (page: Page) => page.evaluate(() => (window as any).__flashFills.length as number);
const clear = (page: Page) => page.evaluate(() => { (window as any).__flashGrants = []; (window as any).__flashFills = []; });

async function start(page: Page) {
  await page.goto('/en/');
  await page.bringToFront();
  await page.locator('[data-entry-start]').click();
}

test('grants lightning on arrival and paints it through the limiter', async ({ page }) => {
  await useFilmFixture(page);
  await start(page);
  await expect.poll(() => grants(page).then(list => list.length)).toBeGreaterThan(0);
  const first = (await grants(page))[0]!;
  expect(first.cueId).toBe('lightning');
  await expect.poll(() => fills(page), { timeout: 10_000 }).toBeGreaterThan(0);
});

test('grants nothing under reduced motion', async ({ page }) => {
  await useFilmFixture(page);
  await start(page);
  await page.evaluate(() => (window as any).__filmTestStore.setMotion('reduced'));
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  await clear(page);
  await page.evaluate(() => (window as any).__filmTestStore.seek('III.1'));
  await page.waitForTimeout(400);
  expect(await grants(page)).toEqual([]);
  expect(await fills(page)).toBe(0);
});

test('exposes the configured flash policy from the site config', async ({ page }) => {
  const { flash } = JSON.parse(await readFile(resolve('config/site.development.json'), 'utf8'));
  await page.goto('/en/');
  const raw = await page.locator('[data-film-stage]').getAttribute('data-flash-policy');
  expect(JSON.parse(raw!)).toEqual(flash);
});

test('blinks intrusion copy in the DOM without painting new pixels', async ({ page }) => {
  await useFilmFixture(page);
  await start(page);
  await expect.poll(() => fills(page), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.evaluate(() => (window as any).__filmTestStore.seek('III.1'));
  await expect(page.locator('.terminal-screen')).toHaveAttribute('data-flash', 'intrusion-blink');
  await expect.poll(() => page.locator('.terminal-screen').evaluate(el => getComputedStyle(el).color))
    .toBe('rgb(244, 241, 232)');
  // Let the initial lightning pulse expire before isolating the intrusion cue.
  await page.waitForTimeout(2000);
  await clear(page);
  await page.waitForTimeout(300);
  expect(await fills(page)).toBe(0);
  await page.evaluate(() => (window as any).__filmTestStore.seek('I.1'));
  await expect(page.locator('.terminal-screen')).not.toHaveAttribute('data-flash', 'intrusion-blink');
});

test('keeps every granted pulse at least 500ms apart while beacons run', async ({ page }) => {
  await useFilmFixture(page);
  await start(page);
  await page.evaluate(() => (window as any).__filmTestStore.seek('IV.1'));
  await clear(page);
  await page.waitForTimeout(1700);
  const list = await grants(page);
  expect(list.length).toBeGreaterThanOrEqual(2);
  for (let i = 1; i < list.length; i++) expect(list[i]!.at - list[i - 1]!.at).toBeGreaterThanOrEqual(500);
  expect(list.every(grant => grant.cueId === 'beacons')).toBe(true);
});

test('holds two grants per second and one grant per draw across a ten-second scrub', async ({ page }) => {
  test.setTimeout(60_000);
  await useFilmFixture(page);
  await start(page);
  await expect.poll(() => grants(page).then(list => list.length)).toBeGreaterThan(0);
  const order = ['II.1', 'III.1', 'IV.1', 'V.1', 'offer', 'IV.1', 'I.1'];
  const began = Date.now();
  for (let i = 0; Date.now() - began < 10_000; i++) {
    await page.evaluate(beat => (window as any).__filmTestStore.seek(beat), order[i % order.length]);
    await page.waitForTimeout(150);
  }
  const list = await grants(page);
  for (const [index, grant] of list.entries()) {
    const inWindow = list.slice(0, index + 1).filter(item => item.at > grant.at - 1000).length;
    expect(inWindow, `grants within one second up to ${grant.at}`).toBeLessThanOrEqual(2);
  }
  const drawn = await page.evaluate(() => (window as any).__flashFills as { at: number }[]);
  for (const fill of drawn) {
    expect(list.some(grant => fill.at >= grant.seen && fill.at - grant.seen <= 1_100), `fill at ${fill.at}`).toBe(true);
  }
});
