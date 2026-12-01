import { expect, test } from '@playwright/test';

for (const lang of ['id', 'en'] as const) {
  test(`/${lang}/ renders the placeholder home with lang="${lang}"`, async ({ page }) => {
    const response = await page.goto(`/${lang}/`);
    expect(response?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Jujun Setiawan');
    await expect(page.locator('[data-beat-map]')).toHaveAttribute('data-film-state', 'ready');
    await expect(page.locator('[data-film-spacer]')).toHaveAttribute('aria-hidden', 'true');
  });

  test(`/${lang}/ uses native document scrolling for the film playhead`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' }));
    await expect(stage).toHaveAttribute('data-film-settled', 'true');
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBe(1);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth)).toBe('none');
  });

  test(`/${lang}/ preserves playhead progress through viewport resize`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const stage = page.locator('[data-film-stage]');
    const spacer = page.locator('[data-film-spacer]');
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    const mountSpacerHeight = await spacer.evaluate((element) => (element as HTMLElement).style.height);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight / 2, behavior: 'auto' }));
    await expect(stage).toHaveAttribute('data-film-settled', 'true');
    const before = Number(await stage.getAttribute('data-film-progress'));
    await page.setViewportSize({ width: 1200, height: 700 });
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeCloseTo(before, 3);
    await expect.poll(() => spacer.evaluate((element) => (element as HTMLElement).style.height)).toBe(mountSpacerHeight);
  });
}
