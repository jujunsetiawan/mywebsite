import { expect, type Page, type TestInfo } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';

const viewports = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

const long = Array.from({ length: 160 }, (_, index) => `<p>Line ${index + 1}</p>`).join('');
const fixture = `
<button type="button" data-hold-trigger="game">Open game</button>
<button type="button" data-hold-trigger="nameCard">Open name card</button>
<section class="hold-panel" data-hold-panel="game" tabindex="-1" hidden aria-label="Game">
  <button type="button" class="hold-close" data-hold-close>Tutup</button>
  <input type="text" data-hold-field aria-label="Field">
  <button type="button" data-hold-action="game">Act</button>
  <output data-hold-count>0</output>
  <div data-hold-long>${long}</div>
</section>
<section class="hold-panel" data-hold-panel="nameCard" tabindex="-1" hidden aria-label="Name card">
  <button type="button" class="hold-close" data-hold-close>Tutup</button>
  <div data-hold-long>${long}</div>
</section>
`;

const stage = (page: Page) => page.locator('[data-film-stage]');
const progress = (page: Page) => stage(page).getAttribute('data-film-progress');
const panel = (page: Page, reason: 'game' | 'nameCard') => page.locator(`[data-hold-panel="${reason}"]`);
const desktopOnly = (testInfo: TestInfo) =>
  test.skip(testInfo.project.name !== 'chromium' && testInfo.project.name !== 'webkit', 'desktop Chromium/WebKit only');

async function openFixture(page: Page) {
  await page.route('**/id/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('</body>', `${fixture}</body>`);
    await route.fulfill({ response, body });
  });
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await expect(stage(page)).toHaveAttribute('data-film-cause', 'boot');
}

async function scrollToFraction(page: Page, fraction: number) {
  await page.evaluate((value) => {
    const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
    const start = window.scrollY + spacer.getBoundingClientRect().top;
    window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * value);
  }, fraction);
  await expect.poll(async () => Number(await progress(page))).toBeCloseTo(fraction, 2);
  await expect(stage(page)).toHaveAttribute('data-film-settled', 'true');
}

async function openHold(page: Page, reason: 'game' | 'nameCard') {
  await page.locator(`[data-hold-trigger="${reason}"]`).evaluate(element => (element as HTMLElement).click());
  await expect(panel(page, reason)).toBeVisible();
}

