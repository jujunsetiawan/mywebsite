import { expect, test } from '@playwright/test';

for (const lang of ['id', 'en'] as const) {
  test(`/${lang}/ offers an accessible entry before drawing and starts at boot`, async ({ page }) => {
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.fillRect;
      (window as any).filmDraws = 0;
      (window as any).storageWrites = 0;
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (...args) { (window as any).storageWrites++; return setItem.apply(this, args); };
      CanvasRenderingContext2D.prototype.fillRect = function (...args) {
        (window as any).filmDraws++;
        return original.apply(this, args);
      };
    });
    await page.goto(`/${lang}/`);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeFocused();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('header')).toHaveAttribute('inert', '');
    await expect(page.locator('[data-offer-presentation]')).toHaveAttribute('inert', '');
    await expect(dialog).toContainText(lang === 'id' ? 'Malam ini, kamu adalah Jun.' : 'Tonight, you are Jun.');
    expect(await page.evaluate(() => (window as any).filmDraws)).toBe(0);
    expect(requests.some(url => /\/media\/|\/frames\/|beat-map\.json|asset-manifest/.test(url))).toBe(false);
    await dialog.getByRole('button').click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('header')).not.toHaveAttribute('inert');
    await expect(page.locator('[data-offer-presentation]')).not.toHaveAttribute('inert');
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-cause', 'boot');
    await expect(page.locator('[data-act-one]')).toBeFocused();
    await expect.poll(() => page.evaluate(() => (window as any).filmDraws)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).storageWrites)).toBe(0);
  });

  test(`/${lang}/ boot cancels a pending scroll chase`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.evaluate(() => window.scrollTo(0, 1200));
    await page.locator('[data-entry-start]').click();
    await page.waitForTimeout(250);
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0');
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-cause', 'boot');
  });

  test(`/${lang}/ skip and contact seek to their destinations`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-entry-skip]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0.75');
    await expect(page.locator('[data-act-five]')).toBeFocused();
    await expect(page.locator('header')).not.toHaveAttribute('inert');
    const scrollError = (progress: number) => page.evaluate((p) => {
      const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
      const start = window.scrollY + spacer.getBoundingClientRect().top;
      return Math.abs(window.scrollY - (start + (spacer.offsetHeight - innerHeight) * p));
    }, progress);
    expect(await scrollError(0.75)).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-film-entry]')).not.toHaveAttribute('aria-modal');
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-contact]').click();
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0.875');
    await expect(page.locator('[data-offer-heading]')).toBeFocused();
    await expect(page.locator('header')).not.toHaveAttribute('inert');
    expect(await scrollError(0.875)).toBeLessThanOrEqual(1);
  });

  test(`/${lang}/ offer presents the usable contact section until leaving the beat`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-contact]').click();
    const stage = page.locator('[data-film-stage]');
    const heading = page.locator('[data-offer-heading]');
    await expect(stage).toHaveAttribute('data-film-progress', '0.875');
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    const field = page.locator('#contact-name');
    await field.fill('Jun');
    await expect(field).toHaveValue('Jun');
    await expect(page.locator('#contact-form')).toHaveCount(1);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'auto' }));
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeLessThan(0.875);
    await expect(page.locator('[data-offer-presentation]')).not.toHaveAttribute('data-active');
    await expect(heading).not.toBeInViewport();
  });

  test(`/${lang}/ modified entry clicks are left to the browser`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    for (const selector of ['[data-entry-skip]', '[data-entry-contact]']) {
      for (const options of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
        const intercepted = await page.locator(selector).evaluate((link, modifiers) => {
          let prevented = false;
          const observer = (event: Event) => { prevented = event.defaultPrevented; event.preventDefault(); };
          document.addEventListener('click', observer, { once: true });
          link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...modifiers }));
          return prevented;
        }, options);
        expect(intercepted).toBe(false);
        await expect(page.locator('[data-film-entry]')).toBeVisible();
      }
    }
  });

  test(`/${lang}/ entry controls use pill and caps styles`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const button = page.locator('[data-entry-start]');
    const radius = await button.evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius));
    const height = (await button.boundingBox())!.height;
    expect(radius).toBeGreaterThanOrEqual(height / 2);
    await expect(page.locator('[data-entry-skip]')).toHaveCSS('text-transform', 'uppercase');
  });

  test(`/${lang}/ skipping does not write browser storage`, async ({ page }) => {
    await page.addInitScript(() => {
      const writes: string[] = [];
      (window as any).storageMutations = writes;
      for (const method of ['setItem', 'removeItem', 'clear'] as const) {
        const original = Storage.prototype[method] as (...args: string[]) => void;
        (Storage.prototype as any)[method] = function (...args: string[]) {
          writes.push(method);
          return original.apply(this, args);
        };
      }
    });
    await page.goto(`/${lang}/`);
    await page.evaluate(() => {
      localStorage.setItem('existing', 'local');
      sessionStorage.setItem('existing', 'session');
      (window as any).storageMutations.length = 0;
    });
    await page.locator('[data-entry-skip]').click();
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0.75');
    const storage = await page.evaluate(() => ({
      local: { ...localStorage }, session: { ...sessionStorage }, writes: (window as any).storageMutations,
    }));
    expect(storage).toEqual({ local: { existing: 'local' }, session: { existing: 'session' }, writes: [] });
    await page.reload();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } })))
      .toEqual({ local: { existing: 'local' }, session: { existing: 'session' } });
  });

  test(`/${lang}/ keyboard entry order and hit areas`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    const dialog = page.getByRole('dialog');
    for (const selector of ['#entry-title', '[data-entry-start]', '[data-entry-skip]', '[data-entry-contact]']) {
      await page.keyboard.press('Tab');
      const item = dialog.locator(selector);
      await expect(item).toBeFocused();
      if (selector !== '#entry-title') {
        const box = await item.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        await expect(item).toBeInViewport();
        expect(await item.evaluate(el => getComputedStyle(el).outlineWidth)).toBe('2px');
        expect(await item.evaluate(el => getComputedStyle(el).boxShadow)).not.toBe('none');
      }
    }
  });

  test(`/${lang}/ keyboard entry wraps when contact is unavailable`, async ({ page }) => {
    await page.route(`**/${lang}/`, async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/<a class="t-ui-caps" href="#hubungi" data-entry-contact[^>]*>.*?<\/a>/, '');
      await route.fulfill({ response, body });
    });
    await page.goto(`/${lang}/`);
    await expect(page.locator('[data-entry-contact]')).toHaveCount(0);
    for (const selector of ['#entry-title', '[data-entry-start]', '[data-entry-skip]', '#entry-title']) {
      await page.keyboard.press('Tab');
      await expect(page.locator(selector)).toBeFocused();
    }
  });

  test(`/${lang}/ native fallback links remain usable without JavaScript`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`/${lang}/`);
    await expect(page.locator('[data-entry-start]')).toBeHidden();
    await expect(page.locator('[data-film-entry]')).not.toHaveAttribute('aria-modal');
    await expect(page.locator('header')).not.toHaveAttribute('inert');
    await expect(page.locator('[data-act-five]')).toHaveClass(/visually-hidden/);
    await page.locator('[data-entry-skip]').click();
    await expect(page).toHaveURL(/#film-ending$/);
    await expect(page.locator('#film-ending')).toBeInViewport();
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-contact]').click();
    await expect(page).toHaveURL(/#hubungi$/);
    await expect(page.locator('#hubungi-heading')).toBeInViewport();
    await context.close();
  });

  test(`/${lang}/ invalid film data retains native links`, async ({ page }) => {
    await page.route(`**/${lang}/`, async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/data-beat-map="[^"]*"/, 'data-beat-map="invalid"');
      await route.fulfill({ response, body });
    });
    await page.goto(`/${lang}/`);
    await expect(page.locator('[data-entry-start]')).toBeHidden();
    await expect(page.locator('[data-film-entry]')).not.toHaveAttribute('aria-modal');
    await expect(page.locator('header')).not.toHaveAttribute('inert');
    await page.locator('[data-entry-skip]').click();
    await expect(page).toHaveURL(/#film-ending$/);
    await expect(page.locator('#film-ending')).toBeInViewport();
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-contact]').click();
    await expect(page).toHaveURL(/#hubungi$/);
    await expect(page.locator('#hubungi-heading')).toBeInViewport();
  });

  for (const beatId of ['offer', 'I.1']) {
    test(`/${lang}/ initialized timeline with ${beatId} as its only beat falls back to the Skip anchor`, async ({ page }) => {
      await page.route(`**/${lang}/`, async route => {
        const response = await route.fetch();
        const map = JSON.stringify({ beats: [{ id: beatId, scrollWeight: 1, shotIds: ['act-one'], start: 0, end: 1 }] })
          .replaceAll('"', '&quot;');
        const body = (await response.text()).replace(/data-beat-map="[^"]*"/, `data-beat-map="${map}"`);
        await route.fulfill({ response, body });
      });
      await page.goto(`/${lang}/`);
      await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-state', 'ready');
      await expect(page.locator('[data-film-entry]')).toHaveAttribute('data-active', '');
      await page.locator('[data-entry-skip]').click();
      await expect(page).toHaveURL(/#film-ending$/);
      await expect(page.locator('[data-film-entry]')).toBeHidden();
      await expect(page.locator('header')).not.toHaveAttribute('inert');
      await expect(page.locator('#film-ending')).toBeInViewport();
      await expect(page.locator('[data-film-stage]')).not.toHaveAttribute('data-activated');
    });
  }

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
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-film-cause', 'boot');
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' }));
    await expect(stage).toHaveAttribute('data-film-settled', 'true');
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBe(1);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth)).toBe('none');
  });

  test(`/${lang}/ reports native wheel input for the film playhead`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    await page.mouse.wheel(0, 500);
    await expect(stage).toHaveAttribute('data-film-source', 'wheel');
  });

  test(`/${lang}/ preserves playhead progress through viewport resize`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const spacer = page.locator('[data-film-spacer]');
    await expect(stage).toHaveAttribute('data-film-cause', 'boot');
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
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-film-cause', 'boot');
    const before = await page.evaluate(() => window.scrollY);
    await stage.evaluate(element => element.dispatchEvent(new CustomEvent('filmseek', { detail: 'offer' })));
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeCloseTo(0.875, 5);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(before);
  });
}
