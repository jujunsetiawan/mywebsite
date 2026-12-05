import { test, type Page } from '@playwright/test';

// Known-good 32×32 AVIF produced by libaom. A probe independent of the playback
// fixtures prevents fixture regressions from being mistaken for missing support.
const sample = 'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAdAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAgAAAAIAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAlbWRhdAoGGBE/9sAgMhMYAAAAUAAAAALl1tYoHwKL8RaA';

/** Keep the AVIF tests required everywhere except a probed Windows WebKit codec gap. */
export async function requireAvifBitmap(page: Page, browserName: string): Promise<void> {
  if (process.platform !== 'win32' || browserName !== 'webkit') return;
  const unsupported = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    if (typeof createImageBitmap !== 'function') return true;
    try {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/avif' }));
      bitmap.close();
      return false;
    } catch (error) {
      if (error instanceof DOMException && ['InvalidStateError', 'EncodingError'].includes(error.name)) return true;
      throw error;
    }
  }, sample);
  test.skip(unsupported, 'This Windows Playwright WebKit cannot decode the known-good AVIF bitmap probe');
}
