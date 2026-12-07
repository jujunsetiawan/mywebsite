import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { useLegacyFilm } from './legacy-film-fixture.ts';

async function showTools(page: Page) {
  const trigger = page.locator('[data-hold-trigger="menu"]');
  if (await trigger.isVisible() && !(await page.locator('[data-hold-panel="menu"]').isVisible())) await trigger.click();
}

test('updates the active motion label in the reflow Menu without changing the mode', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => Object.assign(window, { AudioContext: class extends EventTarget {
    resume() { return new Promise<void>(() => {}); }
    async close() {}
  } }));
  await page.goto('/id/');
  const sound = page.locator('[data-entry-sound]');
  const soundStatus = page.locator('[data-entry-sound-status]');
  await expect(soundStatus).toHaveText('Aktifkan suara latar untuk mendengarkannya di menu ini.');
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await sound.click();
  await expect(soundStatus).toHaveText('Suara dimatikan.');
  await page.locator('[data-entry-start]').click();
  await showTools(page);
  const motion = page.locator('[data-hold-panel="menu"] [data-chrome="motion"]');
  await expect(motion).toHaveText('Gerak: penuh');
  await motion.focus();
  await page.keyboard.press('Space');
  await expect(motion).toHaveAttribute('aria-pressed', 'true');
  await expect(motion).toHaveCSS('text-decoration-line', 'underline');
  await expect(motion).toHaveCSS('text-transform', 'uppercase');
  const box = (await motion.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await page.locator('[data-film-language="en"]').click();
  await expect(motion).toHaveText('Motion: reduced');
  await expect(motion).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-entry-motion]')).toHaveText('Motion: reduced');
  await expect(sound).toHaveText('Ambient sound');
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await expect(soundStatus).toHaveText('Sound muted.');
});

async function prepareSubmission(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { hcaptcha: { render: () => 0, getResponse: () => 'test-captcha-token' } });
  });
  await page.route('https://js.hcaptcha.com/**', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await page.locator('#contact-name').fill('Alya');
  await page.locator('#contact-contact').fill('alya@example.com');
  await page.locator('#contact-message').fill('A project request');
  await page.locator('#contact-consent').check();
}

test('translates a pending submission and personalized success without replacing their elements', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let submitted: Record<string, string> | undefined;
  await page.route('https://api.web3forms.com/submit', async route => {
    submitted = route.request().postDataJSON() as Record<string, string>;
    await pending;
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { success: true } });
  });
  await prepareSubmission(page);
  const form = page.locator('#contact-form');
  const button = form.locator('button[type="submit"]');
  const success = page.locator('#contact-success');
  await page.evaluate(() => {
    Object.assign(window, { originalForm: document.querySelector('#contact-form'), originalSuccess: document.querySelector('#contact-success') });
  });
  await form.evaluate((element: HTMLFormElement) => element.requestSubmit());
  await expect.poll(() => submitted?.name).toBe('Alya');
  expect(submitted).toMatchObject({ name: 'Alya', email: 'alya@example.com', message: 'A project request', 'h-captcha-response': 'test-captcha-token' });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('aria-busy', 'true');
  await expect(button).toHaveText('Mengirim...');
  await showTools(page);
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(button).toHaveText('Sending...');
  await expect(button).toBeDisabled();
  await expect(form.locator('#contact-name')).toHaveValue('Alya');
  release();
  await expect(success).toBeVisible();
  await expect(success).toHaveText('Message sent. Thank you, Alya.');
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute('aria-busy', 'false');
  await page.locator('[data-film-language="id"]').click();
  await expect(success).toHaveText('Pesan terkirim. Terima kasih, Alya.');
  expect(await page.evaluate(() => document.querySelector('#contact-form') === (window as any).originalForm && document.querySelector('#contact-success') === (window as any).originalSuccess)).toBe(true);
});

