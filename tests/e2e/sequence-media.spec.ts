import { expect, type Page } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { validateManifest } from '../../scripts/manifest/schema.ts';
import { requireAvifBitmap } from './avif-codec.ts';
const fixtureManifest = JSON.parse(readFileSync('content/asset-manifest.json', 'utf8'));
// The playback fixtures only provide 540p chunks. Capability negotiation is
// exercised separately with its own packed AVIF input.
const fixedTierMarkup = (html: string) => html.replaceAll('data-entry-tier', 'data-fixture-tier');

async function mountSourceFixture(page: Page, dev = false, fixedClock = false) {
  await page.route('**/_astro/index.astro*js', route => route.fulfill({ contentType: 'text/javascript', body: `import { mountIsland } from '/__film/island.ts'; mountIsland(document);` }));
  await page.route('**/__film/**/*.ts', async route => {
    const relative = new URL(route.request().url()).pathname.slice('/__film/'.length);
    let source = readFileSync(join('src/film', relative), 'utf8').replaceAll('import.meta.env.DEV', String(dev));
    if (relative === 'island.ts') source = fixedTierMarkup(source).replace('const store = createFilmStore(timeline, capability);', 'const store = createFilmStore(timeline, capability); window.__filmTestStore = store;');
    if (fixedClock && relative === 'island.ts') source = source.replace('createFilmClock(() => view.performance.now())', 'createFilmClock(() => 0)');
    const body = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.route('**/content/caption-pages.ts', route => route.fulfill({ contentType: 'text/javascript', body:
    ts.transpileModule(readFileSync('src/content/caption-pages.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText }));
}

const sizes = { '16x9': { width: 960, height: 540 }, '9x16': { width: 540, height: 960 } } as const;
type FixtureAspect = keyof typeof sizes;
const center = (page: Page) => page.locator('[data-film-stage] canvas').evaluate((canvas: HTMLCanvasElement) =>
  Array.from(canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data));
const sampleProgress = (page: Page, progress: number) => page.evaluate(p => (window as any).__filmTestStore.setProgress(p, 'scroll'), progress);

async function litePngs(page: Page, aspect: FixtureAspect) {
  const encoded = await page.evaluate(({ width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const png = () => canvas.toDataURL('image/png').split(',')[1]!;
    ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, width, height);
    ctx.clearRect(width / 2, height / 2, 1, 1);
    const sky = png();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#0000ff'; ctx.fillRect(width / 3, height / 3, width / 3, height / 3);
    const room = png();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#00ff00'; ctx.fillRect(width / 3, height / 3, width / 3, height / 3);
    if (width > height) {
      ctx.fillStyle = '#ff00ff';
      ctx.fillRect(width * 0.36276 - 3, height * 0.3859915 - 3, 6, 6);
    }
    const glass = png();
    ctx.clearRect(0, 0, width, height);
    return { sky, room, glass, city: png() };
  }, sizes[aspect]);
  return Object.fromEntries(Object.entries(encoded).map(([id, png]) => [id, Buffer.from(png, 'base64')]));
}

test('painted Lite roundtrip preserves the monitor and story through Offer', async ({ page, browserName }, info) => {
  await requireAvifBitmap(page, browserName);
  await page.setViewportSize({ width: 960, height: 650 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountSourceFixture(page, false, true);
  const pngs = await litePngs(page, '16x9');
  const dir = mkdtempSync(join(tmpdir(), 'film-tier-roundtrip-'));
  const avifs = new Map<string, Buffer>();
  try {
    for (const color of ['yellow', 'blue']) {
      const file = join(dir, `${color}.avif`);
      const result = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${color}:s=960x540`, '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', '-still-picture', '1', file]);
      if (result.status !== 0) throw new Error(String(result.stderr));
      avifs.set(color, readFileSync(file));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const sequence = avifs.get('yellow')!;
  const still = avifs.get('blue')!;
  const manifest = structuredClone(fixtureManifest);
  for (const shot of manifest.shots) Object.assign(shot.aspects[0].tiers.find((tier: { tier: string }) => tier.tier === '540'), { chunkBytes: [sequence.length], totalBytes: sequence.length });
  await page.route('**/id/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/data-manifest="[^"]*"/, `data-manifest="${JSON.stringify(manifest).replaceAll('"', '&quot;')}"`);
    await route.fulfill({ response, body });
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let fallbackRequests = 0;
  await page.route('**/media/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const layer = /lite-(\w+)\.png$/.exec(path)?.[1];
    if (layer) return route.fulfill({ body: pngs[layer], contentType: 'image/png' });
    if (path.includes('/frames/')) {
      const act = path.split('/').at(-1)!.split('.')[0];
      return route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect: '16x9',
        shots: manifest.shots.filter((shot: any) => shot.act === act).map((shot: any) => ({ id: shot.id, frameCount: shot.frameCount,
          frames: Array.from({ length: shot.frameCount }, (_, index) => ({ index, quad: shot.liteLayers['16x9'].at(-1).monitor,
            slices: [{ tier: '540', chunk: 0, offset: 0, length: sequence.length }] })) })) } });
    }
    if (path.endsWith('/plate.avif')) {
      if (path.includes('/act-three/')) fallbackRequests++;
      return route.fulfill({ body: still, contentType: 'image/avif' });
    }
    await gate;
    return route.fulfill({ body: sequence, contentType: 'application/octet-stream' });
  });
  try {
    await page.goto('/id/');
    const stage = page.locator('[data-film-stage]');
    await stage.evaluate((el: HTMLElement) => { Object.assign(el.style, { width: '960px', height: '540px' }); });
    const tier = page.locator('[data-chrome="tier"]');
    await tier.evaluate((button: HTMLButtonElement) => button.click());
    await page.locator('[data-entry-start]').click();
    const monitor = stage.locator('.terminal-screen');
    const anchorAndPixels = () => monitor.evaluate(el => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      const at = new DOMPoint(200, 112.5).matrixTransform(matrix);
      const canvas = el.parentElement!.querySelector('canvas')!;
      const ctx = canvas.getContext('2d')!;
      const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
      return { x: at.x / at.w, y: at.y / at.w, marker: pixel(at.x / at.w * canvas.width / 960, at.y / at.w * canvas.height / 540),
        edges: [[0, 0], [canvas.width - 1, 0], [0, canvas.height - 1], [canvas.width - 1, canvas.height - 1]].map(([x, y]) => pixel(x!, y!)) };
    });
    await sampleProgress(page, 0.38);
    await expect.poll(() => center(page)).toEqual([0, 255, 0, 255]);
    await expect(monitor).toBeVisible();
    await expect.poll(async () => (await anchorAndPixels()).marker).toEqual([255, 0, 255, 255]);
    const forward = await anchorAndPixels();
    expect(forward.edges).toEqual(Array(4).fill([255, 0, 0, 255]));
    await sampleProgress(page, 0.6);
    await expect.poll(async () => (await anchorAndPixels()).x).toBeGreaterThan(forward.x + 5);
    expect((await anchorAndPixels()).marker).toEqual([255, 0, 255, 255]);
    await sampleProgress(page, 0.38);
    await expect.poll(anchorAndPixels).toEqual(forward);
    await tier.click();
    await expect.poll(async () => (await center(page))[2]).toBeGreaterThan(220);
    await expect(stage).toHaveAttribute('data-film-progress', '0.38');
    for (const p of [0.46, 0.52, 0.38]) await sampleProgress(page, p);
    expect(fallbackRequests).toBe(1);
    release();
    const yellow = async () => (await center(page)).slice(0, 2).every(c => c > 220);
    await expect.poll(yellow).toBe(true);
    await expect(stage).toHaveAttribute('data-film-progress', '0.38');
    await tier.click();
    await expect.poll(() => center(page)).toEqual([0, 255, 0, 255]);
    await expect(stage).toHaveAttribute('data-film-progress', '0.38');

    const snapshot = () => page.evaluate(() => Array.from(document.querySelectorAll('.terminal-screen, .film-text, [data-act], [data-offer-presentation], #contact-form')).map(el => ({
      text: el.textContent, active: el.hasAttribute('data-active'), visible: el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden',
    })));
    const beats = await stage.evaluate(el => JSON.parse((el as HTMLElement).dataset.beatMap!).beats as { id: string; start: number }[]);
    for (const beat of beats) {
      await sampleProgress(page, beat.start + 0.001);
      await tier.click();
      await expect.poll(yellow).toBe(true);
      await expect(monitor).toBeVisible();
      if (beat.id === 'offer') await expect(page.locator('[data-offer-presentation]')).toHaveAttribute('data-active', '');
      const cinematic = await snapshot();
      await tier.click();
      await expect.poll(() => center(page)).toEqual([0, 255, 0, 255]);
      await expect(monitor).toBeVisible();
      expect(await snapshot()).toEqual(cinematic);
      await info.attach(`${beat.id} painted tier parity`, { body: JSON.stringify(cinematic), contentType: 'application/json' });
    }
  } finally { release(); }
});

for (const aspect of ['16x9', '9x16'] as const) {
  test(`Lite ${aspect} watch composites ordered plates within its request budget and reports scrub FPS`, async ({ page }, info) => {
    await page.setViewportSize(aspect === '9x16' ? { width: 390, height: 844 } : { width: 900, height: 560 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mountSourceFixture(page, true);
    const pngs = await litePngs(page, aspect);
    const requests: string[] = [];
    await page.route('**/media/**', route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      const id = /lite-(\w+)\.png$/.exec(path)?.[1];
      return id && pngs[id] && path.includes(`/${aspect}/`)
        ? route.fulfill({ body: pngs[id], contentType: 'image/png' }) : route.fulfill({ status: 404 });
    });
    await page.goto('/id/?hud=1');
    // Script the first manual selection before media starts to measure a clean Lite-only watch.
    await page.locator('[data-chrome="tier"]').evaluate((button: HTMLButtonElement) => button.click());
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const beats = await stage.evaluate(el => JSON.parse((el as HTMLElement).dataset.beatMap!).beats as { start: number; end: number; shotIds: string[] }[]);
    const tint = stage.locator('[data-placeholder-overlay] span');
    for (const [index, beat] of beats.entries()) {
      await sampleProgress(page, beat.start);
      await expect(tint).toHaveText(`${index + 1} / ${beats.length}`);
      // Glass and room overlap at the center; green proves glass was drawn last.
      await expect.poll(() => center(page)).toEqual([0, 255, 0, 255]);
      await page.evaluate(async ({ start, end }) => {
        for (let i = 1; i < 9; i++) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          (window as any).__filmTestStore.setProgress(start + (end - start) * i / 10, 'scroll');
        }
      }, beat);
    }
    const hud = page.locator('[data-media-hud]');
    await expect(hud).toContainText(/Lite layered scrub telemetry: FPS median [1-9][0-9.]* \([1-9][0-9]* intervals\)/);
    const { counts, errors } = validateManifest(fixtureManifest, beats.map((beat, i) => ({ ...beat, id: String(i) })));
    expect(errors).toEqual([]);
    expect(requests).toHaveLength(24);
    expect(new Set(requests).size).toBe(requests.length);
    expect(requests.length).toBeLessThanOrEqual(counts[`${aspect}/lite`]!);
    const report = `${aspect}: ${requests.length}/${counts[`${aspect}/lite`]} requests; ${(await hud.textContent())!.split('\n')[1]}`;
    await info.attach('Lite watch', { body: report, contentType: 'text/plain' });
    console.log(report);
  });
}

test('Lite retains pixels and anchors across loading, ignores obsolete stacks, and falls back to a still', async ({ page, browserName }) => {
  await requireAvifBitmap(page, browserName);
  await page.setViewportSize({ width: 900, height: 560 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountSourceFixture(page);
  const wide = await litePngs(page, '16x9');
  const tall = await litePngs(page, '9x16');
  // A valid, blue AVIF still for the portrait failure; no sequence payloads.
  const dir = mkdtempSync(join(tmpdir(), 'film-lite-'));
  let still: Buffer;
  try {
    const file = join(dir, 'plate.avif');
    const result = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=blue:s=540x960', '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', file]);
    if (result.status !== 0) throw new Error(`ffmpeg fixture generation failed: ${result.stderr}`);
    still = readFileSync(file);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const requests: string[] = [];
  let releaseOld!: () => void, releaseNew!: () => void;
  const old = new Promise<void>(resolve => { releaseOld = resolve; });
  const incoming = new Promise<void>(resolve => { releaseNew = resolve; });
  await page.route('**/media/**', async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    const id = /lite-(\w+)\.png$/.exec(path)?.[1];
    if (path.includes('/act-four/16x9/') && id === 'glass') await old;
    if (path.includes('/act-five/9x16/') && id === 'glass') {
      await incoming;
      return route.fulfill({ status: 404 });
    }
    if (path.includes('/offer/9x16/')) return route.fulfill({ status: 404 });
    if (id) return route.fulfill({ body: (path.includes('/9x16/') ? tall : wide)[id], contentType: 'image/png' });
    if (path.endsWith('/plate.avif')) return route.fulfill({ body: still, contentType: 'image/avif' });
    if (path.includes('/frames/')) return route.fulfill({ json: { schemaVersion: 1, mediaVersion: fixtureManifest.mediaVersion, aspect: '9x16', act: 'V', shots: ['act-five', 'offer'].map(id => ({ id, frameCount: 24, frames: [{ index: 0, quad: null }, ...Array(23).fill(null)] })) } });
    return route.fulfill({ status: 404 });
  });
  try {
    await page.goto('/id/');
    await page.locator('[data-chrome="tier"]').evaluate((button: HTMLButtonElement) => button.click());
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const monitor = stage.locator('.terminal-screen');
    await sampleProgress(page, 0.38);
    await expect(monitor).toBeVisible();
    const anchor = await monitor.evaluate(el => getComputedStyle(el).transform);
    await sampleProgress(page, 0.5);
    await expect.poll(() => monitor.evaluate(el => getComputedStyle(el).transform)).not.toBe(anchor);
    await sampleProgress(page, 0.68);
    await expect.poll(() => requests.some(path => path.endsWith('/act-four/16x9/lite-glass.png'))).toBe(true);
    const outgoing = await monitor.evaluate(el => getComputedStyle(el).transform);
    await page.setViewportSize({ width: 390, height: 844 });
    // Resize can resync scroll; wait for the settled aspect before selecting the new beat.
    await expect.poll(() => page.evaluate(() => (window as any).__filmTestStore.getSnapshot().aspect)).toBe('9x16');
    // Start fresh from the last painted portrait stack if resize resynced the scroll position.
    await sampleProgress(page, 0.38);
    await expect(monitor).toBeVisible();
    await expect.poll(() => monitor.evaluate(el => getComputedStyle(el).transform)).not.toBe(outgoing);
    await sampleProgress(page, 0.83);
    await expect.poll(() => requests.some(path => path.endsWith('/act-five/9x16/lite-glass.png'))).toBe(true);
    const retained = await monitor.evaluate(el => getComputedStyle(el).transform);
    const obsolete = page.waitForResponse('**/act-four/16x9/lite-glass.png');
    releaseOld();
    await obsolete;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await monitor.evaluate(el => getComputedStyle(el).transform)).toBe(retained);
    expect(await center(page)).toEqual([0, 255, 0, 255]);
    releaseNew();
    await expect.poll(async () => (await center(page))[2]).toBeGreaterThan(220);
    await expect(monitor).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-tier', 'lite');
    await sampleProgress(page, 0.95);
    await expect(stage.locator('[data-placeholder-overlay] span')).toHaveText('6 / 6');
    expect((await center(page))[2]).toBeLessThan(220);
    expect(requests.some(path => path.endsWith('.bin'))).toBe(false);
  } finally { releaseOld(); releaseNew(); }
});

for (const [aspect, mode, handoff] of [
  ['16x9', 'cinematic', false], ['16x9', 'lite', false], ['9x16', 'cinematic', false], ['9x16', 'lite', false],
  ['16x9', 'cinematic', true],
] as const) {
  test(handoff ? 'retains the full-motion picture until both reduced stills are ready' : `reduced still playback is reversible in ${mode} ${aspect}`, async ({ page, browserName }) => {
    await requireAvifBitmap(page, browserName);
    const portrait = aspect === '9x16';
    await page.setViewportSize(portrait ? { width: 390, height: 844 } : { width: 900, height: 560 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const [width, height] = portrait ? [270, 480] : [960, 540];
    const dir = mkdtempSync(join(tmpdir(), 'film-stills-'));
    const colors = new Map<string, Buffer>();
    try {
      for (const color of ['red', 'blue', 'lime']) {
        const output = join(dir, `${color}.avif`);
        const process = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${color}:s=${width}x${height}`, '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', output]);
        if (process.status !== 0) throw new Error(`ffmpeg fixture generation failed: ${process.stderr}`);
        colors.set(color, readFileSync(output));
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const frame = colors.get('lime')!;
    let manifest: any;
    await page.route('**/id/', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/data-beat-map="([^"]*)"/, (_match, encoded: string) => {
        const map = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
        map.defaults.stillCrossfade = 0.08;
        return `data-beat-map="${JSON.stringify(map).replaceAll('"', '&quot;')}"`;
      }).replace(/data-manifest="([^"]*)"/, (_match, encoded: string) => {
        manifest = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
        for (const shot of manifest.shots) {
          const tier = shot.aspects.find((entry: any) => entry.aspect === aspect).tiers.find((entry: any) => entry.tier === '540');
          Object.assign(tier, { width, height, chunkBytes: [frame.length], totalBytes: frame.length });
          if (handoff && shot.id === 'act-one') shot.ambient = { id: 'test-breath', frameCount: 1, fps: 1, breathAmplitude: 0.05, breathFrequency: 0.25 };
        }
        return `data-manifest="${JSON.stringify(manifest).replaceAll('"', '&quot;')}"`;
      });
      await route.fulfill({ response, body });
    });
    await mountSourceFixture(page);
    const requests: string[] = [];
    let releasePlate!: () => void, releaseMetadata!: () => void, releaseSequence!: () => void;
    const plateGate = new Promise<void>(resolve => { releasePlate = resolve; });
    const metadataGate = new Promise<void>(resolve => { releaseMetadata = resolve; });
    const sequenceGate = new Promise<void>(resolve => { releaseSequence = resolve; });
    const quad = (left: number) => [[left, 0.25], [0.7, 0.25], [0.7, 0.6], [left, 0.6]];
    if (handoff) await page.addInitScript(() => document.addEventListener('filmmediastats', event => {
      const { dataset } = event.target as HTMLElement;
      dataset.testMediaReports = String(Number(dataset.testMediaReports ?? 0) + 1);
    }));
    await page.route('**/media/**', async route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (path.includes('/frames/')) {
        const [act, requestedAspect] = path.split('/').at(-1)!.split('.');
        if (act === 'II') await metadataGate;
        const shots = manifest.shots.filter((shot: any) => shot.act === act).map((shot: any) => ({ id: shot.id, frameCount: shot.frameCount,
          frames: Array.from({ length: shot.frameCount }, (_, index) => ({ index, quad: act === 'I' ? quad(0.3) : act === 'II' ? quad(0.55) : null,
            slices: [{ tier: '540', chunk: 0, offset: 0, length: frame.length }] })) }));
        return route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect: requestedAspect, shots } });
      }
      if (path.endsWith('/plate.avif')) {
        const incoming = path.includes('/act-two/');
        if (incoming) await plateGate;
        return route.fulfill({ body: colors.get(incoming ? 'blue' : 'red'), contentType: 'image/avif' });
      }
      await sequenceGate;
      return route.fulfill({ body: frame, contentType: 'application/octet-stream' });
    });
    try {
      await page.goto('/id/');
      await page.waitForFunction(() => (window as any).__filmTestStore);
      const motion = async (value: string) => {
        const button = page.locator('[data-chrome="motion"]');
        await button.click();
        await expect(page.locator('html')).toHaveAttribute('data-motion', value);
      };
      if (handoff) { releaseSequence(); releaseMetadata(); }
      else await page.locator('[data-entry-motion]').click();
      await page.locator('[data-entry-start]').click();
      if (mode === 'lite') await page.locator('[data-chrome="tier"]').click();
      const stage = page.locator('[data-film-stage]');
      const canvas = stage.locator('canvas');
      const monitor = stage.locator('.terminal-screen');
      const pixel = () => canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(el.width / 2, el.height / 2, 1, 1).data));
      const sample = (progress: number) => page.evaluate(progress => (window as any).__filmTestStore.setProgress(progress, 'clamp'), progress);
      const left = () => monitor.evaluate(el => {
        const p = new DOMPoint(0, 0).matrixTransform(new DOMMatrixReadOnly(getComputedStyle(el).transform));
        return p.x / p.w;
      });
      if (handoff) {
        await sample(0.105);
        await expect.poll(async () => (await pixel())[1]).toBeGreaterThan(220);
        await expect(canvas).not.toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
        const full = await pixel();
        const transform = await canvas.evaluate(el => {
          document.querySelector<HTMLButtonElement>('[data-chrome="motion"]')!.click();
          return getComputedStyle(el).transform;
        });
        expect(transform).toBe('matrix(1, 0, 0, 1, 0, 0)');
        await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
        await expect.poll(() => requests.some(path => path.includes('/act-two/') && path.endsWith('/plate.avif'))).toBe(true);
        // The incoming fetch is blocked; the outgoing plate may already be warm.
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(await pixel()).toEqual(full);
        releasePlate();
        await expect.poll(async () => (await pixel())[2]).toBeGreaterThan(55);
        await expect(stage).toHaveAttribute('data-film-progress', '0.105');
        return;
      }
      await expect.poll(async () => (await pixel())[0]).toBeGreaterThan(220);
      await expect(monitor).toBeVisible();
      const outgoingLeft = await left();
      const red = await pixel();
      await sample(0.125);
      await expect(stage).toHaveAttribute('data-film-progress', '0.125');
      expect(await pixel()).toEqual(red);
      releasePlate();
      await expect.poll(async () => (await pixel())[2]).toBeGreaterThan(100);
      const midpoint = await pixel();
      expect(midpoint[0]).toBeGreaterThan(100);
      expect(Math.abs(midpoint[0]! - midpoint[2]!)).toBeLessThan(5);
      await expect(monitor).toBeHidden();
      releaseMetadata();
      await expect(monitor).toBeVisible();
      expect(await left()).toBeGreaterThan(outgoingLeft + 50);
      const grid = [[0.105, 191, 64], [0.125, 127, 127], [0.145, 64, 191]] as const;
      for (const side of [0.075, 0.175]) {
        await sample(side);
        await expect.poll(async () => (await pixel())[side < 0.125 ? 0 : 2]).toBeGreaterThan(220);
        for (const [progress, expectedRed, expectedBlue] of side < 0.125 ? grid : grid.toReversed()) {
          await sample(progress);
          await expect.poll(async () => {
            const [r, , b] = await pixel();
            return Math.max(Math.abs(r! - expectedRed), Math.abs(b! - expectedBlue));
          }).toBeLessThanOrEqual(5);
        }
      }
      await sample(0.125);
      await expect.poll(pixel).toEqual(midpoint);
      await expect(canvas).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
      const resting = await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
      await page.waitForTimeout(250);
      expect(await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL())).toBe(resting);
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.every(path => path.includes(aspect) && (path.endsWith('/plate.avif') || path.includes('/frames/')))).toBe(true);
      if (mode === 'cinematic') {
        await motion('full');
        await expect.poll(() => requests.some(path => path.includes('/act-two/') && path.endsWith('.bin'))).toBe(true);
        await expect(stage).toHaveAttribute('data-film-progress', '0.125');
        expect(await pixel()).toEqual(midpoint);
        await motion('reduced');
        releaseSequence();
        await expect.poll(pixel).toEqual(midpoint);
        await motion('full');
        await expect.poll(async () => (await pixel())[1]).toBeGreaterThan(220);
        await motion('reduced');
        await expect.poll(pixel).toEqual(midpoint);
        await expect(stage).toHaveAttribute('data-film-progress', '0.125');
      }
    } finally { releasePlate(); releaseMetadata(); releaseSequence(); }
  });
}

