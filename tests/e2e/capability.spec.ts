import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireAvifBitmap } from './avif-codec.ts';
const manifestFile = JSON.parse(readFileSync('content/asset-manifest.json', 'utf8')) as typeof import('../../content/asset-manifest.json');

let frame: Buffer;
function sampleFrame() {
  if (frame) return frame;
  const dir = mkdtempSync(join(tmpdir(), 'film-bench-'));
  try {
    const output = join(dir, 'frame.avif');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=1280x720', '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', '-still-picture', '1', output]);
    frame = readFileSync(output);
    return frame;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function servePackedFrames(page: Page, gate?: Promise<void>, sample: 'valid' | 'corrupt' | 'invalid-manifest' = 'valid') {
  const frame = sampleFrame();
  const packed = Buffer.concat([frame, frame, frame]);
  const manifest = structuredClone(manifestFile);
  manifest.bench.totalBytes = packed.length;
  manifest.bench.slices = [0, 1, 2].map(index => ({ offset: index * frame.length, length: frame.length }));
  if (sample === 'invalid-manifest') manifest.bench.slices = [];
  await page.route('**/id/', async route => {
    const response = await route.fetch();
    let body = (await response.text()).replace(/data-manifest="[^"]*"/, `data-manifest="${JSON.stringify(manifest).replaceAll('"', '&quot;')}"`);
    // Functional tests exercise real decoding without grading the CI host's
    // performance. The unit decision table and standalone timeout test use defaults.
    if (sample === 'valid') body = body.replace(/data-capability-policy="[^"]*"/, 'data-capability-policy="{&quot;maxMeanMs&quot;:1000,&quot;deadlineMs&quot;:10000}"');
    await route.fulfill({ response, body });
  });
  const paths: string[] = [];
  await page.route('**/media/**', async route => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    if (path.includes('/bench/')) {
      await gate;
      return route.fulfill({ body: sample === 'corrupt' ? Buffer.alloc(packed.length) : packed, contentType: 'application/octet-stream' });
    }
    if (path.includes('/frames/')) {
      const act = path.split('/').at(-1)!.split('.')[0];
      const aspect = path.includes('/9x16/') ? '9x16' : '16x9';
      const shots = manifest.shots.filter(shot => shot.act === act).map(shot => ({ id: shot.id, frameCount: shot.frameCount,
        frames: Array.from({ length: shot.frameCount }, (_, index) => ({ index, quad: null, slices: ['540', '720', '1080'].map(tier => ({ tier, chunk: 0, offset: 0, length: 1 })) })) }));
      return route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect, shots } });
    }
    return route.fulfill({ status: 404 });
  });
  return paths;
}

test('packed AVIF decoding chooses the Cinematic asset tier for the stage', async ({ page, browserName }) => {
  await requireAvifBitmap(page, browserName);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: false } });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, transfer?: Transferable[] | StructuredSerializeOptions) {
      if ((message as { kind?: string } | null)?.kind === 'benchmark') {
        this.addEventListener('message', event => {
          document.documentElement.dataset.testBenchmarkMean = String(event.data.meanMs);
        }, { once: true });
      }
      Reflect.apply(post, this, transfer === undefined ? [message] : [message, transfer]);
    };
  });
  const paths = await servePackedFrames(page);
  const started = page.waitForEvent('worker');
  await page.goto('/id/');
  const worker = await started;
  if (page.workers().includes(worker)) await worker.waitForEvent('close');
  const mean = await page.locator('html').getAttribute('data-test-benchmark-mean');
  expect(mean, 'expected an actual numeric result from the AVIF decode worker').toMatch(/^\d+(?:\.\d+)?$/);
  const cinematic = page.locator('[data-entry-tier="cinematic"]');
  await expect(cinematic).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-entry-tier-help]')).toBeHidden();
  await page.locator('[data-entry-start]').click();
  const tier = Math.min(page.viewportSize()!.width, page.viewportSize()!.height) === 390 ? '720' : '1080';
  await expect.poll(() => paths.some(path => path.includes(`/${tier}/chunk-`) && !path.includes('/bench/'))).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
  expect(paths.filter(path => path.includes('/bench/'))).toHaveLength(1);
});

