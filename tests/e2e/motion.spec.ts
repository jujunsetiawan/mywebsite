import { expect } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { createHash } from 'node:crypto';

test('follows live OS changes without writing, then honors the explicit choice across reloads', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
      document.documentElement.dataset.testOsMotion = event.matches ? 'reduced' : 'full';
    });
  });
  await page.goto('/en/');
  const root = page.locator('html');
  const entry = page.locator('[data-entry-motion]');
  const chrome = page.locator('[data-chrome="motion"]');
  await expect(entry).toHaveText('Motion: reduced');
  await expect(entry).toHaveAttribute('aria-pressed', 'true');
  await expect(entry).toHaveCSS('text-decoration-line', 'underline');
  const backdrop = page.locator('[data-entry-scene]');
  const animationCount = () => backdrop.evaluate(el => el.getAnimations({ subtree: true }).length);
  expect(await animationCount()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(entry).toHaveText('Motion: full');
  await expect.poll(animationCount).toBeGreaterThan(0);
  await expect(chrome).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({});
  await entry.click();
  await expect(root).toHaveAttribute('data-motion', 'reduced');
  await expect(chrome).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({ 'film.motion.v1': 'reduced' });
  await page.reload();
  await expect(entry).toHaveText('Motion: reduced');
  await page.locator('[data-entry-start]').click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(root).toHaveAttribute('data-test-os-motion', 'reduced');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(root).toHaveAttribute('data-test-os-motion', 'full');
  await expect(chrome).toHaveText('Motion: reduced');
  await chrome.click();
  await expect(root).toHaveAttribute('data-motion', 'full');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(chrome).toHaveText('Motion: full');
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({ 'film.motion.v1': 'full' });
});

test('keeps an explicit choice when storage access is denied', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('denied'); } }));
  await page.goto('/id/');
  const entry = page.locator('[data-entry-motion]');
  await expect(entry).toHaveText('Gerak: dikurangi');
  await entry.click();
  await expect(entry).toHaveText('Gerak: penuh');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('[data-entry-start]').click();
  await expect(page.locator('[data-chrome="motion"]')).toHaveText('Gerak: penuh');
});

for (const [saved, os, expected] of [
  ['reduced', 'no-preference', 'reduced'],
  ['full', 'reduce', 'full'],
  [null, 'reduce', 'reduced'],
  ['auto', 'reduce', 'reduced'],
] as const) {
  test(`sets motion and tier before the body with the island blocked (saved=${saved})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: os });
    await page.route('**/_astro/*.js', route => route.abort());
    await page.addInitScript(value => {
      if (value !== null) localStorage.setItem('film.motion.v1', value);
    }, saved);
    // A parser-blocking read at the end of head cannot see a body or deferred boot.
    const probe = `if(!document.body){const d=document.documentElement.dataset;d.testHead=d.motion+'/'+d.tier}`;
    const hash = `'sha256-${createHash('sha256').update(probe).digest('base64')}'`;
    await page.route('**/id/', async route => {
      const response = await route.fetch();
      const headers = response.headers();
      const policy = headers['content-security-policy']!;
      headers['content-security-policy'] = policy.replace(/\bscript-src ([^;]+)/, `$& ${hash}`);
      const body = (await response.text()).replace('</head>', `<script>${probe}</script></head>`);
      await route.fulfill({ response, headers, body });
    });
    await page.goto('/id/');
    await expect(page.locator('html')).toHaveAttribute('data-test-head', `${expected}/cinematic`);
    await expect(page.locator('[data-film-stage]')).not.toHaveAttribute('data-film-state');
    await expect(page.locator('[data-entry-motion]')).toBeHidden();
  });
}

test('defaults to full and keeps the compact Menu usable if media queries throw', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => { window.matchMedia = () => { throw new Error('unavailable'); }; });
  await page.goto('/en/');
  const entry = page.locator('[data-entry-motion]');
  await expect(entry).toBeVisible();
  await expect(entry).toHaveText('Motion: full');
  await entry.click();
  await expect(entry).toHaveText('Motion: reduced');
  await page.locator('[data-entry-start]').click();
  await page.locator('[data-hold-trigger="menu"]').click();
  const motion = page.locator('[data-menu-controls] [data-chrome="motion"]');
  await expect(motion).toBeVisible();
  await motion.click();
  await expect(motion).toHaveText('Motion: full');
});

test('follows legacy OS change events after entry and moves chrome on resize', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const native = window.matchMedia.bind(window);
    window.matchMedia = query => {
      const media = native(query);
      return {
        get matches() { return media.matches; },
        addListener: media.addEventListener.bind(media, 'change'),
        removeListener: media.removeEventListener.bind(media, 'change'),
      } as MediaQueryList;
    };
  });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  const motion = page.locator('[data-chrome="motion"]');
  await expect(motion).toHaveText('Motion: full');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(motion).toHaveText('Motion: reduced');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(motion).toHaveText('Motion: full');
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({});
  const writes = await page.locator('[data-film-stage]').evaluate(stage => {
    const observer = new MutationObserver(() => {});
    observer.observe(document.documentElement, { attributeFilter: ['data-motion'] });
    for (const button of document.querySelectorAll('[data-i18n-motion]')) {
      observer.observe(button, { attributeFilter: ['aria-pressed'], childList: true });
    }
    stage.dispatchEvent(new CustomEvent('filmseek', { detail: 'II.1' }));
    const records = observer.takeRecords();
    observer.disconnect();
    return records.length;
  });
  await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-cause', 'seek');
  expect(writes).toBe(0);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.locator('[data-hold-trigger="menu"]').click();
  await expect(page.locator('[data-menu-controls] [data-chrome="motion"]')).toBeVisible();
});

test('keeps Entry and the motion toggle usable when initial copy is null', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/en/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(<script[^>]+id="film-copy"[^>]*>)[\s\S]*?(<\/script>)/, '$1null$2');
    await route.fulfill({ response, body });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/en/');
  await expect(page.locator('[data-entry-motion]')).toBeVisible();
  await page.locator('[data-entry-motion]').click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  await page.locator('[data-entry-start]').click();
  expect(errors).toEqual([]);
});
