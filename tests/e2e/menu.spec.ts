import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';

test.use({ bypassCSP: true });

async function start(page: Page, lang = 'en') {
  await page.goto(`/${lang}/`);
  await page.locator('[data-entry-start]').click();
}

async function withOtherHold(page: Page) {
  await page.route('**/en/', async route => {
    const response = await route.fetch();
    const fixture = '<button data-hold-trigger="game">Game</button><section class="hold-panel" data-hold-panel="game" tabindex="-1" hidden><button data-hold-close>Close game</button></section>';
    await route.fulfill({ response, body: (await response.text()).replace('</body>', `${fixture}</body>`) });
  });
  await start(page);
  await page.locator('[data-hold-trigger="game"]').evaluate((element: HTMLElement) => element.click());
  await expect(page.locator('[data-hold-panel="game"]')).toBeVisible();
}

test('collapsed menu opens with focus and closes without moving the film', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/en/');
  await page.locator('[data-entry-tier="cinematic"]').click();
  await page.locator('[data-entry-start]').click();
  const trigger = page.locator('[data-hold-trigger="menu"]');
  const sheet = page.locator('[data-hold-panel="menu"]');
  const stage = page.locator('[data-film-stage]');
  const progress = await stage.getAttribute('data-film-progress');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await expect(sheet).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.locator('[data-chrome="credit"]')).toBeFocused();
  const tier = sheet.getByRole('button', { name: 'Cinematic / Lite' });
  await tier.press('Enter');
  await expect(tier).toBeFocused();
  await expect(tier).toHaveAttribute('aria-pressed', 'true');
  await expect(tier.locator('[data-tier-option="lite"]')).toHaveCSS('text-decoration-line', 'underline');
  await expect(sheet).toBeVisible();
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
  await tier.evaluate(button => button.scrollIntoView({ block: 'center' }));
  await tier.click();
  await expect(tier).toHaveAttribute('aria-pressed', 'false');
  await expect(tier.locator('[data-tier-option="cinematic"]')).toHaveCSS('text-decoration-line', 'underline');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
});

test('collapsing focused chrome moves focus to Menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  const control = page.locator('.film-bar--bottom [data-film-chapter="III"]');
  await control.focus();
  await expect(control).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.locator('[data-hold-trigger="menu"]')).toBeFocused();
});

test('menu chapter names remain visible and reopening resets scroll and focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  const trigger = page.locator('[data-hold-trigger="menu"]');
  const sheet = page.locator('[data-hold-panel="menu"]');
  await trigger.click();
  for (const name of await sheet.locator('.film-chapter-name').all()) await expect(name).toBeVisible();
  await sheet.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(() => sheet.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await trigger.click();
  await expect(sheet.locator('[data-chrome="credit"]')).toBeFocused();
  await expect.poll(() => sheet.evaluate(el => el.scrollTop)).toBe(0);
  await expect(sheet.locator('[data-chrome="credit"]')).toBeInViewport();
});

test('Escape from outside the sheet restores Menu focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  const trigger = page.locator('[data-hold-trigger="menu"]');
  const sheet = page.locator('[data-hold-panel="menu"]');
  await trigger.click();
  await page.locator('[data-act-one]').focus();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

for (const lang of ['id', 'en']) {
  test(`${lang}: menu controls seek and rotation preserves a hold until closed`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const menu = page.locator('[data-hold-panel="menu"]');
    const trigger = page.locator('[data-hold-trigger="menu"]');
    await trigger.click();
    await expect(menu.locator('[data-chrome="credit"]')).toBeFocused();
    await menu.locator('[data-film-chapter="III"]').click();
    await expect(menu).toBeHidden();
    await expect(page.locator('[data-act="III"]')).toBeFocused();
    await trigger.click();
    const stage = page.locator('[data-film-stage]');
    const progress = await stage.getAttribute('data-film-progress');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    await expect(stage).toHaveAttribute('data-film-progress', progress!);
    await expect(menu).toBeVisible();
    await menu.locator('[data-hold-close]').click();
    await expect(menu).toBeHidden();
    await expect(page.locator('.film-bar--top [data-chrome="credit"]')).toBeFocused();
    await expect(trigger).toBeHidden();
    await page.setViewportSize({ width: 320, height: 640 });
    await trigger.click();
    await menu.locator('[data-hold-close]').click();
    await expect(trigger).toBeFocused();
  });
}

test('sheet scrolls with text spacing while progress is pinned', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }' });
  await page.locator('[data-hold-trigger="menu"]').click();
  const menu = page.locator('[data-hold-panel="menu"]');
  const stage = page.locator('[data-film-stage]');
  const progress = await stage.getAttribute('data-film-progress');
  for (const control of await menu.locator('a, button').all()) {
    await control.focus();
    const bounds = await control.evaluate(el => {
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      return { box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        text: { left: text.left, right: text.right, top: text.top, bottom: text.bottom } };
    });
    expect(bounds.text.left).toBeGreaterThanOrEqual(bounds.box.left - 1);
    expect(bounds.text.right).toBeLessThanOrEqual(bounds.box.right + 1);
    expect(bounds.text.top).toBeGreaterThanOrEqual(bounds.box.top - 1);
    expect(bounds.text.bottom).toBeLessThanOrEqual(bounds.box.bottom + 1);
    await expect(control).toBeInViewport();
  }
  await menu.locator('[data-hold-close]').focus();
  await expect.poll(() => menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(menu.locator('[data-hold-close]')).toBeInViewport();
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
});

