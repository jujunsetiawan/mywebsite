import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireAvifBitmap } from './avif-codec.ts';
import ts from 'typescript';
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

function adaptiveFrames(aspect: '16x9' | '9x16', from: '1080' | '720', to: '720' | '540') {
  const variant = manifestFile.shots[0]!.aspects.find(entry => entry.aspect === aspect)!;
  const dir = mkdtempSync(join(tmpdir(), 'film-adaptive-'));
  try {
    return Object.fromEntries([[from, 'blue'], [to, 'red'], ['plate', 'lime']].map(([key, color]) => {
      const { width, height } = variant.tiers.find(entry => entry.tier === (key === 'plate' ? '540' : key))!;
      const output = join(dir, `${key}.avif`);
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=${color}:s=${width}x${height}`, '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', '-still-picture', '1', output]);
      return [key!, readFileSync(output)];
    }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const [aspect, from, to] of [['16x9', '1080', '720'], ['9x16', '720', '540']] as const) {
  test(`adaptive ${aspect} swaps ${from} → ${to} behind a plate and resets on manual retry`, async ({ page, browserName }) => {
    await requireAvifBitmap(page, browserName);
    await page.setViewportSize(aspect === '16x9' ? { width: 1440, height: 900 } : { width: 600, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // Exercise the actual island with its development-only HUD on the preview server.
    await page.route('**/_astro/index.astro*js', route => route.fulfill({ contentType: 'text/javascript', body: `import { mountIsland } from '/__film/island.ts'; mountIsland(document);` }));
    for (const [pattern, directory] of [['**/__film/**/*.ts', 'src/film'], ['**/content/caption-pages.ts', 'src/content']] as const) {
      await page.route(pattern, route => {
        const path = new URL(route.request().url()).pathname.split('/').slice(2).join('/');
        const source = readFileSync(join(directory, path), 'utf8').replaceAll('import.meta.env.DEV', 'true');
        return route.fulfill({ contentType: 'text/javascript', body: ts.transpileModule(source, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText });
      });
    }
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
      Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: false } });
      const nativeNow = performance.now.bind(performance);
      let drawDelay = 0;
      // Add measured paint time without slowing unrelated network/decoder work.
      performance.now = () => nativeNow() + drawDelay;
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (...args: unknown[]) {
        Reflect.apply(draw, this, args);
        if (this.canvas.closest('[data-film-stage][data-slow-draw]')) drawDelay = Math.min(1500, drawDelay + 50);
      };
    });
    const frames = adaptiveFrames(aspect, from, to);
    const bench = sampleFrame();
    const manifest = structuredClone(manifestFile);
    manifest.bench.totalBytes = bench.length * 3;
    manifest.bench.slices = [0, 1, 2].map(index => ({ offset: index * bench.length, length: bench.length }));
    for (const shot of manifest.shots) {
      for (const variant of shot.aspects.find(entry => entry.aspect === aspect)!.tiers) {
        const frame = frames[variant.tier];
        if (frame) { variant.chunkBytes[0] = frame.length; variant.totalBytes = variant.chunkBytes.reduce((a, b) => a + b, 0); }
      }
    }
    await page.route(/\/id\/\?hud=1$/, async route => {
      const response = await route.fetch();
      const attr = (value: unknown) => JSON.stringify(value).replaceAll('"', '&quot;');
      const body = (await response.text()).replace(/data-manifest="[^"]*"/, `data-manifest="${attr(manifest)}"`)
        .replace(/data-capability-policy="[^"]*"/, `data-capability-policy="${attr({ maxMeanMs: 1000, deadlineMs: 10000, scrubWindowMs: 160 })}"`)
        .replace('data-film-stage', 'data-film-stage data-asset-not-ready-timeout-ms="30000"');
      return route.fulfill({ response, body });
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let releasePlate!: () => void;
    const plateGate = new Promise<void>(resolve => { releasePlate = resolve; });
    const paths: string[] = [];
    await page.route('**/media/**', async route => {
      const path = new URL(route.request().url()).pathname;
      paths.push(path);
      if (path.includes('/bench/')) return route.fulfill({ body: Buffer.concat([bench, bench, bench]) });
      if (path.includes('/frames/')) {
        const act = path.split('/').at(-1)!.split('.')[0];
        const shots = manifest.shots.filter(shot => shot.act === act).map(shot => ({ id: shot.id, frameCount: shot.frameCount,
          frames: Array.from({ length: shot.frameCount }, (_, index) => ({ index, quad: null,
            slices: [from, to].map(tier => ({ tier, chunk: 0, offset: 0, length: frames[tier]!.length })) })) }));
        return route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect, shots } });
      }
      if (path.endsWith('/plate.avif')) {
        await plateGate;
        return route.fulfill({ body: frames.plate, contentType: 'image/avif' });
      }
      if (path.includes(`/${to}/chunk-`)) await gate;
      const tier = /\/(\d+)\/chunk-/.exec(path)?.[1];
      return tier && frames[tier] ? route.fulfill({ body: frames[tier] }) : route.fulfill({ status: 404 });
    });
    try {
      const probe = page.waitForEvent('worker', { timeout: 8000 });
      await page.goto('/id/?hud=1');
      const worker = await probe;
      if (page.workers().includes(worker)) await worker.waitForEvent('close');
      await page.locator('[data-entry-start]').click();
      const stage = page.locator('[data-film-stage]');
      const hud = page.locator('[data-media-hud]');
      const channel = (index: number) => stage.locator('canvas').evaluate((canvas: HTMLCanvasElement, i) =>
        canvas.getContext('2d')!.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[i], index);
      await expect.poll(() => channel(2)).toBeGreaterThan(220);
      await stage.evaluate(el => el.setAttribute('data-slow-draw', ''));
      await page.evaluate(async () => {
        for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
      });
      await expect(hud).not.toContainText('Cinematic downgrade:');
      await stage.evaluate(() => {
        const spacer = document.querySelector('[data-film-spacer]')!;
        window.scrollTo(0, scrollY + spacer.getBoundingClientRect().top + 20);
      });
      await expect(hud).toContainText(`Cinematic downgrade: ${from} → ${to}`);
      await stage.evaluate(el => el.removeAttribute('data-slow-draw'));
      await expect.poll(() => paths.some(path => path.includes(`/${aspect}/${to}/chunk-`))).toBe(true);
      const frozen = await stage.getAttribute('data-film-progress');
      expect(Number(frozen)).toBeGreaterThan(0);
      expect(await channel(2)).toBeGreaterThan(220); // No blank frame while the plate is late.
      releasePlate();
      await expect.poll(() => channel(1)).toBeGreaterThan(220);
      await stage.evaluate(() => window.scrollBy(0, 10));
      await expect(stage).toHaveAttribute('data-film-settled', 'false');
      await expect(stage).toHaveAttribute('data-film-progress', frozen!);
      await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
      expect(paths.filter(path => /\/(540|720|1080)\/chunk-/.test(path)).every(path => path.includes(`/${from}/`) || path.includes(`/${to}/`))).toBe(true);
      release();
      await expect.poll(() => channel(0)).toBeGreaterThan(220);
      await expect(stage).toHaveAttribute('data-film-settled', 'true');
      const toggle = page.locator('[data-chrome="tier"]');
      const settled = await stage.getAttribute('data-film-progress');
      await toggle.click();
      await expect(page.locator('html')).toHaveAttribute('data-tier', 'lite');
      await toggle.click();
      await expect.poll(() => channel(2)).toBeGreaterThan(220);
      await expect(hud).toContainText(`tier ${from} aspect ${aspect}`);
      await expect(stage).toHaveAttribute('data-film-progress', settled!);
      expect(paths.filter(path => path.includes('/bench/'))).toHaveLength(1);
    } finally { releasePlate(); release(); }
  });
}

test('adaptive downgrade degrades the stalled beat so scrolling resumes without the replacement', async ({ page, browserName }) => {
  await requireAvifBitmap(page, browserName);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/_astro/index.astro*js', route => route.fulfill({ contentType: 'text/javascript', body: `import { mountIsland } from '/__film/island.ts'; mountIsland(document);` }));
  for (const [pattern, directory] of [['**/__film/**/*.ts', 'src/film'], ['**/content/caption-pages.ts', 'src/content']] as const) {
    await page.route(pattern, route => {
      const path = new URL(route.request().url()).pathname.split('/').slice(2).join('/');
      const source = readFileSync(join(directory, path), 'utf8').replaceAll('import.meta.env.DEV', 'true');
      return route.fulfill({ contentType: 'text/javascript', body: ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText });
    });
  }
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: false } });
    const nativeNow = performance.now.bind(performance);
    let drawDelay = 0;
    performance.now = () => nativeNow() + drawDelay;
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args: unknown[]) {
      Reflect.apply(draw, this, args);
      if (this.canvas.closest('[data-film-stage][data-slow-draw]')) drawDelay = Math.min(1500, drawDelay + 50);
    };
  });
  const frames = adaptiveFrames('16x9', '1080', '720');
  const bench = sampleFrame();
  const manifest = structuredClone(manifestFile);
  manifest.bench.totalBytes = bench.length * 3;
  manifest.bench.slices = [0, 1, 2].map(index => ({ offset: index * bench.length, length: bench.length }));
  for (const shot of manifest.shots) {
    for (const variant of shot.aspects.find(entry => entry.aspect === '16x9')!.tiers) {
      const frame = frames[variant.tier];
      if (frame) { variant.chunkBytes[0] = frame.length; variant.totalBytes = variant.chunkBytes.reduce((a, b) => a + b, 0); }
    }
  }
  await page.route(/\/id\/\?hud=1$/, async route => {
    const response = await route.fetch();
    const attr = (value: unknown) => JSON.stringify(value).replaceAll('"', '&quot;');
    const body = (await response.text()).replace(/data-manifest="[^"]*"/, `data-manifest="${attr(manifest)}"`)
      .replace(/data-capability-policy="[^"]*"/, `data-capability-policy="${attr({ maxMeanMs: 1000, deadlineMs: 10000, scrubWindowMs: 160 })}"`)
      .replace('data-film-stage', 'data-film-stage data-asset-not-ready-timeout-ms="2000"');
    return route.fulfill({ response, body });
  });
  const paths: string[] = [];
  const stalled = new Promise<void>(() => {});
  await page.route('**/media/**', async route => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    if (path.includes('/bench/')) return route.fulfill({ body: Buffer.concat([bench, bench, bench]) });
    if (path.includes('/frames/')) {
      const act = path.split('/').at(-1)!.split('.')[0];
      const shots = manifest.shots.filter(shot => shot.act === act).map(shot => ({ id: shot.id, frameCount: shot.frameCount,
        frames: Array.from({ length: shot.frameCount }, (_, index) => ({ index, quad: null,
          slices: (['1080', '720'] as const).map(tier => ({ tier, chunk: 0, offset: 0, length: frames[tier]!.length })) })) }));
      return route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect: '16x9', shots } });
    }
    // Replacement chunks and the plate never resolve: only the per-beat fallback can unstick the film.
    if (path.includes('/720/chunk-') || path.endsWith('/plate.avif')) await stalled;
    const tier = /\/(\d+)\/chunk-/.exec(path)?.[1] as '1080' | '720' | undefined;
    return tier && frames[tier] ? route.fulfill({ body: frames[tier] }) : route.fulfill({ status: 404 });
  });
  const probe = page.waitForEvent('worker', { timeout: 8000 });
  await page.goto('/id/?hud=1');
  const worker = await probe;
  if (page.workers().includes(worker)) await worker.waitForEvent('close');
  await page.locator('[data-entry-start]').click();
  const stage = page.locator('[data-film-stage]');
  const hud = page.locator('[data-media-hud]');
  const channel = (index: number) => stage.locator('canvas').evaluate((canvas: HTMLCanvasElement, i) =>
    canvas.getContext('2d')!.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[i], index);
  await expect.poll(() => channel(2)).toBeGreaterThan(220);
  await stage.evaluate(el => el.setAttribute('data-slow-draw', ''));
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
  });
  await expect(hud).not.toContainText('Cinematic downgrade:');
  await stage.evaluate(() => {
    const spacer = document.querySelector('[data-film-spacer]')!;
    window.scrollTo(0, scrollY + spacer.getBoundingClientRect().top + 20);
  });
  await expect(hud).toContainText('Cinematic downgrade: 1080 → 720');
  await stage.evaluate(el => el.removeAttribute('data-slow-draw'));
  await expect.poll(() => paths.some(path => path.includes('/16x9/720/chunk-'))).toBe(true);
  const frozen = Number(await stage.getAttribute('data-film-progress'));
  expect(frozen).toBeGreaterThan(0);
  await stage.evaluate(() => window.scrollBy(0, 40));
  await expect.poll(() => paths.some(path => path.includes('lite-')), { timeout: 10_000 }).toBe(true);
  await expect(stage).toHaveAttribute('data-film-settled', 'true', { timeout: 10_000 });
  await expect.poll(async () => Number(await stage.getAttribute('data-film-progress')), { timeout: 10_000 }).toBeGreaterThan(frozen);
  await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
});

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
  let releaseLayers!: () => void;
  const layerGate = new Promise<void>(resolve => { releaseLayers = resolve; });
  let layerCount = 0;
  // Keep the preloaded layer requests in flight so a synthetic 404 cannot
  // exhaust the retry budget before the manual Lite selection shares them.
  await page.route('**/act-five/16x9/lite-*.png', async route => {
    layerCount++;
    await layerGate;
    await route.fulfill({ status: 404 }).catch(() => {});
  });
  try {
    await page.goto('/id/');
    await page.locator('[data-entry-skip]').click();
    const toggle = page.locator('[data-chrome="tier"]');
    await toggle.click();
    const stage = page.locator('[data-film-stage]');
    await expect(stage).toHaveAttribute('data-film-progress', '0.75');
    await expect.poll(() => layerCount).toBe(4);
    const probe = page.waitForEvent('worker');
    release();
    const worker = await probe;
    await new Promise<void>(resolve => {
      if (!page.workers().includes(worker)) resolve();
      else worker.once('close', () => resolve());
    });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(stage).toHaveAttribute('data-film-progress', '0.75');
    expect(layerCount).toBe(4);
    await toggle.click();
    await expect.poll(() => paths.some(path => path.includes('/1080/chunk-'))).toBe(true);
    expect(paths.filter(path => path.includes('/bench/'))).toHaveLength(1);
  } finally { releaseLayers(); release(); }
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