for (const scenario of ['provider', 'network'] as const) {
  test(`translates an existing ${scenario} submission error and retains the draft`, async ({ page }) => {
    await page.route('https://api.web3forms.com/submit', route => scenario === 'provider'
      ? route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, json: { success: false } })
      : route.abort('failed'));
    await prepareSubmission(page);
    const form = page.locator('#contact-form');
    const error = page.locator('#contact-error');
    const message = error.locator('.contact-error-message');
    await form.evaluate((element: HTMLFormElement) => element.requestSubmit());
    await expect(error).toBeVisible();
    await expect(message).toHaveText(scenario === 'provider' ? 'Pesan gagal dikirim. Coba lagi.' : 'Gagal terhubung. Coba lagi.');
    await showTools(page);
    await page.locator('[data-film-language="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(error).toBeVisible();
    await expect(message).toHaveText(scenario === 'provider' ? 'Message could not be sent. Try again.' : 'Connection failed. Try again.');
    await expect(form.locator('#contact-name')).toHaveValue('Alya');
    await expect(form.locator('#contact-message')).toHaveValue('A project request');
    await expect(form.locator('#contact-consent')).toBeChecked();
    await page.locator('[data-film-language="id"]').click();
    await expect(message).toHaveText(scenario === 'provider' ? 'Pesan gagal dikirim. Coba lagi.' : 'Gagal terhubung. Coba lagi.');
  });
}

