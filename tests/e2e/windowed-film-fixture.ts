import { test as base } from '@playwright/test';

// Keep scripted scroll, compact viewports, and Escape-based dialog tests independent
// of the browser's fullscreen transition. fullscreen.spec.ts uses native fullscreen.
export const test = base.extend<{ windowedFilm: void }>({
  windowedFilm: [async ({ page }, use) => {
    await page.addInitScript(() => {
      Object.defineProperty(document, 'fullscreenEnabled', { value: true });
      HTMLElement.prototype.requestFullscreen = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
    });
    await use();
  }, { auto: true }],
});
