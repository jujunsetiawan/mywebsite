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

  test(`/${lang}/ reports native wheel input for the film playhead`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const stage = page.locator('[data-film-stage]');
    await page.mouse.wheel(0, 500);
    await expect(stage).toHaveAttribute('data-film-source', 'wheel');
  });

  test(`/${lang}/ preserves playhead progress through viewport resize`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const stage = page.locator('[data-film-stage]');
    const spacer = page.locator('[data-film-spacer]');
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    const mountSpacerHeight = await spacer.evaluate((element) => (element as HTMLElement).style.height);
    await page.evaluate(() => {
      const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
      const start = window.scrollY + spacer.getBoundingClientRect().top;
      window.scrollTo({ top: start + (spacer.offsetHeight - window.innerHeight) / 2, behavior: 'auto' });
    });
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(0.45);
    await expect(stage).toHaveAttribute('data-film-settled', 'true');
    const before = Number(await stage.getAttribute('data-film-progress'));
    await page.setViewportSize({ width: 1200, height: 700 });
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeCloseTo(before, 3);
    await expect.poll(() => spacer.evaluate((element) => (element as HTMLElement).style.height)).toBe(mountSpacerHeight);
    await expect.poll(() => stage.locator('canvas').evaluate((canvas) => {
      const element = canvas as HTMLCanvasElement;
      return element.width === element.clientWidth * window.devicePixelRatio
        && element.height === element.clientHeight * window.devicePixelRatio;
    })).toBe(true);
  });

  test(`/${lang}/ mounts local canvas imagery and exposes the act outline`, async ({ page }) => {
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(`/${lang}/`);

    await expect(page.locator('[data-film-stage] canvas')).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
    const headings = page.locator('h2.visually-hidden[tabindex="-1"]');
    await expect(headings).toHaveCount(6);
    await expect(headings).toContainText(lang === 'id'
      ? ['Babak I dari 5: Mulai', 'Babak II dari 5: Sendiri', 'Babak III dari 5: Tegang', 'Babak IV dari 5: Berhasil', 'Babak V dari 5: Akhir', 'Offer']
      : ['Act I of 5: Start', 'Act II of 5: Alone', 'Act III of 5: Tense', 'Act IV of 5: Success', 'Act V of 5: Ending', 'Offer']);
    expect(requests.some(url => /\/frames\//.test(url))).toBe(false);
  });

  test(`/${lang}/ seeks known beats with native auto-scroll`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    const before = await page.evaluate(() => window.scrollY);
    await stage.evaluate(element => element.dispatchEvent(new CustomEvent('filmseek', { detail: 'offer' })));
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeCloseTo(0.875, 5);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(before);
  });
}