test('uses the configured startup timeout without a scroll gesture', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const pngs = await litePngs(page, '16x9');
  await page.route('**/id/', async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/ data-asset-not-ready-timeout-ms="[^"]*"/, '');
    await route.fulfill({ response, body: fixedTierMarkup(html).replace('data-film-stage', 'data-film-stage data-asset-not-ready-timeout-ms="1200"') });
  });
  await page.route('**/media/**', route => {
    const layer = /\/lite-([a-z]+)\.png$/.exec(route.request().url())?.[1] as keyof typeof pngs | undefined;
    return layer ? route.fulfill({ body: pngs[layer], contentType: 'image/png' }) : route.fulfill({ status: 503 });
  });
  await page.goto('/id/');
  await page.locator('[data-entry-start]').click();
  const started = Date.now();
  const poster = page.locator('[data-film-startup-poster]');
  await expect(poster).toBeVisible();
  await expect(poster).toBeHidden({ timeout: 3000 });
  expect(Date.now() - started).toBeGreaterThan(750);
  await expect.poll(async () => (await center(page))[1]).toBeGreaterThan(220);
  await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0');
});

test('streams synthetic packed AVIF only after entry and restores pixels after reversing', async ({ page, browserName }) => {
  test.setTimeout(60_000);
  await requireAvifBitmap(page, browserName);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pngs = await litePngs(page, '16x9');
  const dir = mkdtempSync(join(tmpdir(), 'film-avif-'));
  try {
    // Five high-contrast bars encode the frame index directly in the AVIF pixels.
    const frames = Array.from({ length: 24 }, (_, index) => {
      const output = join(dir, `${index}.avif`);
      const bars = Array.from({ length: 5 }, (_, bit) => `drawbox=x=${390 + bit * 36}:y=210:w=24:h=30:color=${index & (1 << bit) ? 'white' : 'black'}:t=fill`).join(',');
      const process = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${index === 1 ? 'blue' : 'red'}:s=960x540`, '-vf', bars, '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', '-still-picture', '1', output]);
      if (process.status !== 0) throw new Error(`ffmpeg fixture generation failed: ${process.stderr}`);
      return readFileSync(output);
    });
    const offsets: number[] = [];
    let length = 0;
    for (const frame of frames) { offsets.push(length); length += frame.length; }
    const packed = Buffer.concat(frames);
    const capability = await page.evaluate(async encoded => {
      const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/avif' });
      const url = URL.createObjectURL(blob);
      let image = 'ok', imageBitmap = 'ok', blobBitmap = 'ok';
      try {
        const element = new Image(); element.src = url;
        try { await element.decode(); } catch (error) { image = String(error); }
        try { const bitmap = await createImageBitmap(element); bitmap.close(); } catch (error) { imageBitmap = String(error); }
        try { const bitmap = await createImageBitmap(blob); bitmap.close(); } catch (error) { blobBitmap = String(error); }
      } finally { URL.revokeObjectURL(url); }
      return { image, imageBitmap, blobBitmap };
    }, frames[0]!.toString('base64'));
    expect(capability.blobBitmap, `AVIF decode probe: ${JSON.stringify(capability)}`).toBe('ok');
    let manifest: any;
    await page.route('**/id/', async route => {
      const response = await route.fetch();
      const html = await response.text();
      const replaced = html.replace(/data-manifest="([^"]*)"/, (_match, encoded: string) => {
        manifest = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
        for (const shot of manifest.shots) {
          const variant = shot.aspects.find((item: any) => item.aspect === '16x9').tiers.find((item: any) => item.tier === '540');
          variant.chunkBytes = [packed.length]; variant.totalBytes = packed.length;
        }
        return `data-manifest="${JSON.stringify(manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`;
      });
      await route.fulfill({ response, body: fixedTierMarkup(replaced) });
    });
    const requests: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    let failedChunkAttempts = 0;
    let invalidMetadataAttempts = 0;
    let corruptChunkAttempts = 0;
    let fifthChunkRequests = 0;
    let releaseFifth!: () => void;
    const fifthGate = new Promise<void>(resolve => { releaseFifth = resolve; });
    let releaseStartup!: () => void;
    const startupGate = new Promise<void>(resolve => { releaseStartup = resolve; });
    let releaseRetry!: () => void;
    const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
    await page.addInitScript(() => {
      (window as any).__peakDecoded = 0;
      let hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      (window as any).__setHidden = (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      (window as any).__draws = 0;
      CanvasRenderingContext2D.prototype.drawImage = function (...args: any[]) {
        (window as any).__draws++;
        return (draw as any).apply(this, args);
      };
      document.addEventListener('filmmediastats', event => {
        const bytes = (event as CustomEvent<{ decodedBytes: number }>).detail.decodedBytes;
        (window as any).__peakDecoded = Math.max((window as any).__peakDecoded, bytes);
        (window as any).__liveDecoded = bytes;
      });
    });
    await page.route('**/media/**', async route => {
      const url = new URL(route.request().url()); requests.push(url.pathname);
      if (!url.pathname.includes('/frames/')) await startupGate;
      if (url.pathname.endsWith('/plate.avif')) return route.fulfill({ body: frames[1]!, contentType: 'image/avif' });
      const layer = /\/lite-([a-z]+)\.png$/.exec(url.pathname)?.[1] as keyof typeof pngs | undefined;
      if (layer) return route.fulfill({ body: pngs[layer], contentType: 'image/png' });
      if (url.pathname.includes('/act-two/16x9/540/chunk-0000.bin')) {
        if (++failedChunkAttempts === 1) { await route.fulfill({ status: 503, body: 'temporary media failure' }); return; }
        if (failedChunkAttempts === 2) await retryGate;
      }
      if (url.pathname.includes('/act-five/16x9/540/chunk-0000.bin') && ++fifthChunkRequests === 1) await fifthGate;
      if (url.pathname.includes('/frames/')) {
        const act = url.pathname.split('/').at(-1)!.split('.')[0];
        const shots = manifest.shots.filter((shot: any) => shot.act === act).map((shot: any) => ({ id: shot.id, frameCount: 24, frames: Array.from({ length: 24 }, (_, index) => {
          const colorIndex = (index + (act === 'II' ? 1 : act === 'IV' ? 2 : act === 'V' ? 3 : 0)) % 24;
          const quad = act === 'II' ? [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]] : null;
          return { index, quad, slices: [{ tier: '540', chunk: 0, offset: offsets[colorIndex], length: frames[colorIndex]!.length }] };
        }) }));
        if (act === 'III' && ++invalidMetadataAttempts === 1) shots[0].frames[0].slices[0].length = packed.length + 1;
        await route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect: '16x9', shots } });
      } else if (url.pathname.includes('/act-four/16x9/540/chunk-0000.bin') && ++corruptChunkAttempts === 1) {
        await route.fulfill({ body: Buffer.alloc(packed.length), contentType: 'application/octet-stream' });
      } else await route.fulfill({ body: packed, contentType: 'application/octet-stream' });
    });
    await page.goto('/id/');
    const beatMap = await page.locator('[data-film-stage]').evaluate(el => JSON.parse((el as HTMLElement).dataset.beatMap!));
    const { counts, errors } = validateManifest(manifest, beatMap.beats);
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
    await page.locator('[data-entry-start]').click();
    const poster = page.locator('[data-film-startup-poster]');
    await expect(poster).toBeVisible();
    releaseStartup();
    const pixel = () => page.locator('[data-film-stage] canvas').evaluate((canvas: HTMLCanvasElement) => Array.from(canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data));
    const frameId = () => page.locator('[data-film-stage] canvas').evaluate((canvas: HTMLCanvasElement) => {
      const scale = Math.max(canvas.width / 960, canvas.height / 540);
      const context = canvas.getContext('2d')!;
      return Array.from({ length: 5 }, (_, bit) => {
        const x = Math.round(canvas.width / 2 + (402 + bit * 36 - 480) * scale);
        const y = Math.round(canvas.height / 2 + (225 - 270) * scale);
        return context.getImageData(x, y, 1, 1).data[0]! > 128 ? 1 << bit : 0;
      }).reduce((sum, bit) => sum + bit, 0);
    });
    await expect.poll(async () => (await pixel())[0]).toBeGreaterThan(150);
    await expect.poll(frameId).toBe(0);
    await expect(poster).toBeHidden();
    await expect.poll(() => failedChunkAttempts).toBe(1);
    await page.evaluate(() => (window as any).__setHidden(true));
    const pausedDraws = await page.evaluate(() => (window as any).__draws);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).__draws)).toBe(pausedDraws);
    await page.evaluate(() => (window as any).__setHidden(false));
    await expect.poll(() => page.evaluate(() => (window as any).__draws)).toBeGreaterThan(pausedDraws);
    const first = await pixel();
    const stage = page.locator('[data-film-stage]');
    const seekProgress = async (progress: number) => {
      await page.evaluate(value => {
        const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
        const start = scrollY + spacer.getBoundingClientRect().top;
        window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * value);
      }, progress);
    };
    const secondStart = beatMap.beats.find((beat: { id: string }) => beat.id === 'II.1').start;
    await seekProgress(secondStart + 0.001);
    await expect.poll(() => failedChunkAttempts).toBe(2);
    await expect(stage).toHaveAttribute('data-film-cause', 'clamp');
    expect(Number(await stage.getAttribute('data-film-progress'))).toBeLessThan(secondStart);
    expect(await pixel()).toEqual(first);
    releaseRetry();
    await expect.poll(async () => (await pixel())[2]).toBeGreaterThan(150);
    await expect.poll(frameId).toBe(1);
    await expect(stage).toHaveAttribute('data-film-settled', 'true');
    expect(Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(secondStart);
    expect(failedChunkAttempts).toBe(2);
    await expect(page.locator('.terminal-screen')).toBeVisible();
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'I.1' })));
    await expect.poll(pixel).toEqual(first);
    await expect.poll(frameId).toBe(0);
    await expect(page.locator('.terminal-screen')).toBeHidden();
    await seekProgress(10.2 / 24 / 8);
    await expect.poll(frameId).toBe(10);
    await expect.poll(() => invalidMetadataAttempts).toBe(1);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
    await page.waitForTimeout(250);
    expect(await frameId()).toBe(10);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'III.1' })));
    await expect.poll(() => invalidMetadataAttempts).toBe(2);
    await expect.poll(frameId).toBe(0);
    await expect.poll(() => corruptChunkAttempts).toBe(1);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'IV.1' })));
    await page.waitForTimeout(500);
    expect(await frameId()).toBe(0);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'IV.1' })));
    await expect.poll(() => corruptChunkAttempts).toBe(2);
    await expect.poll(frameId).toBe(2);
    await expect.poll(() => fifthChunkRequests).toBe(1);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'V.1' })));
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'I.1' })));
    await expect.poll(frameId).toBe(0);
    const fifthStart = beatMap.beats.find((beat: { id: string }) => beat.id === 'V.1').start;
    await seekProgress(fifthStart + 0.01);
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(fifthStart - 0.03);
    await expect(stage).toHaveAttribute('data-film-cause', 'clamp');
    expect(Number(await stage.getAttribute('data-film-progress'))).toBeLessThan(fifthStart);
    expect(await page.evaluate(() => scrollY / (document.querySelector<HTMLElement>('[data-film-spacer]')!.offsetHeight - innerHeight))).toBeGreaterThan(fifthStart);
    const beforeFallback = await frameId();
    const priorDraws = await page.evaluate(() => (window as any).__draws);
    await expect.poll(() => page.evaluate(() => (window as any).__draws)).toBeGreaterThan(priorDraws);
    expect(await frameId()).toBe(beforeFallback);
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress')), { timeout: 6500 }).toBeGreaterThan(fifthStart);
    await expect.poll(async () => (await pixel())[1]).toBeGreaterThan(220);
    await expect(page.locator('html')).toHaveAttribute('data-tier', 'cinematic');
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'I.1' })));
    await expect.poll(frameId).toBe(0);
    const lateChunk = page.waitForResponse(response => response.url().includes('/act-five/16x9/540/chunk-0000.bin'));
    releaseFifth();
    await lateChunk;
    await page.waitForTimeout(250);
    expect(await frameId()).toBe(0);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'V.1' })));
    await expect.poll(async () => (await pixel())[1]).toBeGreaterThan(220); // Beat override survives leaving and revisiting it.
    await seekProgress(15.2 / 24 / 8);
    await expect.poll(frameId).toBe(15);
    await seekProgress(10.2 / 24 / 8);
    await expect.poll(frameId).toBe(10);
    await page.mouse.move(100, 100);
    for (let i = 0; i < 80; i++) {
      if (Number(await stage.getAttribute('data-film-progress')) >= 0.999) break;
      await page.mouse.wheel(0, 500);
      await page.waitForTimeout(80);
    }
    await expect.poll(async () => Number(await stage.getAttribute('data-film-progress'))).toBeGreaterThan(0.99);
    for (const shot of ['act-one', 'act-two', 'act-three', 'act-four', 'act-five', 'offer']) {
      await expect.poll(() => requests.some(url => url.includes(`/${shot}/16x9/540/chunk-0000.bin`))).toBe(true);
    }
    expect(requests.some(url => url.endsWith('/chunk-0000.bin'))).toBe(true);
    expect(requests.every(url => !url.includes('frame-'))).toBe(true);
    expect(requests.every(url => url.includes('16x9'))).toBe(true);
    // Manifest counts distinct objects; the fixture deliberately injects three failures and retries.
    expect(new Set(requests).size).toBeLessThanOrEqual(counts['16x9/540']!);
    expect(requests.length - new Set(requests).size).toBe(3);
    expect(requests.length).toBeLessThanOrEqual(150);
    const memory = await page.evaluate(() => ({ peak: (window as any).__peakDecoded, limit: Number(document.querySelector<HTMLElement>('[data-film-stage]')!.dataset.decodedByteCapacity) }));
    expect(memory.peak).toBeGreaterThan(0);
    expect(memory.peak).toBeLessThanOrEqual(memory.limit);
    expect(pageErrors).toEqual([]);
    console.log(`wheel watch: ${requests.length}/${counts['16x9/540']} requests, ${memory.peak}/${memory.limit} decoded bytes`);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
    await expect.poll(() => page.evaluate(() => (window as any).__liveDecoded)).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const scenario of ['plate retry', 'plate missing', 'frame retry'] as const) test(`hands off at unchanged progress under a one-landscape-bitmap cap (${scenario})`, async ({ page, browserName }) => {
  await requireAvifBitmap(page, browserName);
  await page.setViewportSize({ width: 390, height: 844 });
  const plateAvailable = scenario !== 'plate missing';
  const capacity = 960 * 540 * 4;
  const dir = mkdtempSync(join(tmpdir(), 'film-rotation-'));
  const fixtures = new Map<string, { width: number; height: number; packed: Buffer; plate: Buffer; sizes: number[]; quad: number[][] }>();
  try {
    for (const [aspect, width, height, color, left] of [
      ['9x16', 270, 480, 'blue', 0.53], ['16x9', 960, 540, 'red', 0.54],
    ] as const) {
      const encode = (index: number, background: string) => {
        const output = join(dir, 'frame.avif');
        const boxes = Array.from({ length: 5 }, (_, bit) => `drawbox=x=${width / 2 - 94 + bit * 28}:y=${height / 2 - 10}:w=18:h=20:color=${index & (1 << bit) ? 'white' : 'black'}:t=fill`).join(',');
        const result = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${background}:s=${width}x${height}`, '-vf', boxes, '-frames:v', '1', '-c:v', 'libaom-av1', '-cpu-used', '8', '-threads', '1', '-still-picture', '1', output]);
        if (result.status !== 0) throw new Error(`ffmpeg fixture generation failed: ${result.stderr}`);
        return readFileSync(output);
      };
      const frames = [encode(0, color), encode(7, color)];
      fixtures.set(aspect, { width, height, packed: Buffer.concat(frames), plate: encode(0, 'lime'), sizes: frames.map(frame => frame.length),
        quad: [[left, 0.4], [0.69, 0.4], [0.69, 0.58], [left, 0.58]] });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  let manifest: any;
  await page.addInitScript(() => {
    let peak = 0;
    document.addEventListener('filmmediastats', event => {
      peak = Math.max(peak, (event as CustomEvent<{ decodedBytes: number }>).detail.decodedBytes);
      (event.target as HTMLElement).dataset.testPeakDecoded = String(peak);
    });
  });
  await page.route('**/id/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/data-manifest="([^"]*)"/, (_match, encoded: string) => {
      manifest = JSON.parse(encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
      for (const shot of manifest.shots) for (const entry of shot.aspects) {
        const fixture = fixtures.get(entry.aspect)!;
        Object.assign(entry.tiers.find((tier: any) => tier.tier === '540'), { width: fixture.width, height: fixture.height, totalBytes: fixture.packed.length, chunkBytes: [fixture.packed.length] });
      }
      return `data-manifest="${JSON.stringify(manifest).replaceAll('"', '&quot;')}"`;
    });
    await route.fulfill({ response, body: fixedTierMarkup(body).replace(/data-decoded-byte-capacity="[^"]*"/, `data-decoded-byte-capacity="${capacity}"`) });
  });
  const requests: string[] = [];
  let release!: () => void, releaseMetadata!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const metadataGate = new Promise<void>(resolve => { releaseMetadata = resolve; });
  let plateAttempts = 0, frameAttempts = 0;
  await page.route('**/media/**', async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    const aspect = path.includes('9x16') ? '9x16' : '16x9';
    const fixture = fixtures.get(aspect)!;
    if (path.includes('/frames/')) {
      const act = path.split('/').at(-1)!.split('.')[0];
      if (scenario === 'plate retry' && aspect === '16x9' && act === 'II') await metadataGate;
      const shots = manifest.shots.filter((shot: any) => shot.act === act).map((shot: any) => ({ id: shot.id, frameCount: 24,
        frames: Array.from({ length: 24 }, (_, index) => {
          const slot = index === 7 ? 1 : 0;
          return { index, quad: act === 'II' ? fixture.quad : null, slices: [{ tier: '540', chunk: 0, offset: slot ? fixture.sizes[0] : 0, length: fixture.sizes[slot] }] };
        }) }));
      await route.fulfill({ json: { schemaVersion: 1, mediaVersion: manifest.mediaVersion, act, aspect, shots } });
    } else if (path.endsWith('/plate.avif')) {
      if (aspect === '16x9' && path.includes('/act-two/')) {
        plateAttempts++;
        if (!plateAvailable) return route.fulfill({ status: 404 });
        if (scenario === 'plate retry' && plateAttempts === 1) return route.fulfill({ status: 503 });
      }
      await route.fulfill({ body: fixture.plate, contentType: 'image/avif' });
    } else {
      if (aspect === '16x9' && path.includes('/act-two/')) {
        frameAttempts++;
        await gate;
        if (scenario === 'frame retry' && frameAttempts === 1) return route.fulfill({ status: 503 });
      }
      await route.fulfill({ body: fixture.packed, contentType: 'application/octet-stream' });
    }
  });
  try {
    await page.goto('/id/');
    expect(requests).toEqual([]);
    await page.locator('[data-entry-start]').click();
    const stage = page.locator('[data-film-stage]');
    const monitor = stage.locator('.terminal-screen');
    const sample = (aspect: string) => {
      const { width, height } = fixtures.get(aspect)!;
      return stage.locator('canvas').evaluate((canvas: HTMLCanvasElement, { width, height }) => {
        const context = canvas.getContext('2d')!;
        const scale = Math.max(canvas.width / width, canvas.height / height);
        const pixel = (x: number, y: number) => context.getImageData(Math.round(canvas.width / 2 + x * scale), Math.round(canvas.height / 2 + y * scale), 1, 1).data;
        const rgb = pixel(0, 30);
        const index = Array.from({ length: 5 }, (_, bit) => pixel(-85 + bit * 28, 0)[0]! > 128 ? 1 << bit : 0).reduce((a, b) => a + b);
        return { channel: rgb.indexOf(Math.max(rgb[0]!, rgb[1]!, rgb[2]!)), index };
      }, { width, height });
    };
    const corners = async (aspect: string) => {
      const { quad, width, height } = fixtures.get(aspect)!;
      await expect(monitor).toBeVisible();
      const measured = await monitor.evaluate(el => {
        const stage = el.parentElement!;
        const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        const points = [[0, 0], [400, 0], [400, 225], [0, 225]].map(([x, y]) => {
          const p = new DOMPoint(x, y).matrixTransform(matrix);
          return [p.x / p.w, p.y / p.w];
        });
        return { points, width: stage.clientWidth, height: stage.clientHeight };
      });
      const scale = Math.max(measured.width / width, measured.height / height);
      measured.points.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(measured.width / 2 + (quad[i]![0]! - 0.5) * width * scale, 1);
        expect(y).toBeCloseTo(measured.height / 2 + (quad[i]![1]! - 0.5) * height * scale, 1);
        expect(x!).toBeGreaterThan(0); expect(x!).toBeLessThan(measured.width);
        expect(y!).toBeGreaterThan(0); expect(y!).toBeLessThan(measured.height);
      });
    };
    await page.evaluate(() => {
      const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
      window.scrollTo(0, scrollY + spacer.getBoundingClientRect().top + (spacer.offsetHeight - innerHeight) * (1 + 2 * 7.25 / 24) / 8);
    });
    await expect.poll(() => sample('9x16')).toEqual({ channel: 2, index: 7 });
    await expect(stage).toHaveAttribute('data-film-settled', 'true');
    const progress = await stage.getAttribute('data-film-progress');
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every(path => path.includes('9x16'))).toBe(true);
    await corners('9x16');

    // Change only the stage's height. No viewport resize event can drive this switch.
    await stage.evaluate((el: HTMLElement) => { el.style.height = '320px'; });
    expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual([390, 844]);
    if (plateAvailable) {
      await expect.poll(() => sample('16x9')).toEqual({ channel: 1, index: 0 });
      if (scenario === 'plate retry') {
        expect(plateAttempts).toBe(2);
        await expect(monitor).toBeHidden();
        releaseMetadata();
        await corners('16x9');
      }
    }
    else {
      await expect.poll(() => requests.some(path => path.includes('/act-two/16x9/540/'))).toBe(true);
      await expect.poll(() => plateAttempts).toBe(2);
      await expect(monitor).toBeHidden();
      await expect.poll(() => sample('9x16')).toEqual({ channel: 2, index: 7 });
    }
    await expect(stage).toHaveAttribute('data-film-cause', 'resume');
    await expect(stage).toHaveAttribute('data-film-progress', progress!);
    await expect.poll(() => frameAttempts).toBe(1);
    const backing = () => stage.locator('canvas').evaluate((el: HTMLCanvasElement) => [el.width, el.height]);
    const beforeResize = await backing();
    const started = requests.length;
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => stage.evaluate(el => {
      const canvas = el.querySelector('canvas')!;
      return canvas.clientWidth === el.clientWidth && canvas.clientHeight === el.clientHeight
        && canvas.width === Math.floor(el.clientWidth * devicePixelRatio) && canvas.height === Math.floor(el.clientHeight * devicePixelRatio);
    })).toBe(true);
    expect(await backing()).not.toEqual(beforeResize);
    if (plateAvailable) await corners('16x9');
    else await expect(monitor).toBeHidden();
    expect(requests).toHaveLength(started);
    release();
    await expect.poll(() => sample('16x9')).toEqual({ channel: 0, index: 7 });
    expect(frameAttempts).toBe(scenario === 'frame retry' ? 2 : 1);
    await expect(stage).toHaveAttribute('data-test-peak-decoded', String(capacity));
    await corners('16x9');
    await expect(stage).toHaveAttribute('data-film-progress', progress!);
    await page.setViewportSize({ width: 390, height: 844 });
    await stage.evaluate((el: HTMLElement) => { el.style.removeProperty('height'); });
    await expect.poll(() => sample('9x16')).toEqual({ channel: 2, index: 7 });
    await expect(stage).toHaveAttribute('data-film-progress', progress!);
    await corners('9x16');
  } finally { release(); releaseMetadata(); }
});
