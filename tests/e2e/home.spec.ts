import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { useLegacyFilm } from './legacy-film-fixture.ts';

test('keyboard tier choice keeps progress and resets on reload without resetting Motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/id/');
  await page.locator('[data-entry-motion]').click();
  await page.locator('[data-entry-tier="cinematic"]').click();
  await page.locator('[data-entry-start]').click();
  await showFilmMenu(page);
  const tier = page.locator('[data-chrome="tier"]');
  const stage = page.locator('[data-film-stage]');
  const before = await stage.getAttribute('data-film-progress');
  await tier.press('Space');
  await expect(tier).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-tier', 'lite');
  await expect(stage).toHaveAttribute('data-film-progress', before!);
  await tier.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-tier', 'lite');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
});

async function showFilmMenu(page: Page) {
  const trigger = page.locator('[data-hold-trigger="menu"]');
  if (await trigger.isVisible() && !(await page.locator('[data-hold-panel="menu"]').isVisible())) await trigger.click();
}

test('every act keeps the same visible and hidden story DOM in both tiers', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 560 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/media/**', route => route.fulfill({ status: 404 }));
  await page.goto('/id/');
  await page.locator('[data-entry-tier="cinematic"]').click();
  await page.locator('[data-entry-start]').click();
  await page.locator('[data-chrome="cc"]').click();
  const stage = page.locator('[data-film-stage]');
  const tier = page.getByRole('button', { name: 'Cinematic / Lite' });
  const snapshot = () => page.evaluate(() => Array.from(document.querySelectorAll(
    '.film-text, [data-act], [data-offer-presentation], [data-hold-panel], [data-hold-trigger], #contact-form, [data-film-chapter]',
  )).map(node => ({
    text: node.textContent, hidden: node.getAttribute('hidden'), ariaHidden: node.getAttribute('aria-hidden'),
    expanded: node.getAttribute('aria-expanded'), current: node.getAttribute('aria-current'),
    active: node.hasAttribute('data-active'), cue: node.classList.contains('caption-active'),
    visible: Boolean(node.getClientRects().length) && getComputedStyle(node).visibility !== 'hidden',
  })));
  for (const act of ['I', 'II', 'III', 'IV', 'V']) {
    await page.locator(`[data-film-chapter="${act}"]`).click();
    await expect(page.locator(`[data-film-chapter="${act}"]`)).toHaveAttribute('aria-current', 'true');
    const progress = await stage.getAttribute('data-film-progress');
    const cinematic = await snapshot();
    await tier.click();
    await expect(tier).toHaveAttribute('aria-pressed', 'true');
    await expect(stage).toHaveAttribute('data-film-progress', progress!);
    expect(await snapshot()).toEqual(cinematic);
    await tier.click();
  }
});

for (const lang of ['id', 'en'] as const) {
  test(`/${lang}/ full 4px focus halo is inside the expanded bar and scrollport`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 481 });
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    for (const item of await page.locator('[data-film-chrome] .film-scroll-controls :is(a, button)').all()) {
      await item.focus();
      const result = await item.evaluate(el => {
        const control = el.getBoundingClientRect();
        const scroll = el.closest('.film-scroll-controls')!.getBoundingClientRect();
        const bar = el.closest('.film-bar')!.getBoundingClientRect();
        const marker = getComputedStyle(el, '::after');
        const top = control.top + parseFloat(marker.top);
        const left = control.left + parseFloat(marker.left);
        const width = parseFloat(marker.width);
        const height = parseFloat(marker.height);
        return { content: marker.content, border: marker.borderTopWidth, color: marker.borderTopColor,
          shadow: marker.boxShadow, target: control.height, barHeight: bar.height,
          halo: { top: top - 4, left: left - 4, bottom: top + height + 4, right: left + width + 4 },
          clip: { top: Math.max(0, scroll.top, bar.top), left: Math.max(0, scroll.left),
            bottom: Math.min(innerHeight, scroll.bottom, bar.bottom), right: Math.min(innerWidth, scroll.right) } };
      });
      expect(result.target).toBeGreaterThanOrEqual(44);
      expect(result.barHeight).toBeCloseTo(48.1, 0);
      expect(result.content).toBe('""');
      expect(result.border).toBe('2px');
      expect(result.color).toBe('rgb(241, 235, 224)');
      expect(result.shadow).toBe('rgb(0, 0, 0) 0px 0px 0px 4px');
      expect(result.halo.left).toBeGreaterThanOrEqual(result.clip.left);
      expect(result.halo.right).toBeLessThanOrEqual(result.clip.right);
      expect(result.halo.top).toBeGreaterThanOrEqual(result.clip.top);
      expect(result.halo.bottom).toBeLessThanOrEqual(result.clip.bottom);
    }
  });
  test(`/${lang}/ active film bars use the specified clamp`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    for (const viewport of [{ width: 844, height: 390 }, { width: 390, height: 844 }, { width: 1440, height: 900 }, { width: 390, height: 180 }]) {
      await page.setViewportSize(viewport);
      const expected = Math.max(40, Math.min(96, viewport.height * 0.1));
      for (const bar of await page.locator('[data-film-chrome]').all()) {
        expect((await bar.boundingBox())!.height).toBeCloseTo(expected, 1);
      }
      expect(await page.locator('html').evaluate(el => parseFloat(getComputedStyle(el).scrollPaddingTop))).toBeCloseTo(expected, 1);
    }
  });
  test(`/${lang}/ active film keeps the privacy link accessible`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    await showFilmMenu(page);
    const privacy = page.getByRole('link', { name: lang === 'id' ? 'Privasi' : 'Privacy', exact: true });
    await expect(privacy).toBeVisible();
    await expect(privacy).toHaveAttribute('href', `/${lang}/privasi/`);
    await privacy.click();
    await expect(page).toHaveURL(new RegExp(`/${lang}/privasi/$`));
  });

  test(`/${lang}/ film initializes without an entry dialog`, async ({ page }) => {
    await page.route(`**/${lang}/`, async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace('data-film-entry', 'data-entry-absent');
      await route.fulfill({ response, body });
    });
    await page.goto(`/${lang}/`);
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-activated', '');
    await page.keyboard.press('End');
    await expect(stage).toHaveAttribute('data-film-progress', '0.875');
    await expect(page.locator('[data-offer-heading]')).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('Home');
    await expect(stage).toHaveAttribute('data-film-progress', '0');
  });

  test(`/${lang}/ short bars contain visible text and inset focus with 44px targets`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const expandedHit = await page.locator('[data-hold-trigger="menu"]').evaluate(el => {
      const box = el.getBoundingClientRect();
      const bar = el.closest('.film-bar')!.getBoundingClientRect();
      const hit = document.elementFromPoint((box.left + box.right) / 2, bar.bottom + 2);
      return hit === el || el.contains(hit);
    });
    expect(expandedHit).toBe(true);
    for (const item of await page.locator('[data-hold-trigger="menu"]').all()) {
      await item.focus();
      const geometry = await item.evaluate(el => {
        const r = el.getBoundingClientRect();
        const bar = el.closest('.film-bar')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const style = getComputedStyle(el, '::after');
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height,
          barTop: bar.top, barBottom: bar.bottom, bg: getComputedStyle(el.closest('.film-bar')!).backgroundColor,
          textTop: text.top, textBottom: text.bottom, name: el.getAttribute('data-chrome'), border: style.borderTopWidth, shadow: style.boxShadow };
      });
      expect(geometry.bg).toBe('rgb(0, 0, 0)');
      expect(geometry.height).toBeGreaterThanOrEqual(44);
      expect(geometry.top).toBeGreaterThanOrEqual(geometry.barTop - 4);
      expect(geometry.bottom).toBeLessThanOrEqual(geometry.barBottom + 4);
      expect(geometry.textTop).toBeGreaterThanOrEqual(geometry.barTop);
      expect(geometry.textBottom, String(geometry.name)).toBeLessThanOrEqual(geometry.barBottom);
      expect(geometry.border).toBe('2px');
      expect(geometry.shadow).toContain('0px 0px 0px 4px');
    }
  });

  test.describe(`/${lang}/ activated text spacing`, () => {
    test.use({ bypassCSP: true });
    test('retains readable and reachable controls at 390x180', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 180 });
      await page.goto(`/${lang}/`);
      await page.locator('[data-entry-start]').click();
      await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }' });
      for (const item of await page.locator('[data-hold-trigger="menu"]').all()) {
        await item.focus();
        const result = await item.evaluate(el => {
          const rect = el.getBoundingClientRect();
          const bar = el.closest('.film-bar')!.getBoundingClientRect();
          const scroll = el.closest('.film-bar')!.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          return { rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height },
            bar: { top: bar.top, bottom: bar.bottom }, scroll: { left: scroll.left, right: scroll.right },
            text: { left: text.left, right: text.right, top: text.top, bottom: text.bottom } };
        });
        expect(result.rect.width).toBeGreaterThanOrEqual(44);
        expect(result.rect.height).toBeGreaterThanOrEqual(44);
        expect(result.rect.left).toBeGreaterThanOrEqual(result.scroll.left + 4);
        expect(result.rect.right).toBeLessThanOrEqual(result.scroll.right - 4);
        expect(result.rect.top).toBeGreaterThanOrEqual(result.bar.top - 4);
        expect(result.rect.bottom).toBeLessThanOrEqual(result.bar.bottom + 4);
        expect(result.text.top).toBeGreaterThanOrEqual(result.bar.top);
        expect(result.text.bottom).toBeLessThanOrEqual(result.bar.bottom);
        expect(result.text.top).toBeGreaterThanOrEqual(result.rect.top);
        expect(result.text.bottom).toBeLessThanOrEqual(result.rect.bottom);
        expect(result.text.left).toBeGreaterThanOrEqual(result.rect.left);
        expect(result.text.right).toBeLessThanOrEqual(result.rect.right);
      }
    });
  });

  test(`/${lang}/ film bars place navigation and tools in their specified regions`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 481 });
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const top = page.locator('.film-bar--top');
    const bottom = page.locator('.film-bar--bottom');
    await expect(top.locator('[data-chrome="credit"]')).toHaveText(lang === 'id' ? 'Jun Studio mempersembahkan' : 'Jun Studio presents');
    for (const key of ['skip-story', 'projects', 'awards', 'contact']) await expect(top.locator(`[data-chrome="${key}"]`)).toHaveCount(1);
    await expect(bottom.locator('[data-film-chapter]')).toHaveCount(5);
    for (const key of ['mute', 'cc', 'fullscreen', 'motion', 'tier']) await expect(bottom.locator(`[data-chrome="${key}"]`)).toHaveCount(1);
    await expect(bottom.locator('[data-film-language]')).toHaveCount(2);
    await expect(bottom.locator('[data-chrome="tier"]')).toHaveText('Cinematic / Lite');
  });
  test(`/${lang}/ film shortcuts, skip and deferred controls`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    await showFilmMenu(page);
    const stage = page.locator('[data-film-stage]');
    const toolbar = page.locator('.film-scroll-controls');
    for (const key of ['projects', 'awards', 'mute']) {
      const control = toolbar.locator(`[data-chrome="${key}"]`);
      await expect(control).toHaveAttribute('aria-disabled', 'true');
      const before = await stage.getAttribute('data-film-progress');
      await control.evaluate((el: HTMLElement) => el.click());
      expect(await stage.getAttribute('data-film-progress')).toBe(before);
    }
    await toolbar.locator('[data-chrome="skip-story"]').click();
    await expect(stage).toHaveAttribute('data-film-progress', '0.75');
    await expect(page.locator('[data-act-five]')).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('End');
    await expect(stage).toHaveAttribute('data-film-progress', '0.875');
    await expect(page.locator('[data-offer-heading]')).toBeFocused();
    const field = page.locator('#contact-name');
    await field.fill('Example');
    await field.press('Home');
    await expect(stage).toHaveAttribute('data-film-progress', '0.875');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('Home');
    await expect(stage).toHaveAttribute('data-film-progress', '0');
    await expect(page.locator('[data-act-one]')).toBeFocused();
  });

  test(`/${lang}/ film chrome retains accessible chapter labels and hit areas`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    await showFilmMenu(page);
    const chapters = page.locator('[data-film-chapter]');
    await expect(chapters.nth(1)).toHaveAccessibleName(lang === 'id' ? 'Babak 2 dari 5: Sendiri' : 'Act 2 of 5: Alone');
    await expect(chapters.locator('[lang="ja"][aria-hidden="true"]')).toHaveCount(5);
    for (const item of await page.locator('.film-scroll-controls :is(button, a)').all()) {
      const rect = await item.boundingBox();
      expect(rect!.width).toBeGreaterThanOrEqual(44);
      expect(rect!.height).toBeGreaterThanOrEqual(44);
    }
    await chapters.nth(1).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await chapters.nth(1).evaluate(el => getComputedStyle(el, '::after').borderTopWidth)).toBe('2px');
    expect(await chapters.nth(1).evaluate(el => getComputedStyle(el, '::after').boxShadow)).not.toBe('none');
    if (page.viewportSize()!.width < 760) {
      await expect(chapters.nth(0).locator('.film-chapter-name')).toBeVisible();
      await expect(chapters.nth(1).locator('.film-chapter-name')).toBeHidden();
    }
  });

  test(`/${lang}/ keyboard focus halo stays inside viewport and toolbar scrollport`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const controls = page.locator('[data-film-chrome] .film-scroll-controls :is(a, button)');
    const count = await controls.count();
    for (let i = 0; i < count; i++) {
      const control = controls.nth(i);
      await control.focus();
      const bounds = await control.evaluate(element => {
        const box = element.getBoundingClientRect();
        const scroll = element.closest('.film-scroll-controls')?.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          viewportWidth: innerWidth, viewportHeight: innerHeight,
          scrollLeft: scroll?.left ?? 0, scrollRight: scroll?.right ?? innerWidth,
          scrollTop: scroll?.top ?? 0, scrollBottom: scroll?.bottom ?? innerHeight };
      });
      expect(bounds.left).toBeGreaterThanOrEqual(Math.max(4, bounds.scrollLeft + 4));
      expect(bounds.right).toBeLessThanOrEqual(Math.min(bounds.viewportWidth - 4, bounds.scrollRight - 4));
      expect(bounds.top).toBeGreaterThanOrEqual(Math.max(0, bounds.scrollTop));
      expect(bounds.bottom).toBeLessThanOrEqual(Math.min(bounds.viewportHeight, bounds.scrollBottom));
    }
  });

  test(`/${lang}/ chrome seek cancels chase and skip emits only a seek`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    await stage.evaluate(el => {
      (window as any).chromeTransitions = [];
      el.addEventListener('filmtransition', event => (window as any).chromeTransitions.push((event as CustomEvent).detail));
    });
    await page.evaluate(() => window.scrollTo(0, 1500));
    await showFilmMenu(page);
    await page.locator('[data-film-chapter="III"]').click();
    const progress = await stage.getAttribute('data-film-progress');
    await page.waitForTimeout(250);
    await expect(stage).toHaveAttribute('data-film-progress', progress!);
    await page.evaluate(() => { (window as any).chromeTransitions = []; });
    await showFilmMenu(page);
    await page.locator('[data-chrome="skip-story"]').click();
    const events = await page.evaluate(() => (window as any).chromeTransitions);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('seeked');
    await expect(stage).toHaveAttribute('data-film-progress', '0.75');
    expect(await page.evaluate(() => Object.keys(localStorage))).toHaveLength(0);
  });

  test(`/${lang}/ Home and End leave interactive and scrollable targets alone`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const result = await page.evaluate(() => {
      const stage = document.querySelector<HTMLElement>('[data-film-stage]')!;
      const container = document.createElement('div');
      container.tabIndex = 0;
      container.style.cssText = 'height:44px;overflow:auto';
      container.innerHTML = '<div style="height:200px"></div>';
      document.body.append(container);
      const targets = [document.querySelector('button[data-film-chapter]')!, document.querySelector('a[data-chrome="skip-story"]')!, document.querySelector('#contact-name')!, container];
      const exclusions = targets.map(target => ['Home', 'End'].map(key => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      }));
      const stageEvent = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true });
      stage.dispatchEvent(stageEvent);
      container.remove();
      return { exclusions, stagePrevented: stageEvent.defaultPrevented };
    });
    expect(result.exclusions).toEqual([[false, false], [false, false], [false, false], [false, false]]);
    expect(result.stagePrevented).toBe(true);
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0.875');
  });

  test(`/${lang}/ chapter state follows scrolling and offer`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    await page.evaluate(() => {
      const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
      const start = window.scrollY + spacer.getBoundingClientRect().top;
      window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * 0.68);
    });
    await expect(page.locator('[data-film-chapter="IV"]')).toHaveAttribute('aria-current', 'true');
    await showFilmMenu(page);
    await page.locator('.film-scroll-controls [data-chrome="contact"]').click();
    await expect(page.locator('[data-film-chapter="V"]')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('[data-film-chrome] [aria-live]')).toHaveCount(0);
  });
  test(`/${lang}/ film chapters seek and track the current act`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const chapters = page.locator('[data-film-chapter]');
    await expect(chapters).toHaveCount(5);
    await expect(chapters.nth(0)).toHaveAttribute('aria-current', 'true');
    const stage = page.locator('[data-film-stage]');
    for (const [index, act] of ['I', 'II', 'III', 'IV', 'V'].entries()) {
      await showFilmMenu(page);
      await chapters.nth(index).click();
      await expect(chapters.nth(index)).toHaveAttribute('aria-current', 'true');
      await expect(page.locator('[aria-current="true"][data-film-chapter]')).toHaveCount(1);
      await expect(page.locator(`[data-act="${act}"]`)).toBeFocused();
      const beatStart = await stage.evaluate((el, prefix) => JSON.parse((el as HTMLElement).dataset.beatMap!).beats.find((beat: { id: string }) => beat.id.startsWith(`${prefix}.`)).start, act);
      await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBe(beatStart);
    }
    await showFilmMenu(page);
    await page.locator('.film-scroll-controls [data-chrome="contact"]').click();
    await expect(page.locator('[data-offer-heading]')).toBeFocused();
    await expect(chapters.nth(4)).toHaveAttribute('aria-current', 'true');
  });
  test(`/${lang}/ publishes scroll crossings and exactly one event per seek`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    await stage.evaluate(element => {
      (window as any).transitions = [];
      element.addEventListener('filmtransition', event => (window as any).transitions.push((event as CustomEvent).detail));
    });
    const scrollTo = async (fraction: number) => {
      await page.evaluate(p => {
        const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
        const start = window.scrollY + spacer.getBoundingClientRect().top;
        window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * p);
      }, fraction);
      await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeCloseTo(fraction, 2);
      await expect(stage).toHaveAttribute('data-film-settled', 'true');
    };
    const boundaries = await stage.evaluate(element => JSON.parse((element as HTMLElement).dataset.beatMap!).beats.slice(1).filter((beat: { start: number }) => beat.start <= 0.8).map((beat: { id: string; start: number }) => ({ type: 'beat-crossed', beat: beat.id, direction: 'forward', progress: beat.start })));
    await scrollTo(0.8);
    expect(await page.evaluate(() => (window as any).transitions)).toEqual(boundaries);
    await page.evaluate(() => { (window as any).transitions = []; });
    await scrollTo(0);
    expect(await page.evaluate(() => (window as any).transitions)).toEqual(boundaries.reverse().map((event: object) => ({ ...event, direction: 'backward' })));
    await page.evaluate(() => { (window as any).transitions = []; });
    const from = Number(await stage.getAttribute('data-film-progress'));
    await stage.evaluate(element => element.dispatchEvent(new CustomEvent('filmseek', { detail: 'offer' })));
    await stage.evaluate(element => element.dispatchEvent(new CustomEvent('filmseek', { detail: 'offer' })));
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => (window as any).transitions)).toEqual([
      { type: 'seeked', from, to: 0.875 },
      { type: 'seeked', from: 0.875, to: 0.875 },
    ]);
  });
  test(`/${lang}/ reproduces the placeholder after scrolling forward and back`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await useLegacyFilm(page);
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const visit = async (fraction: number) => {
      await page.evaluate(p => {
        const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
        const start = window.scrollY + spacer.getBoundingClientRect().top;
        window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * p);
      }, fraction);
      await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeCloseTo(fraction, 2);
      await expect(stage).toHaveAttribute('data-film-settled', 'true');
      await page.evaluate(() => new Promise(requestAnimationFrame));
      return stage.evaluate(element => ({
        progress: element.getAttribute('data-film-progress'),
        image: element.querySelector('canvas')!.toDataURL(),
        overlay: element.querySelector('[data-placeholder-overlay]')!.outerHTML,
      }));
    };
    const first = await visit(0.35);
    const overlay = stage.locator('[data-placeholder-overlay]');
    await expect(overlay.locator('span')).toHaveText('2 / 6');
    await expect(overlay.locator('div')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    expect(Number(await overlay.locator('div').evaluate(element => getComputedStyle(element).opacity))).toBeCloseTo(0.072, 3);
    await visit(0.8);
    await expect(overlay.locator('span')).toHaveText('5 / 6');
    await expect(overlay.locator('div')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    expect(Number(await overlay.locator('div').evaluate(element => getComputedStyle(element).opacity))).toBeCloseTo(0.032, 3);
    expect(await visit(0.35)).toEqual(first);
  });
  test(`/${lang}/ offers an accessible entry before drawing and starts at boot`, async ({ page }) => {
    await useLegacyFilm(page);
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
    await dialog.getByRole('button', { name: lang === 'id' ? 'Mulai' : 'Start', exact: true }).click();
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
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-entry-motion]')).toBeFocused();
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
    for (const selector of ['#entry-title', '[data-entry-start]', '[data-entry-sound]', '[data-entry-tier="cinematic"]', '[data-entry-tier="lite"]', '[data-entry-motion]', '[data-entry-skip]', '[data-entry-contact]']) {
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
    for (const selector of ['#entry-title', '[data-entry-start]', '[data-entry-sound]', '[data-entry-tier="cinematic"]', '[data-entry-tier="lite"]', '[data-entry-motion]', '[data-entry-skip]', '#entry-title']) {
      await page.keyboard.press('Tab');
      await expect(page.locator(selector)).toBeFocused();
    }
  });

  test(`/${lang}/ native fallback links remain usable without JavaScript`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`/${lang}/`);
    await expect(page.locator('[data-entry-start]')).toBeHidden();
    await expect(page.locator('[data-entry-sound]')).toBeHidden();
    await expect(page.locator('[data-entry-scene] svg').first()).toBeVisible();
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
    await expect(page.locator('[data-entry-tier-pair]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
    const headings = page.locator('h2.visually-hidden[tabindex="-1"]');
    await expect(headings).toHaveCount(6);
    await expect(headings).toContainText(lang === 'id'
      ? ['Babak I dari 5: Mulai', 'Babak II dari 5: Sendiri', 'Babak III dari 5: Tegang', 'Babak IV dari 5: Berhasil', 'Babak V dari 5: Akhir', 'Episode 2 · Sekuel']
      : ['Act I of 5: Start', 'Act II of 5: Alone', 'Act III of 5: Tense', 'Act IV of 5: Success', 'Act V of 5: Ending', 'Episode 2 · The sequel']);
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