test('preserves all simultaneous mid-film state and element identities across a language swap', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/id/?source=matrix#hubungi');
  await page.locator('[data-entry-tier="cinematic"]').click();
  await page.locator('[data-entry-start]').click();
  await page.locator('#contact-name').fill('Matrix visitor');
  await page.locator('#contact-contact').fill('matrix@example.com');
  await page.locator('#contact-message').fill('A draft that must survive');
  await page.locator('#contact-consent').check();
  const stage = page.locator('[data-film-stage]');
  await stage.evaluate(node => node.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
  await expect(stage).toHaveAttribute('data-film-progress', '0.375');
  await page.locator('[data-hold-trigger="menu"]').click();
  const menu = page.locator('[data-hold-panel="menu"]');
  await expect(menu).toBeVisible();
  const cc = menu.locator('[data-chrome="cc"]');
  await cc.click();
  await expect(cc).toHaveAttribute('aria-pressed', 'true');
  const tier = menu.getByRole('button', { name: 'Cinematic / Lite' });
  await tier.press('Enter');
  await expect(tier).toHaveAttribute('aria-pressed', 'true');
  const activeCue = page.locator('.film-text.caption-active');
  await expect(activeCue).toHaveAttribute('data-beat', 'III.1');
  await expect(activeCue.locator('[data-revealed]')).not.toHaveCount(0);
  const language = menu.locator('[data-film-language="en"]');
  await language.focus();
  await expect(language).toBeFocused();
  const before = await page.evaluate(() => {
    const selectors = ['[data-film-stage]', '[data-film-stage] canvas', '#contact-form', '#contact-name', '#contact-contact', '#contact-message', '#contact-consent', '[data-hold-panel="menu"]', '[data-chrome="cc"]', '[data-film-language="en"]', '.film-text.caption-active', '.film-text.caption-active [data-caption-page]', '.film-text.caption-active [data-caption-word]', '.terminal-screen'];
    const nodes = selectors.map(selector => document.querySelector(selector));
    if (nodes.some(node => !node)) throw new Error('A matrix element was missing before the switch');
    (window as any).matrixNodes = nodes;
    (window as any).matrixExistingElements = Array.from(document.querySelectorAll('button, input, textarea, a, .film-text, [data-caption-page], [data-caption-word], canvas, .terminal-screen'));
    return { progress: document.querySelector<HTMLElement>('[data-film-stage]')!.dataset.filmProgress, scroll: window.scrollY, history: history.length };
  });
  await language.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(language).toBeFocused();
  await expect(language).toHaveAttribute('aria-pressed', 'true');
  await expect(menu).toBeVisible();
  await expect(page.locator('[data-hold-trigger="menu"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(cc).toHaveAttribute('aria-pressed', 'true');
  await expect(tier).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-tier', 'lite');
  await expect(stage).toHaveAttribute('data-film-progress', before.progress!);
  await expect(page.locator('#contact-name')).toHaveValue('Matrix visitor');
  await expect(page.locator('#contact-contact')).toHaveValue('matrix@example.com');
  await expect(page.locator('#contact-message')).toHaveValue('A draft that must survive');
  await expect(page.locator('#contact-consent')).toBeChecked();
  await expect(activeCue).toHaveClass(/caption-active/);
  await expect(activeCue.locator('[data-revealed]')).not.toHaveCount(0);
  await expect(page.locator('.terminal-screen')).toHaveText(await page.locator('[data-i18n="film.mirror.three"]').textContent() ?? '');
  await expect(page).toHaveURL(/\/en\/\?source=matrix#hubungi$/);
  const after = await page.evaluate(() => {
    const nodes = (window as any).matrixNodes as Element[];
    const selectors = ['[data-film-stage]', '[data-film-stage] canvas', '#contact-form', '#contact-name', '#contact-contact', '#contact-message', '#contact-consent', '[data-hold-panel="menu"]', '[data-chrome="cc"]', '[data-film-language="en"]', '.film-text.caption-active', '.film-text.caption-active [data-caption-page]', '.film-text.caption-active [data-caption-word]', '.terminal-screen'];
    const existing = (window as any).matrixExistingElements as Element[];
    return { same: selectors.map((selector, index) => document.querySelector(selector) === nodes[index]), allConnected: existing.every(node => node.isConnected), scroll: window.scrollY, history: history.length };
  });
  expect(after.same).toEqual(Array(14).fill(true));
  expect(after.allConnected).toBe(true);
  expect(after.scroll).toBe(before.scroll);
  expect(after.history).toBe(before.history);
});

test('switches the film in place and restores the cached initial language', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/film-copy/')) requests.push(request.url()); });
  await page.goto('/id/?source=test#film-ending');
  await page.locator('[data-entry-start]').click();
  const input = page.locator('#contact-name');
  await input.fill('Visitor');
  await page.evaluate(() => { (window as any).originalStage = document.querySelector('[data-film-stage]'); });
  const history = await page.evaluate(() => window.history.length);
  await showTools(page);
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveURL(/\/en\/\?source=test#film-ending$/);
  await expect(input).toHaveValue('Visitor');
  expect(await page.evaluate(() => document.querySelector('[data-film-stage]') === (window as any).originalStage)).toBe(true);
  await page.locator('[data-film-language="id"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  expect(requests).toHaveLength(1);
  expect(await page.evaluate(() => window.history.length)).toBe(history);
});

test('English entry requests Indonesian only after switching and returns from cache', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/film-copy/')) requests.push(new URL(request.url()).pathname); });
  await page.goto('/en/');
  await page.locator('[data-entry-start]').click();
  expect(requests).toEqual([]);
  await showTools(page);
  await page.locator('[data-film-language="id"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(requests).toEqual(['/film-copy/id.json']);
});

test('failed and malformed resources leave the page unchanged and can be retried', async ({ page }) => {
  let attempts = 0;
  await page.route('**/film-copy/en.json', async route => {
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503, body: 'unavailable' });
    if (attempts === 2) return route.fulfill({ json: { 'entry.title': 'incomplete' } });
    return route.continue();
  });
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  const title = await page.title();
  await showTools(page);
  for (let i = 1; i <= 2; i++) {
    await page.locator('[data-film-language="en"]').click();
    await expect.poll(() => attempts).toBe(i);
    await page.waitForTimeout(50);
    await expect(page.locator('html')).toHaveAttribute('lang', 'id');
    expect(await page.title()).toBe(title);
    await expect(page).toHaveURL(/\/id\/$/);
  }
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(attempts).toBe(3);
});

test('rejects a resource with a malformed canonical URL before updating the DOM', async ({ page }) => {
  let attempts = 0;
  await page.route('**/film-copy/en.json', async route => {
    if (++attempts > 1) return route.continue();
    const response = await route.fetch();
    const copy = await response.json();
    copy['seo.canonical'] = 'not-a-canonical-url';
    await route.fulfill({ json: copy });
  });
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await showTools(page);
  const heading = await page.locator('[data-i18n="entry.title"]').textContent();
  await Promise.all([
    page.waitForResponse('**/film-copy/en.json'),
    page.locator('[data-film-language="en"]').click(),
  ]);
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.locator('[data-i18n="entry.title"]')).toHaveText(heading!);
  await expect(async () => {
    await page.locator('[data-film-language="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en', { timeout: 500 });
  }).toPass({ timeout: 5000 });
  expect(attempts).toBe(2);
  await expect(page.locator('[data-i18n="entry.title"]')).toHaveText('Tonight, you are Jun.');
});

test('a late translation cannot undo a newer language choice', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  await page.route('**/film-copy/en.json', async route => { requested = true; await gate; await route.continue(); });
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await showTools(page);
  await page.locator('[data-film-language="en"]').click();
  await expect.poll(() => requested).toBe(true);
  await page.locator('[data-film-language="id"]').click();
  release();
  await page.waitForResponse('**/film-copy/en.json');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page).toHaveURL(/\/id\/$/);
});