test('breakpoints, control order, state and bar geometry', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page);
  const trigger = page.locator('[data-hold-trigger="menu"]');
  const sheet = page.locator('[data-hold-panel="menu"]');
  const controls = page.locator('[data-film-chrome] [data-chrome], [data-film-chrome] [data-film-chapter]');
  const expected = await controls.evaluateAll(elements => elements.map(el => ({
    key: el.getAttribute('data-chrome') ?? el.getAttribute('data-film-chapter'),
    disabled: el.getAttribute('aria-disabled'), pressed: el.getAttribute('aria-pressed'), current: el.getAttribute('aria-current'),
  })).filter(item => item.key));
  await expect(trigger).toBeHidden();
  for (const viewport of [{ width: 390, height: 844 }, { width: 321, height: 481 }]) {
    await page.setViewportSize(viewport);
    await expect(trigger).toBeHidden();
  }
  for (const viewport of [{ width: 320, height: 640 }, { width: 844, height: 390 }, { width: 320, height: 180 }]) {
    await page.setViewportSize(viewport);
    await expect(trigger).toBeVisible();
    for (const bar of await page.locator('[data-film-chrome]').all()) expect((await bar.boundingBox())!.height).toBe(40);
    const box = (await trigger.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await expect(trigger).toHaveCSS('text-transform', 'uppercase');
    await trigger.click();
    const actual = await sheet.locator('[data-chrome], [data-film-chapter]').evaluateAll(elements => elements.map(el => ({
      key: el.getAttribute('data-chrome') ?? el.getAttribute('data-film-chapter'),
      disabled: el.getAttribute('aria-disabled'), pressed: el.getAttribute('aria-pressed'), current: el.getAttribute('aria-current'),
    })));
    expect(actual).toEqual(expected);
    await page.keyboard.press('Escape');
  }
});

test('rotation preserves stacked holds and closing the menu returns focus to the remaining hold', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await withOtherHold(page);
  const menu = page.locator('[data-hold-panel="menu"]');
  const other = page.locator('[data-hold-panel="game"]');
  const trigger = page.locator('[data-hold-trigger="menu"]');
  const stage = page.locator('[data-film-stage]');
  const before = await stage.getAttribute('data-film-progress');
  await trigger.evaluate((element: HTMLElement) => element.click());
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(other).toBeVisible();
  await trigger.evaluate((element: HTMLElement) => element.click());
  await expect(menu).toBeVisible();
  await menu.locator('[data-hold-close]').click();
  await expect(menu).toBeHidden();
  await expect(other).toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.evaluate((element: HTMLElement) => element.click());
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(stage).toHaveAttribute('data-film-cause', 'resume');
  await expect(menu).toBeVisible();
  await expect(other).toBeVisible();
  await menu.locator('[data-hold-close]').click();
  await expect(menu).toBeHidden();
  await expect(other).toBeVisible();
  await expect(other.locator('[data-hold-close]')).toBeFocused();
  await page.evaluate(() => window.scrollBy(0, 500));
  await expect(stage).toHaveAttribute('data-film-progress', before!);
  await page.keyboard.press('Escape');
  await expect(other).toBeHidden();
});

for (const [selector, destination] of [
  ['[data-film-chapter="III"]', '[data-act="III"]'],
  ['[data-chrome="skip-story"]', '[data-act-five]'],
  ['[data-chrome="contact"]', '[data-offer-heading]'],
]) {
  test(`seek ${selector} clears every stacked hold`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await withOtherHold(page);
    await page.locator('[data-hold-trigger="menu"]').evaluate((element: HTMLElement) => element.click());
    const sheet = page.locator('[data-hold-panel="menu"]');
    await expect(sheet).toBeVisible();
    await sheet.locator(selector).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('[data-hold-panel="game"]')).toBeHidden();
    await expect(page.locator(destination)).toBeFocused();
  });
}

test('keyboard scrolling moves the sheet without moving the playhead', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await start(page);
  await page.locator('[data-hold-trigger="menu"]').click();
  const sheet = page.locator('[data-hold-panel="menu"]');
  const stage = page.locator('[data-film-stage]');
  const progress = await stage.getAttribute('data-film-progress');
  await sheet.focus();
  await page.keyboard.press('PageDown');
  await expect.poll(() => sheet.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
});

test('touch movement in the sheet is not canceled while film input is pinned', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  await page.locator('[data-hold-trigger="menu"]').click();
  const result = await page.evaluate(() => {
    const event = new Event('touchmove', { bubbles: true, cancelable: true });
    document.querySelector('[data-hold-panel="menu"]')!.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(result).toBe(false);
});

test('native touch swipe scrolls the sheet while the film stays pinned', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Native touch gestures require Chromium CDP');
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.locator('[data-hold-trigger="menu"]').click();
  const sheet = page.locator('[data-hold-panel="menu"]');
  const stage = page.locator('[data-film-stage]');
  const progress = await stage.getAttribute('data-film-progress');
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 160, y: 500 }] });
  for (const y of [450, 400, 350, 300, 250, 200]) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 160, y }] });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => sheet.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
  await client.detach();
});
