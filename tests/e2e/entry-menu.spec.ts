import { expect, test, type Page } from '@playwright/test';

async function trackPlayback(page: Page) {
  await page.addInitScript(() => {
    const calls: string[] = [];
    const metrics = { sources: 0 };
    Object.assign(window, { audioCalls: calls, audioMetrics: metrics });
    const Native = window.AudioContext;
    if (!Native) {
      // The Windows WebKit build does not expose Web Audio. Exercise the UI wiring
      // there with an injected context; Chromium uses the real graph below.
      Object.assign(window, { AudioContext: class extends EventTarget {
        state = 'suspended';
        destination = {};
        async resume() { calls.push('resume'); this.state = 'running'; }
        async suspend() { this.state = 'suspended'; }
        async close() { calls.push('close'); this.state = 'closed'; }
        createBuffer(_channels: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
        createBufferSource() {
          metrics.sources++;
          return { connect() {}, disconnect() {}, start: () => calls.push('play'), stop: () => calls.push('stop') };
        }
      } });
      return;
    }
    const resume = Native.prototype.resume;
    const close = Native.prototype.close;
    const source = Native.prototype.createBufferSource;
    Native.prototype.resume = function () { calls.push('resume'); return resume.call(this); };
    Native.prototype.close = function () { calls.push('close'); return close.call(this); };
    Native.prototype.createBufferSource = function () {
      metrics.sources++;
      const node = source.call(this);
      const { start, stop } = node;
      node.start = (...args) => { start.apply(node, args); calls.push('play'); };
      node.stop = (...args) => { stop.apply(node, args); calls.push('stop'); };
      return node;
    };
  });
  return () => page.evaluate(() => (window as Window & { audioCalls?: string[] }).audioCalls);
}

test('the compact entry keeps controls reachable and backdrop independent of the playhead', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 430 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/en/');
  const entry = page.getByRole('dialog');
  const stage = page.locator('[data-film-stage]');
  const progress = await stage.getAttribute('data-film-progress');
  const scene = entry.locator('[data-entry-scene]');
  const animations = () => scene.evaluate(el => el.getAnimations({ subtree: true })
    .map(animation => (animation.effect as KeyframeEffect).target?.getAttribute('class')));
  const start = entry.locator('[data-entry-start]');
  await expect(start).toBeInViewport();
  expect((await start.boundingBox())!.width).toBeGreaterThan((await entry.locator('[data-entry-sound]').boundingBox())!.width);
  await entry.locator('[data-entry-tier="cinematic"]').click();
  await expect.poll(async () => (await animations()).length).toBeGreaterThan(1);
  await entry.locator('[data-entry-tier="lite"]').click();
  await expect.poll(animations).toEqual(['entry-scene-rain']);
  expect(await scene.locator('.entry-scene-rain').evaluate(rain => {
    const animation = rain.getAnimations()[0]!;
    animation.pause();
    animation.currentTime = Number(animation.effect!.getTiming().duration) - 1;
    const layer = rain.getBoundingClientRect();
    const scene = rain.parentElement!.getBoundingClientRect();
    return layer.left <= scene.left && layer.top <= scene.top && layer.right >= scene.right && layer.bottom >= scene.bottom;
  })).toBe(true);
  await entry.locator('[data-entry-motion]').click();
  await expect.poll(animations).toEqual([]);
  expect(await stage.getAttribute('data-film-progress')).toBe(progress);
  await expect(entry).toBeVisible();
  for (const link of await entry.getByRole('link').all()) {
    await link.focus();
    await expect(link).toBeInViewport();
  }
});

test('the no-JavaScript entry shows static artwork even with full OS motion', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, reducedMotion: 'no-preference' });
  try {
    const page = await context.newPage();
    await page.goto('/en/');
    const scene = page.locator('[data-entry-scene]');
    await expect(scene).toBeVisible();
    for (const layer of await scene.locator(':scope > *').all()) await expect(layer).toHaveCSS('animation-name', 'none');
  } finally { await context.close(); }
});

