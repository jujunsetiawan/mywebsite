import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { captionPages } from '../../src/content/caption-pages.ts';

async function enableCaptions(page: Page, lang: string) {
  await page.goto(`/${lang}/`);
  await page.locator('[data-entry-start]').click();
  const menu = page.locator('[data-hold-trigger="menu"]');
  if (await menu.isVisible()) await menu.click();
  await page.locator('[data-chrome="cc"]').click();
  if (await menu.isVisible()) await page.keyboard.press('Escape');
}

async function scrub(page: Page, progress: number) {
  await page.evaluate(value => {
    const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
    const start = window.scrollY + spacer.getBoundingClientRect().top;
    window.scrollTo(0, start + value * (spacer.offsetHeight - innerHeight));
  }, progress);
  await expect.poll(async () => Number(await page.locator('[data-film-stage]').getAttribute('data-film-progress')), { timeout: 10000 }).toBeCloseTo(progress, 3);
}

function contrastOnWhite(color: string, background: string) {
  const parse = (value: string) => {
    const match = value.match(/[\d.]+/g)?.map(Number);
    if (!match || match.length < 3) throw new Error(`Unexpected computed color: ${value}`);
    return [match[0]!, match[1]!, match[2]!, match[3] ?? 1];
  };
  const fg = parse(color);
  const bg = parse(background);
  const backgroundRgb = bg.slice(0, 3).map(channel => channel * bg[3]! + 255 * (1 - bg[3]!));
  const textRgb = fg.slice(0, 3).map((channel, i) => channel * fg[3]! + backgroundRgb[i]! * (1 - fg[3]!));
  const luminance = (rgb: number[]) => rgb.map(channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const a = luminance(textRgb), b = luminance(backgroundRgb);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

for (const lang of ['id', 'en'] as const) {
  test(`${lang}: static film text remains in document order without JavaScript`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`/${lang}/`);
    const cues = page.locator('.film-text');
    await expect(cues).toHaveCount(16);
    await expect(cues.first()).toContainText(lang === 'id' ? 'Adegan:' : 'Scene:');
    expect(await cues.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-beat')))).toEqual([
      'I.1', 'I.1', 'I.1', 'I.1', 'II.1', 'II.1', 'II.1', 'III.1', 'III.1', 'III.1', 'IV.1', 'IV.1', 'IV.1', 'V.1', 'V.1', 'V.1',
    ]);
    for (const beat of ['I.1', 'II.1', 'III.1', 'IV.1', 'V.1']) {
      const kinds = await page.locator(`.film-text[data-beat="${beat}"]`).evaluateAll(nodes =>
        nodes.map(node => node.getAttribute('data-cue-kind')).filter(kind => kind !== 'sfx'));
      expect(kinds).toEqual(['scene', 'mirror', 'narration']);
    }
    const copy = lang === 'id'
      ? ['[Adegan: Hujan di luar jendela.]', 'Setiap cerita dimulai di sini.', '[Suara hujan]']
      : ['[Scene: Rain outside the window.]', 'Every story starts here.', '[Rain falling]'];
    for (const [index, key] of ['film.scene.one', 'film.narration.one', 'film.sfx.one'].entries()) {
      await expect(page.locator(`[data-i18n="${key}"]`)).toHaveText(copy[index]!);
    }
    await context.close();
  });

  test(`${lang}: CC uses existing text without changing progress`, async ({ page }) => {
    await page.goto(`/${lang}/`);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const cue = page.locator('.film-text').first();
    await cue.evaluate(node => { (window as any).originalCue = node; });
    if (await page.locator('[data-hold-trigger="menu"]').isVisible()) await page.locator('[data-hold-trigger="menu"]').click();
    const cc = page.locator('[data-chrome="cc"]');
    const progress = await stage.getAttribute('data-film-progress');
    await cc.click();
    await expect(cc).toHaveAttribute('aria-pressed', 'true');
    expect(await stage.getAttribute('data-film-progress')).toBe(progress);
    expect(await cue.evaluate(node => node === (window as any).originalCue)).toBe(true);
    await expect(cue).toHaveClass(/caption-active/);
    await cc.click();
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await expect(cue).not.toHaveClass(/caption-active/);
  });

  test(`${lang}: seek and bidirectional scrubbing reveal and hide the same words`, async ({ page }) => {
    await enableCaptions(page, lang);
    const stage = page.locator('[data-film-stage]');
    const first = page.locator('.film-text[data-beat="I.1"]').first();
    await scrub(page, 0.003);
    const early = await first.locator('[data-revealed]').count();
    expect(early).toBeGreaterThan(0);
    await scrub(page, 0.008);
    const later = await first.locator('[data-revealed]').count();
    expect(later).toBeGreaterThan(early);
    await scrub(page, 0.003);
    expect(await first.locator('[data-revealed]').count()).toBe(early);
    await stage.evaluate(node => node.dispatchEvent(new CustomEvent('filmseek', { detail: 'II.1' })));
    await expect(stage).toHaveAttribute('data-film-progress', '0.125');
    await expect(page.locator('.film-text.caption-active')).toHaveAttribute('data-beat', 'II.1');
    await stage.evaluate(node => node.dispatchEvent(new CustomEvent('filmseek', { detail: 'I.1' })));
    await expect(stage).toHaveAttribute('data-film-progress', '0');
    await expect(first).toHaveClass(/caption-active/);
    await expect(first.locator('[data-revealed]')).toHaveCount(1);
    await scrub(page, 0.87);
    await expect(page.locator('.film-text.caption-active')).toHaveAttribute('data-beat', 'V.1');
    await scrub(page, 1);
    await expect(page.locator('.film-text.caption-active')).toHaveCount(0);
  });

  test(`${lang}: final word is painted before the next cue and reverses on scrub`, async ({ page }) => {
    await enableCaptions(page, lang);
    const first = page.locator('.film-text[data-beat="I.1"]').first();
    const lastWord = first.locator('[data-caption-word]').last();
    await scrub(page, 0.03);
    await expect(first).toHaveClass(/caption-active/);
    await expect(lastWord).toHaveCSS('opacity', '1');
    await scrub(page, 0.0325);
    await expect(first).not.toHaveClass(/caption-active/);
    await scrub(page, 0.03);
    await expect(first).toHaveClass(/caption-active/);
    await expect(lastWord).toHaveCSS('opacity', '1');
    await scrub(page, 0.01);
    await expect(lastWord).toHaveCSS('opacity', '0');
  });

  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
    for (const motion of ['reduce', 'no-preference'] as const) {
      test(`${lang}: subtitle layout and contrast at ${viewport.width}x${viewport.height}, ${motion}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ reducedMotion: motion });
        await enableCaptions(page, lang);
        // Visit each cue near its end, when its final page is painted.
        const visited = new Set<string>();
        for (const progress of [0.03, 0.06, 0.09, 0.12, 0.20, 0.29, 0.37, 0.45, 0.54, 0.62, 0.66, 0.70, 0.74, 0.78, 0.82, 0.87]) {
          await scrub(page, progress);
          const cue = page.locator('.film-text.caption-active');
          await expect(cue).toHaveCount(1);
          visited.add((await cue.getAttribute('data-i18n'))!);
          expect(await cue.locator('[data-revealed]').count()).toBeGreaterThan(0);
          const geometry = await cue.evaluate(el => {
            const box = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            const top = document.querySelector('.film-bar--top')!.getBoundingClientRect();
            const bottom = document.querySelector('.film-bar--bottom')!.getBoundingClientRect();
            const lines = new Set(Array.from(el.querySelectorAll('[data-caption-page-active] [data-caption-word]')).map(word => Math.round(word.getBoundingClientRect().top)));
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width,
              topBar: top.bottom, bottomBar: bottom.top, lines: lines.size,
              color: style.color, background: style.backgroundColor, transform: style.transform, filter: style.filter };
          });
          expect(geometry.width).toBeLessThanOrEqual(viewport.width * 0.92 + 1);
          expect(geometry.left).toBeGreaterThanOrEqual(0);
          expect(geometry.right).toBeLessThanOrEqual(viewport.width);
          expect(geometry.top).toBeGreaterThanOrEqual(geometry.topBar);
          expect(geometry.bottom).toBeLessThanOrEqual(geometry.bottomBar);
          expect(geometry.lines).toBeLessThanOrEqual(2);
          expect(contrastOnWhite(geometry.color, geometry.background)).toBeGreaterThanOrEqual(4.5);
          if (motion === 'reduce') {
            expect(geometry.transform).toBe('none');
            expect(geometry.filter).toBe('none');
          }
        }
        expect(visited.size).toBe(16);
      });
    }
  }
}

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
  test(`long text and unbroken words remain accessible and fit at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const text = `Scene: First\tsecond\nthird ${'W'.repeat(80)} followed by several more words in this caption.`;
    const pages = captionPages(`[${text}]`);
    const markup = pages.map(tokens => `<span data-caption-page>${tokens.map(token => token.word ? `<span data-caption-word>${token.text}</span>` : token.text).join('')}</span>`).join('');
    await page.route('**/en/', async route => {
      const response = await route.fetch();
      const html = (await response.text()).replace(/(<p[^>]*data-i18n="film\.scene\.one"[^>]*>)[\s\S]*?(<\/p>)/, `$1${markup}$2`);
      await route.fulfill({ response, body: html });
    });
    await enableCaptions(page, 'en');
    const cue = page.locator('[data-i18n="film.scene.one"]');
    expect(await cue.textContent()).toBe(`[${text}]`);
    await expect(cue.locator('[data-caption-page]')).toHaveCount(pages.length);
    expect(await cue.locator('[aria-hidden="true"]').count()).toBe(0);
    for (let index = 0; index < pages.length; index++) {
      await scrub(page, ((index + 0.5) / pages.length) * 0.03125);
      const active = cue.locator('[data-caption-page-active]');
      await expect(active).toHaveCount(1);
      expect(await active.evaluate(el => Array.from(el.parentElement!.children).indexOf(el))).toBe(index);
      const metrics = await cue.evaluate(el => {
        const r = el.getBoundingClientRect();
        const top = document.querySelector('.film-bar--top')!.getBoundingClientRect().bottom;
        const bottom = document.querySelector('.film-bar--bottom')!.getBoundingClientRect().top;
        const range = document.createRange();
        range.selectNodeContents(el.querySelector('[data-caption-page-active]')!);
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, barTop: top, barBottom: bottom,
          lines: new Set(Array.from(range.getClientRects()).filter(rect => rect.width > 0).map(rect => Math.round(rect.top))).size };
      });
      expect(metrics.left).toBeGreaterThanOrEqual(0);
      expect(metrics.right).toBeLessThanOrEqual(viewport.width);
      expect(metrics.top).toBeGreaterThanOrEqual(metrics.barTop);
      expect(metrics.bottom).toBeLessThanOrEqual(metrics.barBottom);
      expect(metrics.lines).toBeLessThanOrEqual(2);
    }
  });
}
