import type { createMediaPlayer } from './media.ts';
import type { createDecoder } from './media-decoder.ts';
import type { MediaTier } from '../core/manifest-types.ts';

export function percentile(samples: readonly number[], p: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

export function measureTransfers(entries: readonly Pick<PerformanceResourceTiming, 'name' | 'initiatorType' | 'startTime' | 'transferSize'>[], urls: ReadonlySet<string>, since: number) {
  let bytes = 0, count = 0;
  for (const entry of entries) {
    if (entry.initiatorType !== 'fetch' || entry.startTime < since || !urls.has(entry.name)) continue;
    bytes += entry.transferSize;
    count++;
  }
  return { bytes, entries: count };
}

export function mountMediaHud(view: Window, player: ReturnType<typeof createMediaPlayer>, decoder: ReturnType<typeof createDecoder>, since: number,
  latestDowngrade: () => readonly [MediaTier, MediaTier] | undefined = () => undefined) {
  const element = view.document.createElement('pre');
  element.dataset.mediaHud = '';
  Object.assign(element.style, { position: 'fixed', zIndex: '9999', left: '0', bottom: '0', background: '#000', color: '#fff', padding: '8px', fontSize: '12px', pointerEvents: 'none' });
  view.document.body.append(element);
  let previous = 0, raf = 0;
  const frames: number[] = [];
  const scrubFrames: number[] = [];
  let scrubAt = 0, scrubProgress: number | undefined;
  const tick = (now: number) => {
    if (previous && now > previous) { frames.push(now - previous); if (frames.length > 300) frames.shift(); }
    previous = now;
    const fps = frames.map(ms => 1000 / ms);
    const decodes = decoder.samples();
    const stats = player.stats();
    const urls = new Set(player.requestedUrls().map(url => new URL(url, view.location.href).href));
    const transfer = measureTransfers(view.performance.getEntriesByType('resource') as PerformanceResourceTiming[], urls, since);
    const transferLabel = transfer.entries < stats.requests ? `${transfer.bytes} (partial ${transfer.entries}/${stats.requests})` : String(transfer.bytes);
    const { aspect, tier } = player.variant();
    const downgrade = latestDowngrade();
    element.textContent = `fps median ${percentile(fps, 0.5).toFixed(1)} p5 ${percentile(fps, 0.05).toFixed(1)}\nLite layered scrub telemetry: FPS median ${percentile(scrubFrames, 0.5).toFixed(1)} (${scrubFrames.length} intervals)\nframe ms ${percentile(frames, 0.5).toFixed(1)}\ndecode ms p50 ${percentile(decodes, 0.5).toFixed(1)} p95 ${percentile(decodes, 0.95).toFixed(1)}\ncache bytes ${stats.decodedBytes} requests ${stats.requests} transfer bytes ${transferLabel}\npath ${decoder.path()} tier ${tier} aspect ${aspect}`;
    if (downgrade) element.textContent += `\nCinematic downgrade: ${downgrade[0]} → ${downgrade[1]}`;
    raf = view.requestAnimationFrame(tick);
  };
  raf = view.requestAnimationFrame(tick);
  return {
    scrubPaint(progress: number, now: number) {
      if (scrubProgress === progress) return;
      if (scrubAt && now > scrubAt && now - scrubAt < 250) {
        scrubFrames.push(1000 / (now - scrubAt));
        if (scrubFrames.length > 300) scrubFrames.shift();
      }
      scrubAt = now;
      scrubProgress = progress;
    },
    pauseScrub() { scrubAt = 0; scrubProgress = undefined; },
    destroy() { view.cancelAnimationFrame(raf); element.remove(); },
  };
}