test('fresh Start resumes during the trusted click without creating a menu source', async ({ page }) => {
  const entries = await trackPlayback(page);
  await page.goto('/en/');
  await page.evaluate(() => {
    document.addEventListener('click', event => {
      if (!(event.target as Element).closest('[data-entry-start]')) return;
      const calls = (window as Window & { audioCalls?: string[] }).audioCalls;
      document.documentElement.dataset.startGesture = event.isTrusted ? (calls?.join(',') ?? 'missing') : 'untrusted';
    });
  });
  expect(await entries()).toEqual([]);
  await page.locator('[data-entry-start]').click();
  await expect(page.locator('html')).toHaveAttribute('data-start-gesture', 'resume');
  await expect(page.locator('[data-act-one]')).toBeFocused();
  expect(await entries()).toEqual(['resume']);
  expect(await page.evaluate(() => (window as Window & { audioMetrics?: { sources: number } }).audioMetrics?.sources)).toBe(0);
});

test('sound is silent on load, can play and mute while focused, and stays muted on Start', async ({ page }) => {
  const entries = await trackPlayback(page);
  await page.goto('/en/');
  const sound = page.locator('[data-entry-sound]');
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-entry-tier="lite"]').click();
  expect(await entries()).toEqual([]);
  await sound.press('Enter');
  await expect(page.locator('[data-entry-sound-status]')).toHaveText('Ambient sound is on.');
  await expect(sound).toBeFocused();
  expect(await entries()).toEqual(['resume', 'play']);
  await sound.press('Enter');
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-entry-start]').press('Enter');
  await expect(page.locator('[data-act-one]')).toBeFocused();
  expect(await entries()).toEqual(['resume', 'play', 'stop']);
});

test('playback denial is localized, retryable, and does not block Start', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { AudioContext: class extends EventTarget {
      async resume() { throw new Error('denied'); }
      async close() {}
    } });
  });
  await page.goto('/id/');
  const sound = page.locator('[data-entry-sound]');
  await sound.click();
  await expect(page.locator('[data-entry-sound-status]')).toHaveText('Suara tidak tersedia. Coba lagi.');
  await expect(sound).toBeEnabled();
  await page.locator('[data-entry-start]').click();
  await expect(page.locator('[data-act-one]')).toBeFocused();
});

for (const [action, target] of [['skip', '[data-act-five]'], ['contact', '[data-offer-heading]']] as const) {
  test(`${action} silences the loop and focuses its destination`, async ({ page }) => {
    const entries = await trackPlayback(page);
    await page.goto('/en/');
    await page.locator('[data-entry-sound]').press('Enter');
    await expect.poll(entries).toEqual(['resume', 'play']);
    const link = page.locator(`[data-entry-${action}]`);
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(target)).toBeFocused();
    expect(await entries()).toEqual(['resume', 'play', 'stop']);
  });
}

test('BFCache page lifecycle restores one enabled loop and closes only on final teardown', async ({ page }) => {
  const entries = await trackPlayback(page);
  await page.goto('/en/');
  await page.locator('[data-entry-sound]').press('Enter');
  await expect.poll(entries).toEqual(['resume', 'play']);
  const lifecycle = (type: 'pagehide' | 'pageshow', persisted: boolean) => page.evaluate(([type, persisted]) => {
    window.dispatchEvent(new PageTransitionEvent(type, { persisted }));
  }, [type, persisted] as const);
  await lifecycle('pagehide', true);
  expect(await entries()).toEqual(['resume', 'play', 'stop']);
  await lifecycle('pageshow', true);
  await expect.poll(entries).toEqual(['resume', 'play', 'stop', 'resume', 'play']);
  await lifecycle('pagehide', false);
  expect(await entries()).toEqual(['resume', 'play', 'stop', 'resume', 'play', 'stop', 'close']);
});

test('document visibility pauses and restores exactly one menu loop', async ({ page }) => {
  const entries = await trackPlayback(page);
  await page.goto('/en/');
  await page.locator('[data-entry-sound]').press('Enter');
  await expect.poll(entries).toEqual(['resume', 'play']);
  const visibility = (hidden: boolean) => page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await visibility(true);
  expect(await entries()).toEqual(['resume', 'play', 'stop']);
  await visibility(false);
  await expect.poll(entries).toEqual(['resume', 'play', 'stop', 'resume', 'play']);
});
