import type { Page } from '@playwright/test';

/** Exercise legacy placeholder behavior explicitly without requesting unpublished media. */
export async function useLegacyFilm(page: Page) {
  await page.route(/\/(id|en)\/$/, async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/data-manifest="([^"]*)"/, (_match, encoded: string) => {
      const manifest = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
      const shots = manifest.shots.map(({ id, frameCount, authoringFps, monitorFrames, ambient }: any) => ({ id, frameCount, authoringFps, ...(monitorFrames ? { monitorFrames } : {}), ...(ambient ? { ambient } : {}) }));
      return `data-manifest="${JSON.stringify({ schemaVersion: 1, mediaVersion: 'placeholder-v1', assetTier: 'placeholder', shots }).replaceAll('"', '&quot;')}"`;
    });
    await route.fulfill({ response, body: html });
  });
}
