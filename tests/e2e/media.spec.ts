// `/media/*` through `wrangler dev` (local R2 seeded by scripts/seed-local-r2.ts).
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const SMOKE_BODY = 'ping\n'; // keep in sync with scripts/seed-local-r2.ts

test('/media/smoke/ping.bin → 200 with stored bytes and immutable caching', async ({ request }) => {
  const response = await request.get('/media/smoke/ping.bin');
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe(SMOKE_BODY);
  const headers = response.headers();
  expect(headers['cache-control']).toBe('public, max-age=31536000, immutable');
  expect(headers['content-type']).toBe('application/octet-stream');
  expect(headers['etag']).toMatch(/^"[0-9a-f]+"$/);
  expect(headers['accept-ranges']).toBe('bytes');
  expect(headers['set-cookie']).toBeUndefined();
});

test('/media range request → 206', async ({ request }) => {
  const response = await request.get('/media/smoke/ping.bin', { headers: { Range: 'bytes=0-1' } });
  expect(response.status()).toBe(206);
  expect(await response.text()).toBe('pi');
  expect(response.headers()['content-range']).toBe(`bytes 0-1/${SMOKE_BODY.length}`);
});

test('/media missing key → 404', async ({ request }) => {
  const response = await request.get('/media/smoke/does-not-exist.bin');
  expect(response.status()).toBe(404);
});

test('development HUD reports resource timing transfer sizes for real media fetches', async ({ page }) => {
  const source = readFileSync('src/film/adapters/media-hud.ts', 'utf8');
  const script = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  await page.route('**/__hud-test.js', route => route.fulfill({ contentType: 'text/javascript', body: script }));
  await page.goto('/id/');
  const result = await page.evaluate(async () => {
    const url = `/media/smoke/ping.bin?hud-test=${Date.now()}`;
    const since = performance.now();
    await (await fetch(url)).arrayBuffer();
    await (await fetch(url)).arrayBuffer();
    const modulePath = '/__hud-test.js';
    const { mountMediaHud } = await import(modulePath);
    let variant = { tier: '540', aspect: '16x9' };
    const player = { requestedUrls: () => [url], stats: () => ({ decodedBytes: 0, requests: 2 }), variant: () => variant };
    const decoder = { samples: () => [], path: () => 'main' };
    const hud = mountMediaHud(window, player, decoder, since);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const entries = performance.getEntriesByName(new URL(url, location.href).href) as PerformanceResourceTiming[];
    const expected = entries.reduce((sum, entry) => sum + entry.transferSize, 0);
    const text = document.querySelector<HTMLElement>('[data-media-hud]')!.textContent;
    variant = { tier: '720', aspect: '9x16' };
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const updated = document.querySelector<HTMLElement>('[data-media-hud]')!.textContent;
    hud.destroy();
    return { expected, entries: entries.length, text, updated };
  });
  expect(result.entries).toBe(2);
  expect(result.expected).toBeGreaterThan(0);
  expect(result.text).toContain(`transfer bytes ${result.expected}`);
  expect(result.text).toContain('tier 540 aspect 16x9');
  expect(result.updated).toContain('tier 720 aspect 9x16');
  expect(result.updated).toContain(`transfer bytes ${result.expected}`);
});
