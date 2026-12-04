import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { validateManifest } from '../../scripts/manifest/schema.ts';

for (const [aspect, mode, handoff] of [
  ['16x9', 'cinematic', false], ['16x9', 'lite', false], ['9x16', 'cinematic', false], ['9x16', 'lite', false],
  ['16x9', 'cinematic', true],
] as const) {
  test(handoff ? 'retains the full-motion picture until both reduced stills are ready' : `reduced still playback is reversible in ${mode} ${aspect}`, async ({ page }) => {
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
    await page.route('**/_astro/index.astro*js', route => route.fulfill({ contentType: 'text/javascript', body: `import { mountIsland } from '/__film/island.ts'; mountIsland(document);` }));
    await page.route('**/__film/**/*.ts', async route => {
      const relative = new URL(route.request().url()).pathname.slice('/__film/'.length);
      let source = readFileSync(join('src/film', relative), 'utf8').replaceAll('import.meta.env.DEV', 'false');
      if (relative === 'island.ts') source = source.replace('const store = createFilmStore(timeline);', 'const store = createFilmStore(timeline); window.__filmTestStore = store;');
      if (relative === 'core/capability.ts' && mode === 'lite') source = source.replace("mode: 'cinematic',", "mode: 'lite',");
      const body = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
      await route.fulfill({ contentType: 'text/javascript', body });
    });
    await page.route('**/content/caption-pages.ts', route => route.fulfill({ contentType: 'text/javascript', body:
      ts.transpileModule(readFileSync('src/content/caption-pages.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText }));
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
        const reports = async () => Number(await stage.getAttribute('data-test-media-reports'));
        const before = await reports();
        const transform = await canvas.evaluate(el => {
          document.querySelector<HTMLButtonElement>('[data-chrome="motion"]')!.click();
          return getComputedStyle(el).transform;
        });
        expect(transform).toBe('matrix(1, 0, 0, 1, 0, 0)');
        await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
        await expect.poll(() => requests.some(path => path.includes('/act-two/') && path.endsWith('/plate.avif'))).toBe(true);
        // The outgoing plate reserves its bytes and finishes decoding while the incoming fetch is blocked.
        await expect.poll(reports).toBeGreaterThanOrEqual(before + 2);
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

test('streams synthetic packed AVIF only after entry and restores pixels after reversing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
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
      await route.fulfill({ response, body: replaced });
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
    await expect.poll(() => failedChunkAttempts).toBe(1);
    await page.evaluate(() => (window as any).__setHidden(true));
    const pausedDraws = await page.evaluate(() => (window as any).__draws);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).__draws)).toBe(pausedDraws);
    await page.evaluate(() => (window as any).__setHidden(false));
    await expect.poll(() => page.evaluate(() => (window as any).__draws)).toBeGreaterThan(pausedDraws);
    const first = await pixel();
    const stage = page.locator('[data-film-stage]');
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'II.1' })));
    await expect.poll(() => failedChunkAttempts).toBe(2);
    expect(await pixel()).toEqual(first);
    releaseRetry();
    await expect.poll(async () => (await pixel())[2]).toBeGreaterThan(150);
    await expect.poll(frameId).toBe(1);
    expect(failedChunkAttempts).toBe(2);
    await expect(page.locator('.terminal-screen')).toBeVisible();
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'I.1' })));
    await expect.poll(pixel).toEqual(first);
    await expect.poll(frameId).toBe(0);
    await expect(page.locator('.terminal-screen')).toBeHidden();
    const seekProgress = async (progress: number) => {
      await page.evaluate(value => {
        const spacer = document.querySelector<HTMLElement>('[data-film-spacer]')!;
        const start = scrollY + spacer.getBoundingClientRect().top;
        window.scrollTo(0, start + (spacer.offsetHeight - innerHeight) * value);
      }, progress);
    };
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
    const lateChunk = page.waitForResponse(response => response.url().includes('/act-five/16x9/540/chunk-0000.bin'));
    releaseFifth();
    await lateChunk;
    await page.waitForTimeout(250);
    expect(await frameId()).toBe(0);
    await stage.evaluate(el => el.dispatchEvent(new CustomEvent('filmseek', { detail: 'V.1' })));
    await expect.poll(frameId).toBe(3);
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
    expect(requests.length).toBeLessThanOrEqual(counts['16x9/540']!);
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

for (const scenario of ['plate retry', 'plate missing', 'frame retry'] as const) test(`hands off at unchanged progress under a one-landscape-bitmap cap (${scenario})`, async ({ page }) => {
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
    await route.fulfill({ response, body: body.replace(/data-decoded-byte-capacity="[^"]*"/, `data-decoded-byte-capacity="${capacity}"`) });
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