for (const viewport of viewports) {
  test.describe(`holds at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('pins the playhead and re-snaps native scroll', async ({ page }, testInfo) => {
      desktopOnly(testInfo);
      await openFixture(page);
      await expect(page.locator('#film-live')).toHaveAttribute('role', 'status');
      await scrollToFraction(page, 0.4);

      await openHold(page, 'game');
      await expect(panel(page, 'game').locator('[data-hold-close]')).toHaveText('Tutup');
      await expect(panel(page, 'game').locator('[data-hold-close]')).toBeFocused();
      const pinned = await progress(page);
      const pinnedY = await page.evaluate(() => window.scrollY);

      await page.evaluate(() => window.scrollTo(0, window.scrollY + 600));
      await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - pinnedY)).toBeLessThanOrEqual(2);
      expect(await progress(page)).toBe(pinned);

      const prevented = await page.evaluate(() => {
        const stageElement = document.querySelector<HTMLElement>('[data-film-stage]')!;
        const panelElement = document.querySelector<HTMLElement>('[data-hold-panel="game"]')!;
        const fire = (target: EventTarget, type: string) => {
          const event = new Event(type, { bubbles: true, cancelable: true });
          target.dispatchEvent(event);
          return event.defaultPrevented;
        };
        return {
          bodyWheel: fire(document.body, 'wheel'),
          stageWheel: fire(stageElement, 'wheel'),
          panelWheel: fire(panelElement, 'wheel'),
          bodyTouch: fire(document.body, 'touchmove'),
          stageTouch: fire(stageElement, 'touchmove'),
          panelTouch: fire(panelElement, 'touchmove'),
        };
      });
      expect(prevented).toEqual({
        bodyWheel: true,
        stageWheel: true,
        panelWheel: false,
        bodyTouch: true,
        stageTouch: true,
        panelTouch: false,
      });
    });

    test('blocks page keys and reserves J/Z/X only on body and stage', async ({ page }, testInfo) => {
      desktopOnly(testInfo);
      await openFixture(page);
      await openHold(page, 'game');
      const before = await progress(page);

      const results = await page.evaluate(() => {
        const stageElement = document.querySelector<HTMLElement>('[data-film-stage]')!;
        const field = document.querySelector<HTMLInputElement>('[data-hold-field]')!;
        const press = (target: EventTarget, key: string) => {
          const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          target.dispatchEvent(event);
          return event.defaultPrevented;
        };
        const pageKeys = [' ', 'PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp'];
        const reserved = ['j', 'z', 'x'];
        return {
          pageBody: pageKeys.map(key => press(document.body, key)),
          pageStage: pageKeys.map(key => press(stageElement, key)),
          reservedBody: reserved.map(key => press(document.body, key)),
          reservedStage: reserved.map(key => press(stageElement, key)),
          nativeField: [...pageKeys, ...reserved].map(key => press(field, key)),
        };
      });

      expect(results.pageBody.every(Boolean)).toBe(true);
      expect(results.pageStage.every(Boolean)).toBe(true);
      expect(results.reservedBody.every(Boolean)).toBe(true);
      expect(results.reservedStage.every(Boolean)).toBe(true);
      expect(results.nativeField.every(prevented => prevented === false)).toBe(true);
      expect(await progress(page)).toBe(before);

      const field = page.locator('[data-hold-field]');
      await field.focus();
      await page.keyboard.type('jzx');
      await expect(field).toHaveValue('jzx');
    });

    test('close releases to the pinned progress and a chapter jump clears the hold', async ({ page }, testInfo) => {
      desktopOnly(testInfo);
      await openFixture(page);
      await scrollToFraction(page, 0.4);

      await openHold(page, 'game');
      const pinned = await progress(page);
      await panel(page, 'game').locator('[data-hold-close]').click();
      await expect(panel(page, 'game')).toBeHidden();
      await expect(page.locator('[data-hold-trigger="game"]')).toBeFocused();
      await expect.poll(async () => Number(await progress(page))).toBeCloseTo(Number(pinned), 5);

      await scrollToFraction(page, 0.7);
      expect(await progress(page)).not.toBe(pinned);

      await openHold(page, 'game');
      await page.locator('[data-film-chapter="III"]').click();
      await expect(panel(page, 'game')).toBeHidden();
      const beatStart = await stage(page).evaluate((element, prefix) => {
        const map = JSON.parse((element as HTMLElement).dataset.beatMap!);
        return map.beats.find((beat: { id: string }) => beat.id.startsWith(`${prefix}.`)).start;
      }, 'III');
      await expect.poll(async () => Number(await progress(page))).toBeCloseTo(beatStart, 5);
      await expect(page.locator('[data-film-chapter="III"]')).toHaveAttribute('aria-current', 'true');
    });

    test('Escape releases the topmost open panel and restores focus', async ({ page }, testInfo) => {
      desktopOnly(testInfo);
      await openFixture(page);
      await scrollToFraction(page, 0.4);
      await openHold(page, 'game');
      await openHold(page, 'nameCard');
      await expect(panel(page, 'game')).toBeVisible();
      await expect(panel(page, 'nameCard')).toBeVisible();
      const pinned = await progress(page);

      await page.keyboard.press('Escape');
      await expect(panel(page, 'nameCard')).toBeHidden();
      await expect(panel(page, 'game')).toBeVisible();
      await expect(page.locator('[data-hold-trigger="nameCard"]')).toBeFocused();

      await page.keyboard.press('Escape');
      await expect(panel(page, 'game')).toBeHidden();

      await scrollToFraction(page, 0.7);
      expect(await progress(page)).not.toBe(pinned);
    });

    test('Escape closes the last-opened panel regardless of DOM order', async ({ page }, testInfo) => {
      desktopOnly(testInfo);
      await openFixture(page);
      await openHold(page, 'nameCard');
      await openHold(page, 'game');
      await expect(panel(page, 'game')).toBeVisible();
      await expect(panel(page, 'nameCard')).toBeVisible();
      const zIndexes = await page.evaluate(() => {
        const read = (reason: string) =>
          Number(document.querySelector<HTMLElement>(`[data-hold-panel="${reason}"]`)!.style.zIndex);
        return { game: read('game'), nameCard: read('nameCard') };
      });
      expect(zIndexes.game).toBeGreaterThan(zIndexes.nameCard);

      await page.keyboard.press('Escape');
      await expect(panel(page, 'game')).toBeHidden();
      await expect(panel(page, 'nameCard')).toBeVisible();
    });

    test('keeps the panel scrollable and its controls active', async ({ page }, testInfo) => {
      desktopOnly(testInfo);
      await openFixture(page);
      const before = await progress(page);
      await openHold(page, 'game');

      const box = await panel(page, 'game').boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.mouse.wheel(0, 600);
      await expect.poll(() => panel(page, 'game').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      expect(await progress(page)).toBe(before);

      await page.evaluate(() => {
        const button = document.querySelector<HTMLButtonElement>('[data-hold-action="game"]')!;
        const output = document.querySelector<HTMLOutputElement>('[data-hold-count]')!;
        button.addEventListener('click', () => { output.textContent = String(Number(output.textContent) + 1); });
      });
      await page.locator('[data-hold-action="game"]').click();
      await expect(page.locator('[data-hold-count]')).toHaveText('1');
      expect(await progress(page)).toBe(before);
    });
  });
}