test('early Enter stays at the current playhead when the automatic fallback arrives', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let requests = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/bench/**', async route => {
    requests++;
    await gate;
    await route.fulfill({ status: 503 }).catch(() => {});
  });
  try {
    await page.goto('/id/');
    await page.locator('[data-entry-start]').click();
    await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
    const stage = page.locator('[data-film-stage]');
    await stage.evaluate(node => node.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
    await expect(stage).toHaveAttribute('data-film-progress', '0.375');
    release();
    await expect(page.locator('html')).toHaveAttribute('data-tier', 'lite');
    await expect(stage).toHaveAttribute('data-film-progress', '0.375');
    expect(requests).toBe(1);
  } finally { release(); }
});

for (const sample of ['corrupt', 'invalid-manifest', 'valid'] as const) test(`Entry recommends Lite with ${sample === 'valid' ? 'Save-Data' : sample}`, async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (sample === 'valid') {
    await requireAvifBitmap(page, browserName);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
      Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
    });
  }
  const paths = await servePackedFrames(page, undefined, sample);
  await page.goto('/id/');
  await expect(page.locator('[data-entry-tier="lite"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-entry-tier-help]')).toBeVisible();
  const scene = page.locator('[data-entry-scene]');
  await expect.poll(() => scene.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(1);
  if (sample === 'invalid-manifest') expect(paths).toEqual([]);
  await page.locator('[data-entry-tier="lite"]').click();
  await expect(page.locator('[data-entry-tier-help]')).toBeHidden();
  await page.locator('[data-entry-start]').click();
  await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-activated', '');
});

test('a late benchmark preserves the chrome override and playhead', async ({ page, browserName }) => {
  await requireAvifBitmap(page, browserName);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const paths = await servePackedFrames(page, gate);
  try {
    await page.goto('/id/');
    await page.locator('[data-entry-skip]').click();
    const toggle = page.locator('[data-chrome="tier"]');
    await toggle.click();
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-film-progress', '0.75');
    const layerCount = () => paths.filter(path => path.includes('/act-five/16x9/lite-')).length;
    await expect.poll(layerCount).toBe(4);
    const probe = page.waitForEvent('worker');
    release();
    const worker = await probe;
    await new Promise<void>(resolve => {
      if (!page.workers().includes(worker)) resolve();
      else worker.once('close', () => resolve());
    });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(stage).toHaveAttribute('data-film-progress', '0.75');
    expect(layerCount()).toBe(4);
    await toggle.click();
    await expect.poll(() => paths.some(path => path.includes('/1080/chunk-'))).toBe(true);
    expect(paths.filter(path => path.includes('/bench/'))).toHaveLength(1);
  } finally { release(); }
});

test('timed-out benchmark recommends Lite and the pair is keyboard operable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let requests = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/bench/**', async route => {
    requests++;
    await gate;
    await route.abort().catch(() => {});
  });
  try {
    await page.goto('/id/');
    const pair = page.getByRole('group', { name: 'Versi film' });
    const lite = pair.getByRole('button', { name: 'Lite', exact: true });
    const cinematic = pair.getByRole('button', { name: 'Cinematic', exact: true });
    await expect(lite).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Kami pilihkan Lite agar lancar di perangkatmu. Bisa diganti kapan saja.')).toBeVisible();
    await cinematic.focus();
    await page.keyboard.press('Space');
    await expect(cinematic).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
    expect(requests).toBe(1);
  } finally { release(); }
});

test('page teardown aborts the benchmark before its deadline', async ({ page }) => {
  await page.route('**/id/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/data-capability-policy="[^"]*"/, 'data-capability-policy="{&quot;deadlineMs&quot;:60000}"');
    return route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (typeof input === 'string' && input.includes('/bench/')) {
        init?.signal?.addEventListener('abort', () => { document.documentElement.dataset.testBenchAborted = ''; }, { once: true });
      }
      return fetch(input, init);
    };
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/bench/**', async route => {
    await gate;
    await route.abort().catch(() => {});
  });
  try {
    const request = page.waitForRequest('**/bench/**');
    await page.goto('/id/');
    await request;
    const root = page.locator('html');
    await expect(root).not.toHaveAttribute('data-test-bench-aborted');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await expect(root).toHaveAttribute('data-test-bench-aborted', '', { timeout: 1000 });
    await expect(root).toHaveAttribute('data-tier', 'cinematic');
  } finally { release(); }
});