test('preserves CC and active caption identity while translating metadata and monitor', async ({ page }) => {
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await showTools(page);
  await page.locator('[data-chrome="cc"]').click();
  const cue = page.locator('[data-i18n="film.scene.one"]');
  await cue.evaluate(node => { (window as any).cue = node; });
  const progress = await page.locator('[data-film-stage]').getAttribute('data-film-progress');
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('[data-chrome="cc"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(cue).toContainText('[Scene:');
  await expect(cue).toHaveClass(/caption-active/);
  expect(await cue.evaluate(node => node === (window as any).cue)).toBe(true);
  expect(await page.locator('[data-film-stage]').getAttribute('data-film-progress')).toBe(progress);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/en\/$/);
  await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-monitor-text', await page.locator('[data-i18n="film.mirror.three"]').textContent() ?? '');
  await expect(page.locator('.terminal-screen')).toHaveText(await page.locator('[data-i18n="film.mirror.three"]').textContent() ?? '');
});

test('switching mid-film preserves scroll position and the visible monitor text', async ({ page }) => {
  await useLegacyFilm(page);
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  await stage.evaluate(node => node.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
  await expect(stage).toHaveAttribute('data-film-progress', '0.375');
  await expect(page.locator('.terminal-screen')).toBeVisible();
  await showTools(page);
  const scroll = await page.evaluate(() => window.scrollY);
  const progress = await stage.getAttribute('data-film-progress');
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  await expect(page.locator('.terminal-screen')).toHaveText(await page.locator('[data-i18n="film.mirror.three"]').textContent() ?? '');
});

test('keeps a focused language control and menu hold in place', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await page.locator('[data-hold-trigger="menu"]').click();
  const menu = page.locator('[data-hold-panel="menu"]');
  const button = menu.locator('[data-film-language="en"]');
  const stage = page.locator('[data-film-stage]');
  const progress = await stage.getAttribute('data-film-progress');
  await button.focus();
  await expect(button).toBeFocused();
  await button.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(button).toBeFocused();
  await expect(menu).toBeVisible();
  await expect(stage).toHaveAttribute('data-film-progress', progress!);
});

test('updates a live validation message without clearing form values', async ({ page }) => {
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  const input = page.locator('#contact-name');
  await page.locator('#contact-message').fill('My draft');
  await input.focus();
  await input.blur();
  const message = page.locator('#name-error');
  await expect(message).not.toBeEmpty();
  const original = await message.textContent();
  await showTools(page);
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(message).not.toHaveText(original!);
  await expect(input).toHaveValue('');
  await expect(page.locator('#contact-message')).toHaveValue('My draft');
});

test('contact validation does not overwrite the form-wide error container', async ({ page }) => {
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  await page.locator('#contact-contact').fill('bad');
  await page.locator('#contact-contact').blur();
  await expect(page.locator('#contact-error .contact-error-message')).toHaveCount(1);
  await expect(page.locator('#contact-contact')).toHaveAttribute('aria-describedby', 'contact-field-error');
  await showTools(page);
  await page.locator('[data-film-language="en"]').click();
  await expect(page.locator('#contact-field-error')).not.toBeEmpty();
});
