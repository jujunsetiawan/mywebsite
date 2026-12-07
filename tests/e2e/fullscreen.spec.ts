import { expect, test } from '@playwright/test';

test('document fullscreen preserves progress and accepts native wheel scrolling', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Uses native desktop Chromium fullscreen');
  await page.goto('/en/');
  const stage = page.locator('[data-film-stage]');
  const toggle = page.locator('[data-chrome="fullscreen"]');
  const fullscreen = () => page.evaluate(() => document.fullscreenElement === document.documentElement);
  const progress = async () => Number(await stage.getAttribute('data-film-progress'));
  await page.locator('[data-entry-start]').click();
  await expect.poll(fullscreen).toBe(true);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(stage).toHaveAttribute('data-film-cause', 'resume');
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 700);
  await expect.poll(progress).toBeGreaterThan(0.01);
  await expect(stage).toHaveAttribute('data-film-settled', 'true');
  const beforeExit = await progress();
  // Headless keyboard events cannot reliably trigger the browser's own Esc action.
  await page.evaluate(() => document.exitFullscreen());
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(stage).toHaveAttribute('data-film-cause', 'resume');
  expect(await progress()).toBeCloseTo(beforeExit, 4);
  expect(await fullscreen()).toBe(false);
  await page.mouse.wheel(0, 500);
  await expect.poll(progress).toBeGreaterThan(beforeExit);
  await expect(stage).toHaveAttribute('data-film-settled', 'true');
  const beforeReentry = await progress();
  await toggle.click();
  await expect.poll(fullscreen).toBe(true);
  await expect(stage).toHaveAttribute('data-film-cause', 'resume');
  expect(await progress()).toBeCloseTo(beforeReentry, 4);
  await toggle.click();
  await expect.poll(fullscreen).toBe(false);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

for (const muted of [false, true]) {
  test(`Start ${muted ? 'muted' : 'with sound'} continues after fullscreen denial without retry`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium', 'Uses Chromium transient activation and Web Audio');
    await page.addInitScript(() => {
      const calls: string[] = [];
      Object.assign(window, { fullscreenCalls: calls });
      const resume = AudioContext.prototype.resume;
      AudioContext.prototype.resume = function () { calls.push('audio'); return resume.call(this); };
      HTMLElement.prototype.requestFullscreen = function () {
        calls.push(`${this.tagName}:${navigator.userActivation.isActive}`);
        return Promise.reject(new DOMException('Denied', 'NotAllowedError'));
      };
    });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/en/');
    const sound = page.locator('[data-entry-sound]');
    if (muted) {
      await sound.click();
      await sound.click();
      await expect(sound).toHaveAttribute('aria-pressed', 'false');
    }
    const calls = () => page.evaluate(() => (window as Window & { fullscreenCalls?: string[] }).fullscreenCalls!);
    expect((await calls()).filter(call => call.startsWith('HTML'))).toEqual([]);
    const beforeStart = (await calls()).length;
    await page.locator('[data-entry-start]').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toBeVisible();
    await expect(page.locator('[data-chrome="fullscreen"]')).toHaveAttribute('aria-pressed', 'false');
    await page.setViewportSize({ width: 1300, height: 800 });
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 500);
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(0.01);
    const startCalls = (await calls()).slice(beforeStart);
    expect(startCalls.filter(call => call !== 'audio')).toEqual(['HTML:true']);
    if (muted) expect(startCalls).toEqual(['HTML:true']);
    else expect(startCalls[0]).toBe('audio');
    expect(errors).toEqual([]);
  });
}

test('unsupported WebKit fits the visible viewport and omits the fullscreen control', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'Exercises the iPhone-style unsupported path');
  await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  await expect(page.locator('html')).toHaveAttribute('data-fit', 'screen');
  await expect(page.locator('[data-chrome="fullscreen"]')).toHaveCount(0);
  // Compact portrait keeps the same dynamic letterbox instead of the generic 40px override.
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.locator('.film-bar--top')).toHaveCSS('height', '80px');
  await expect(page.locator('[data-film-stage]')).toHaveCSS('height', '640px');
  await page.locator('[data-hold-trigger="menu"]').click();
  await expect(page.locator('[data-menu-controls]')).toBeVisible();
  await expect(page.locator('[data-menu-controls] [data-chrome="fullscreen"]')).toHaveCount(0);
});
