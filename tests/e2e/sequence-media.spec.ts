import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateManifest } from '../../scripts/manifest/schema.ts';

test('streams synthetic packed AVIF only after entry and restores pixels after reversing', async ({ page }) => {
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
