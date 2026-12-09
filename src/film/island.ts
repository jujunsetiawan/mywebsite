import { wireForm } from './adapters/form.ts';
import { mountCanvas } from './adapters/canvas.ts';
import { createMediaPlayer, type DisplayFrame } from './adapters/media.ts';
import { createDecoder } from './adapters/media-decoder.ts';
import { mountChrome } from './adapters/chrome.ts';
import { mountCaptions } from './adapters/captions.ts';
import { mountHolds } from './adapters/holds.ts';
import { mountKeyboard } from './adapters/keyboard.ts';
import { mountOverlay } from './adapters/overlay.ts';
import { mountScrollAdapter } from './adapters/scroll.ts';
import { mountFilmLifecycle } from './adapters/lifecycle.ts';
import { mountFilmLanguage } from './adapters/i18n.ts';
import type { FilmCopy } from './adapters/language-switch.ts';
import { publishTransitions } from './adapters/transitions.ts';
import { browserFilmStorage } from './adapters/storage.ts';
import { browserMotionPreference } from './adapters/motion-preference.ts';
import { browserEntryAudio } from './adapters/audio.ts';
import { mountFullscreen } from './adapters/fullscreen.ts';
import { browserCapabilityHints, compactLayoutQuery, runCapabilityBenchmark } from './adapters/capability-browser.ts';
import { isBeatMap, totalWeight, type BeatMap } from './core/beat-map.ts';
import { selectAsset } from './core/assets.ts';
import { connectMotion, createScrubMonitor, readCapabilityPolicy, recommendCapability, resolveCapability, stageShortEdge } from './core/capability.ts';
import { playbackManifest, isMonitorFrames, type MonitorFrames, type MediaShot, type MediaTier } from './core/manifest-types.ts';
import { resolveViewport, stageAspect } from './core/viewport.ts';
import { createFilmStore } from './core/store.ts';
import { createFilmClock } from './core/clock.ts';
import { createBufferDeadline } from './core/playhead.ts';
import { buildTimeline } from './core/timeline.ts';
import { describeSequenceFrame } from './systems/sequence.ts';
import { createFlashRun, evaluateFlash, parseFlashPolicy } from './systems/flash.ts';
import { createFlashLimiter, type FlashGrant } from './core/flash-limiter.ts';
import { describeStills } from './systems/stills.ts';
import { planPreload } from './systems/preload.ts';
import { describeOverlayFrame, selectMonitorQuad } from './systems/overlays.ts';
import { describeTransitions } from './systems/crossings.ts';
import { breatheQuad, describeAmbient } from './systems/ambient.ts';
import { translateLayer } from './systems/parallax.ts';

export function mountIsland(root: Document) {
  let copy: FilmCopy | undefined;
  try {
    const initial: unknown = JSON.parse(root.querySelector('#film-copy')?.textContent ?? 'null');
    if (initial && typeof initial === 'object' && !Array.isArray(initial) &&
        Object.values(initial).every(value => typeof value === 'string')) copy = initial as FilmCopy;
  } catch { /* leave the static page usable */ }
  const form = root.querySelector<HTMLFormElement>('#contact-form');
  if (form) wireForm(form, (key) => copy?.[key] ?? key);

  const host = root.querySelector<HTMLElement>('[data-film-stage]');
  const spacer = root.querySelector<HTMLElement>('[data-film-spacer]');
  const entry = root.querySelector<HTMLElement>('[data-film-entry]');
  const offerPresentation = root.querySelector<HTMLElement>('[data-offer-presentation]');
  entry?.focus({ preventScroll: true });
  if (!host || !spacer) return null;
  let manifest: unknown;
  let map: BeatMap;
  try {
    manifest = JSON.parse(host.dataset.manifest ?? '');
    map = JSON.parse(host.dataset.beatMap ?? '') as BeatMap;
  } catch {
    return null;
  }
  const assets = playbackManifest(manifest);
  if (!assets || !isBeatMap(map)) return null;
  const view = root.defaultView;
  const storage = view ? browserFilmStorage(view) : undefined;
  const source = view ? browserMotionPreference(view) : undefined;
  const savedMotion = storage?.read('motion');
  const capability = resolveCapability(assets, source, savedMotion);
  if (!capability) return null;
  const timeline = buildTimeline(map, assets);
  if (timeline && view) {
    const store = createFilmStore(timeline, capability);
    const stopMotion = connectMotion(store, source, savedMotion, motion => storage?.write('motion', motion));
    root.documentElement.dataset.motion = store.getSnapshot().motion;
    store.subscribeProgress(({ from, to, cause }) => {
      publishTransitions(host, describeTransitions(timeline, from, to, cause));
    });
    let canvas: ReturnType<typeof mountCanvas> | null = null;
    let overlay: ReturnType<typeof mountOverlay> | null = null;
    const clock = createFilmClock(() => view.performance.now());
    clock.setPaused('visibility', true);
    let active = false;
    let animation = 0;
    let flashActive = false;
    const flashPolicy = parseFlashPolicy(host.dataset.flashPolicy);
    const flashRun = createFlashRun();
    const flashGrants: FlashGrant[] = [];
    const flashLimiter = createFlashLimiter({
      onGrant: grant => {
        flashGrants.push(grant);
        if (flashGrants.length > 64) flashGrants.splice(0, flashGrants.length - 64);
        host.dispatchEvent(new CustomEvent('flashGranted', { detail: { cueId: grant.cueId, at: grant.at }, bubbles: true }));
      },
    });
    let player: ReturnType<typeof createMediaPlayer> | null = null;
    let decoder: ReturnType<typeof createDecoder> | null = null;
    let committed: DisplayFrame | null = null;
    let ready: DisplayFrame | null = null;
    let handoff = false;
    let adaptiveHandoff = false;
    let motionHandoff = false;
    let lastMotion = store.getSnapshot().motion;
    const stillReady = new Map<string, DisplayFrame>();
    let stillSettled = false;
    let requestEpoch = 0;
    let requested = '';
    let requestFailed = false;
    let litePlaceholder = false;
    let disposed = false;
    let audio: ReturnType<typeof browserEntryAudio> | undefined;
    const benchmarkLifetime = new AbortController();
    let hud: { destroy(): void; scrubPaint(progress: number, now: number): void; pauseScrub(): void } | null = null;
    const mediaEnabled = assets.mediaVersion !== 'placeholder-v1';
    let lastTier = store.getSnapshot().tier;
    const startupPoster = host.querySelector<SVGElement>('[data-film-startup-poster]');
    let candidate: number | null = null;
    let acceptCandidate: ((paintedAt?: number, tier?: MediaTier) => boolean) | null = null;
    let candidateIsCurrent: (() => boolean) | undefined;
    let blockedBeat: string | null = null;
    let displayedProgress = store.getSnapshot().progress;
    let startupResolved = false;
    let fallbackStartedAt = 0;
    const deadline = createBufferDeadline(Number(host.dataset.assetNotReadyTimeoutMs), beat => store.degradeBeat(beat));
    const policy = readCapabilityPolicy(host.dataset.capabilityPolicy);
    const scrub = createScrubMonitor(policy);
    let latestDowngrade: readonly [MediaTier, MediaTier] | undefined;
    const clearCandidate = () => {
      scrub.breakContinuity();
      if (candidate !== null) {
        canvas?.discardPending();
        requested = '';
        requestEpoch++;
        player?.cancel();
      }
      candidate = null;
      acceptCandidate = null;
      candidateIsCurrent = undefined;
      blockedBeat = null;
      deadline.clear();
    };
    const commitProgress = (progress: number, temporary = false) => {
      displayedProgress = progress;
      if (!temporary) startupResolved = true;
      startupPoster?.setAttribute('hidden', '');
    };
    const publishCandidate = (progress: number) => {
      if (candidate === progress) acceptCandidate?.();
    };
    const assetFor = (state: ReturnType<typeof store.getSnapshot>, beat?: string, beatShot?: MediaShot) => selectAsset({
      mode: state.tier, motion: state.motion, aspect: state.aspect, requestedTier: state.assetTier, beatShot,
    }, beat && state.beatAssetOverrides.includes(beat) ? 'layers' : undefined);
    const startMedia = () => {
      if (!mediaEnabled || player) return;
      const mediaStartedAt = view.performance.now();
      decoder = createDecoder(() => new Worker(new URL('./adapters/media-decode.worker.ts', import.meta.url), { type: 'module' }),
        (bytes, type) => createImageBitmap(new Blob([bytes], { type })));
      const configuredCapacity = Number(host.dataset.decodedByteCapacity);
      const capacity = Number.isSafeInteger(configuredCapacity) && configuredCapacity > 0 ? configuredCapacity : 64 * 1024 * 1024;
      const state = store.getSnapshot();
      const asset = assetFor(state);
      player = createMediaPlayer({ version: assets.mediaVersion, aspect: asset.aspect, tier: asset.kind === 'sequence' ? asset.tier : state.assetTier, capacity,
        shotOrder: timeline.beats.flatMap(beat => beat.shots), fetcher: url => view.fetch(url), decode: (bytes, type) => decoder!.decode(bytes, type),
        onReleaseCommitted: picture => {
          if (ready === picture || (!ready && committed === picture && lastMotion === 'full' && !motionHandoff)) canvas?.discardPending();
          if (committed === picture) committed = null;
          if (ready === picture) ready = null;
        },
        onStats: detail => host.dispatchEvent(new CustomEvent('filmmediastats', { detail, bubbles: true })) });
      if (import.meta.env.DEV && new URLSearchParams(view.location.search).get('hud') === '1') {
        const hudPlayer = player, hudDecoder = decoder;
        void import('./adapters/media-hud.ts').then(({ mountMediaHud }) => {
          if (!disposed) hud = mountMediaHud(view, hudPlayer, hudDecoder, mediaStartedAt, () => latestDowngrade);
        });
      }
    };
    view.addEventListener('pagehide', event => {
      audio?.setVisible(false);
      if (event.persisted) return;
      audio?.destroy();
      disposed = true;
      benchmarkLifetime.abort();
      if (animation) view.cancelAnimationFrame(animation);
      lifecycle.destroy();
      stopMotion();
      hud?.destroy();
      scroll.destroy();
      canvas?.destroy();
      player?.destroy();
      decoder?.destroy();
    });
    const monitorData = new Map<string, MonitorFrames | null>();
    const pending = new Set<string>();
    const render = (published = store.getSnapshot()) => {
      if (!active || disposed) return;
      const state = candidate === null ? published : { ...published, progress: candidate };
      const context = { timeline, state, time: clock.now(), geometry: {
        stageWidth: host.clientWidth, stageHeight: host.clientHeight, dpr: view.devicePixelRatio || 1,
      } };
      const frame = timeline.resolve(state.progress);
      const flash = evaluateFlash(flashRun, { timeline, state, time: view.performance.now(), grants: flashGrants, policy: flashPolicy },
        (cueId, at) => flashLimiter.request(cueId, at, state.motion));
      flashActive = flash.active;
      overlay?.renderFlash(flash.draw);
      if (mediaEnabled) {
        if (!canvas || !player) return;
        const beatShot = state.motion === 'full' && (state.tier === 'lite' || state.beatAssetOverrides.includes(frame.beat))
          ? timeline.beats.find(beat => beat.id === frame.beat)?.shots[0] as MediaShot | undefined : undefined;
        const asset = assetFor(state, frame.beat, beatShot);
        // Stills and layers do not use the negotiated sequence resolution.
        const tier = asset.kind === 'sequence' ? asset.tier : player.variant().tier;
        const variantChanged = player.setVariant(asset.aspect, tier);
        if (variantChanged) scrub.clearWindow();
        if (variantChanged || lastTier !== state.tier) handoff = true;
        lastTier = state.tier;
        if (variantChanged || state.motion !== lastMotion) {
          motionHandoff = state.motion !== lastMotion || motionHandoff;
          lastMotion = state.motion;
          if (asset.kind !== 'layers' && !committed?.layers && committed?.aspect !== asset.aspect) overlay?.renderMonitor(null, context.geometry.dpr);
        }
        const project = (picture: DisplayFrame) => resolveViewport({ frameWidth: picture.bitmap.width, frameHeight: picture.bitmap.height,
          ...context.geometry, fit: 'cover' });
        const redrawCommitted = () => {
          if (!committed || motionHandoff) return;
          const picture = committed;
          const displayedShot = assets.shots.find(shot => shot.id === picture.shot);
          const ambient = displayedShot && !picture.plate && !picture.layers ? describeAmbient(displayedShot, context.time, state.motion) : undefined;
          const frame = timeline.resolve(displayedProgress);
          try {
            const geometry = project(picture);
            const layers = picture.layers?.map((layer, i) => ({ ...translateLayer(geometry, layer, frame.localT, context.time, i === 0), bitmap: layer.bitmap }));
            const anchor = picture.layers?.findIndex(layer => layer.monitor) ?? -1;
            canvas?.render({ ...geometry, dpr: context.geometry.dpr, bitmap: picture.bitmap, ambient, layers, flash: flash.draw }, () => {
              const quad = picture.layers?.[anchor]?.monitor ?? picture.quad;
              overlay?.renderMonitor(picture.aspect === asset.aspect && quad ? breatheQuad(quad, ambient?.breath ?? 0) : null, layers?.[anchor] ?? geometry);
            });
          } catch { /* Stage geometry can be unavailable while hidden. */ }
        };
        if (asset.kind === 'layers' && beatShot) {
          const stack = asset.stack!;
          const degraded = state.tier === 'cinematic';
          const key = `lite/${tier}/${stack.map(layer => layer.url).join('|')}`;
          if (requested !== key) {
            requested = key;
            fallbackStartedAt = context.time;
            const epoch = ++requestEpoch;
            requestFailed = false;
            litePlaceholder = false;
            ready = null;
            canvas.discardPending();
            player.cancel();
            const current = () => epoch === requestEpoch && active && !disposed;
            const onUpdate = (plate: DisplayFrame) => { if (current() && ready === plate) render(); };
            const request = degraded ? player.requestFallback(beatShot, stack, onUpdate) : player.requestLayers(beatShot, stack);
            void request.then(async picture => {
              if (!current()) return;
              if (!picture && !degraded) {
                picture = await player?.requestPlate({ shot: beatShot, frame: 0, waitForSpace: true }, { onUpdate }) ?? null;
              }
              if (current()) {
                ready = picture;
                litePlaceholder = !picture;
                render();
                schedule();
              }
            });
          }
          if (ready) {
            const picture = ready;
            try {
              const geometry = project(picture);
              const layers = picture.layers?.map((layer, i) => ({ ...translateLayer(geometry, layer, frame.localT, context.time, i === 0), bitmap: layer.bitmap }));
              const anchor = picture.layers?.findIndex(layer => layer.monitor) ?? -1;
              canvas.render({ ...geometry, dpr: context.geometry.dpr, bitmap: picture.bitmap, layers, flash: flash.draw }, () => {
                committed = picture;
                commitProgress(state.progress);
                motionHandoff = false;
                player?.commit(picture);
                overlay?.render(describeOverlayFrame(context), true);
                overlay?.renderMonitor(picture.layers?.[anchor]?.monitor ?? picture.quad, layers?.[anchor] ?? geometry);
                if (layers && state.cause === 'scroll') hud?.scrubPaint(state.progress, view.performance.now());
                else hud?.pauseScrub();
                publishCandidate(state.progress);
                schedule();
              });
            } catch { /* Stage geometry can be unavailable while hidden. */ }
          } else if (degraded) {
            redrawCommitted();
            // Even a lost plate must not make this beat a permanent scroll barrier.
            if (candidate !== null && (litePlaceholder || context.time - fallbackStartedAt >= deadline.timeoutMs)) {
              const accept = acceptCandidate;
              queueMicrotask(() => { if (accept && accept === acceptCandidate) accept(); });
            }
          } else if (litePlaceholder && state.tier === 'lite') {
            const placeholder = describeSequenceFrame(context);
            canvas.render(placeholder ? { ...placeholder, flash: flash.draw } : null, () => {
              committed = null;
              overlay?.render(describeOverlayFrame(context));
              overlay?.renderMonitor(null, context.geometry.dpr);
              hud?.pauseScrub();
            });
          }
          return;
        }
        if (asset.kind === 'plate') {
          const stills = describeStills(timeline.beats, state.progress, map.defaults?.stillCrossfade ?? 0.04);
          const preferred = stills.dominant as MediaShot;
          const alternate = stills.plates.find(plate => plate.shot.id !== preferred.id)?.shot as MediaShot | undefined;
          const key = `plate/${state.tier}/${asset.aspect}/${tier}/${stills.index}/${preferred.id}/${alternate?.id ?? ''}`;
          if (requested !== key) {
            requested = key;
            const epoch = ++requestEpoch;
            requestFailed = false;
            ready = null;
            stillReady.clear();
            stillSettled = false;
            canvas.discardPending();
            const current = () => epoch === requestEpoch && active && !disposed;
            void player.requestStills(alternate ? [preferred, alternate] : [preferred], picture => {
              if (!current()) return;
              stillReady.set(picture.shot, picture);
              render();
            }).then(() => {
              if (!current()) return;
              stillSettled = true;
              if (motionHandoff) render();
            });
            void player.preloadStills([timeline.beats[stills.index - 1], timeline.beats[stills.index + 1]]
              .flatMap(beat => beat ? [beat.shots[0] as MediaShot] : [])
              .filter(shot => shot.id !== preferred.id && shot.id !== alternate?.id));
          }
          const first = stillReady.get(stills.plates[0]!.shot.id);
          const second = stills.plates[1] ? stillReady.get(stills.plates[1].shot.id) : undefined;
          const base = first ?? second;
          if (!base) return; // The canvas retains its last committed pixels while media settles.
          if (motionHandoff && alternate && canvas.hasPainted() && !stillSettled && !(first && second)) return;
          const dominant = stillReady.get(preferred.id) ?? base;
          try {
            const geometry = project(base);
            const blend = first && second ? { ...project(second), bitmap: second.bitmap, weight: stills.plates[1]!.weight } : undefined;
            const anchorGeometry = dominant === base ? geometry : blend!;
            canvas.render({ ...geometry, bitmap: base.bitmap, dpr: context.geometry.dpr, blend, flash: flash.draw }, () => {
              committed = dominant;
              commitProgress(state.progress);
              motionHandoff = false;
              player?.commit(dominant);
              overlay?.render(describeOverlayFrame(context), true);
              overlay?.renderMonitor(dominant.quad, anchorGeometry);
            });
          } catch { /* Stage geometry can be unavailable while hidden. */ }
          return;
        }
        // The same asset can occur at different timeline positions with different windows.
        const key = `${asset.kind}/${asset.aspect}/${tier}/${frame.shot.id}:${frame.frame}:${frame.position}`;
        if (requested !== key) {
          requested = key;
          const epoch = ++requestEpoch;
          requestFailed = false;
          ready = null;
          canvas.discardPending();
          player.cancel();
          const temporary = asset.kind === 'sequence';
          const switching = handoff || motionHandoff || !temporary;
          const target = { shot: frame.shot as MediaShot, frame: frame.frame, position: frame.position, waitForSpace: switching || candidate !== null };
          const current = () => epoch === requestEpoch && active && !disposed;
          let frameRetried = false, plateRetried = false;
          const loadFrame = () => void player?.request(target).then(result => {
            if (!current()) return;
            if (result) { ready = result; handoff = false; render(); }
            else if (switching && handoff && !frameRetried) { frameRetried = true; loadFrame(); }
            else if (!switching && candidate !== null && !frameRetried) { frameRetried = true; loadFrame(); }
            else if (!switching) requestFailed = true;
          });
          const loadPlate = () => void player?.requestPlate(target, { temporary, onUpdate: picture => {
            if (current() && (ready ?? committed) === picture) render();
          } }).then(result => {
            if (!current() || (temporary && !handoff)) return;
            if (result) { ready = result; render(); }
            else if (!plateRetried) { plateRetried = true; loadPlate(); }
          });
          if (asset.kind === 'sequence') {
            void player.preload(planPreload(timeline, state.progress, asset.aspect), assets.shots);
            loadFrame();
          }
          const matchingPlate = committed?.plate && committed.shot === target.shot.id && committed.aspect === asset.aspect && committed.tier === tier;
          if (candidate === null && switching && (!motionHandoff || !temporary) && !matchingPlate) loadPlate();
        }
        const picture = ready ?? (motionHandoff || committed?.layers ? null : committed);
        const epoch = requestEpoch;
        const accept = acceptCandidate;
        const isCurrentCandidate = candidateIsCurrent;
        if (picture) {
          try {
            const displayedShot = assets.shots.find(shot => shot.id === picture.shot);
            const ambient = displayedShot && !picture.plate ? describeAmbient(displayedShot, context.time, state.motion) : undefined;
            const geometry = project(picture);
            canvas.render({ ...geometry, bitmap: picture.bitmap, dpr: context.geometry.dpr, ambient, flash: flash.draw }, paintedAt => {
              committed = picture;
              const matched = picture === ready && (!picture.plate || candidate === null);
              if (matched) commitProgress(state.progress, picture.plate);
              motionHandoff = false;
              player?.commit(picture);
              overlay?.render(describeOverlayFrame(matched ? context : { ...context, state: { ...state, progress: displayedProgress } }), true);
              overlay?.renderMonitor(picture.aspect === asset.aspect && picture.quad ? breatheQuad(picture.quad, ambient?.breath ?? 0) : null, geometry);
              if (matched && !picture.plate && adaptiveHandoff) {
                adaptiveHandoff = false;
                deadline.clear();
              }
              if (accept) {
                if (matched && !picture.plate && asset.kind === 'sequence') accept(paintedAt, asset.tier);
                else scrub.breakContinuity(); // A canvas opportunity elapsed without a sequence candidate.
              }
              schedule();
            }, () => active && !disposed && !root.hidden && epoch === requestEpoch &&
              (!accept || (accept === acceptCandidate && isCurrentCandidate?.() === true)));
          } catch { /* Stage geometry can be unavailable while hidden. */ }
        } else redrawCommitted();
        return;
      }
      const url = frame.shot.monitorFrames;
      const quad = url ? selectMonitorQuad(frame, monitorData.get(url) ?? undefined) : null;
      const breath = describeAmbient(frame.shot, context.time, state.motion)?.breath ?? 0;
      const placeholder = describeSequenceFrame(context);
      canvas?.render(placeholder ? { ...placeholder, flash: flash.draw } : null, () => {
        overlay?.render(describeOverlayFrame(context));
        overlay?.renderMonitor(quad ? breatheQuad(quad, breath) : null, context.geometry.dpr);
      });
      if (overlay && url && !monitorData.has(url) && !pending.has(url)) {
        pending.add(url);
        void view.fetch(url).then(response => {
          if (!response.ok) throw new Error('Frame data unavailable');
          return response.json();
        }).then((data: unknown) => {
          monitorData.set(url, isMonitorFrames(data, frame.shot.frameCount) ? data : null);
        }).catch(() => { monitorData.set(url, null); }).finally(() => {
          pending.delete(url);
          render();
        });
      }
    };
    const tick = () => {
      animation = 0;
      if (!active) return;
      render();
      const state = store.getSnapshot();
      const beat = timeline.resolve(state.progress).beat;
      if (player && (!startupResolved || adaptiveHandoff) && candidate === null && state.tier === 'cinematic' && state.motion === 'full'
        && !state.beatAssetOverrides.includes(beat)) deadline.block(beat, clock.now());
      schedule();
    };
    const schedule = () => {
      const state = store.getSnapshot();
      const needsClock = mediaEnabled && committed ? committed.layers || (!committed.plate && assets.shots.find(shot => shot.id === committed?.shot)?.ambient)
        : timeline.resolve(state.progress).shot.ambient;
      const waitingForFirstFrame = player && state.tier === 'cinematic' && (!startupResolved || adaptiveHandoff) && !state.beatAssetOverrides.includes(timeline.resolve(state.progress).beat);
      if (active && canvas && state.motion === 'full' && (needsClock || waitingForFirstFrame || flashActive) && !animation) {
        animation = view.requestAnimationFrame(tick);
      }
    };
    const lifecycle = mountFilmLifecycle(root, host, allowed => {
      if (active === allowed) return;
      active = allowed;
      clock.setPaused('visibility', !allowed);
      canvas?.setPaused(!allowed);
      if (!allowed) { clearCandidate(); canvas?.discardPending(); player?.cancel(); requested = ''; requestEpoch++; hud?.pauseScrub(); }
      if (!allowed && animation) { view.cancelAnimationFrame(animation); animation = 0; }
      if (allowed) { render(); schedule(); }
    });
    let lastVariant = '';
    let lastPresentation = store.getSnapshot().tier;
    store.subscribe((state) => {
      const variant = `${state.tier}/${state.assetTier}/${state.aspect}/${state.motion}`;
      if (state.tier === 'cinematic' && lastPresentation === 'lite' && state.tierSource === 'manual') {
        scrub.reset();
        latestDowngrade = undefined;
      }
      lastPresentation = state.tier;
      if (state.tier !== 'cinematic' || state.motion !== 'full' || state.cause === 'seek' || state.cause === 'boot' ||
        state.beatAssetOverrides.includes(timeline.resolve(state.progress).beat)) adaptiveHandoff = false;
      if (variant !== lastVariant || state.cause === 'seek' || state.cause === 'boot') clearCandidate();
      lastVariant = variant;
      host.dataset.filmProgress = String(state.progress);
      host.dataset.filmCause = state.cause;
      if (root.documentElement.dataset.motion !== state.motion) root.documentElement.dataset.motion = state.motion;
      if (state.motion !== lastMotion) canvas?.resetTransform();
      if (state.motion === 'reduced' && animation) { view.cancelAnimationFrame(animation); animation = 0; }
      if (state.motion !== 'full' || state.tier !== 'lite') hud?.pauseScrub();
      offerPresentation?.toggleAttribute('data-active', host.hasAttribute('data-activated') && timeline.resolve(state.progress).beat === 'offer');
      if (requestFailed && candidate === null && state.cause !== 'resume') requested = '';
      render(state);
      schedule();
    });
    const fullscreen = mountFullscreen(root, benchmarkLifetime.signal);
    const measureAspect = () => store.setAspect(stageAspect(host.clientWidth, host.clientHeight));
    measureAspect();
    const scroll = mountScrollAdapter(root, {
      stage: host,
      spacer,
      totalWeight: totalWeight(map.beats),
      onResizeSettled: measureAspect,
      onResizeStart: clearCandidate,
      onRetarget: () => {
        // Drop a queued paint; retain the deadline when the new sample is still in the same beat.
        if (candidate !== null) {
          scrub.breakContinuity();
          canvas?.discardPending();
          candidate = null;
          acceptCandidate = null;
          candidateIsCurrent = undefined;
        }
      },
      onProgress: (update, acceptPaint) => {
        host.dataset.filmSource = update.inputSource ?? '';
        const state = store.getSnapshot();
        if (mediaEnabled && player && update.cause === 'scroll' && state.tier === 'cinematic' && state.motion === 'full') {
          if (adaptiveHandoff) {
            host.dataset.filmSettled = 'false';
            return false; // Keep chasing the same scroll target after the fixed-playhead handoff.
          }
          if (candidate !== null && !ready) scrub.breakContinuity();
          candidate = update.progress;
          candidateIsCurrent = acceptPaint?.isCurrent;
          acceptCandidate = (paintedAt, tier) => {
            if (!acceptPaint?.()) return false;
            candidate = null;
            acceptCandidate = null;
            candidateIsCurrent = undefined;
            blockedBeat = null;
            deadline.clear();
            store.setProgress(update.progress, update.cause);
            host.dataset.filmSettled = String(update.settled);
            const nextTier = active && tier && paintedAt !== undefined && update.progress !== state.progress
              ? scrub.paint(paintedAt, tier) : null;
            if (update.settled || !tier) scrub.breakContinuity();
            if (nextTier && tier) {
              latestDowngrade = [tier, nextTier];
              adaptiveHandoff = true;
              store.setAssetTier(nextTier);
            }
            return true;
          };
          const beat = timeline.resolve(update.progress).beat;
          if (blockedBeat !== beat) { blockedBeat = beat; deadline.clear(); }
          if (state.cause !== 'clamp') store.setProgress(state.progress, 'clamp');
          else render();
          if (active && !state.beatAssetOverrides.includes(beat)) deadline.block(beat, clock.now());
          host.dataset.filmSettled = 'false';
          return false;
        } else clearCandidate();
        store.setProgress(update.progress, update.cause);
        host.dataset.filmSettled = String(update.settled);
      },
    });
    store.subscribeHolds(() => { clearCandidate(); render(); });
    const chrome = mountChrome(root, timeline, store, scroll);
    const captions = mountCaptions(root, timeline, store);
    if (copy) mountFilmLanguage(root, copy, next => { copy = next; }, captions.render);
    const motionControls = root.querySelectorAll<HTMLButtonElement>('[data-i18n-motion]');
    let renderedMotion: ReturnType<typeof store.getSnapshot>['motion'] | undefined;
    const renderMotion = () => {
      renderedMotion = store.getSnapshot().motion;
      const reduced = renderedMotion === 'reduced';
      const pressed = String(reduced);
      for (const button of motionControls) {
        if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
        const key = button.dataset.i18nMotion?.split(';')[reduced ? 1 : 0];
        const label = key === undefined ? undefined : copy?.[key];
        if (label !== undefined && label !== button.textContent) button.textContent = label;
      }
    };
    for (const button of motionControls) button.addEventListener('click', () => {
      store.setMotion(store.getSnapshot().motion === 'full' ? 'reduced' : 'full', 'explicit');
    });
    store.subscribe(({ motion }) => { if (motion !== renderedMotion) renderMotion(); });
    root.addEventListener('film-language-change', renderMotion);
    renderMotion();
    mountHolds(root, store, scroll);
    const media = compactLayoutQuery(view);
    const isCompact = () => media?.matches ?? (view.innerWidth <= 320 || view.innerHeight <= 480);
    const topBar = root.querySelector<HTMLElement>('.film-bar--top');
    const bottomBar = root.querySelector<HTMLElement>('.film-bar--bottom');
    const topControls = topBar?.querySelector<HTMLElement>('.film-scroll-controls');
    const bottomControls = bottomBar?.querySelector<HTMLElement>('.film-scroll-controls');
    const menuControls = root.querySelector<HTMLElement>('[data-menu-controls]');
    const menuPanel = root.querySelector<HTMLElement>('[data-hold-panel="menu"]');
    const reflow = () => {
      if (!topControls || !bottomControls || !menuControls || !topBar || !bottomBar) return;
      if (isCompact()) {
        if (topControls.parentElement === menuControls) return;
        const focusWasInChrome = topControls.contains(root.activeElement) || bottomControls.contains(root.activeElement);
        menuControls.append(topControls, bottomControls);
        if (focusWasInChrome) root.querySelector<HTMLElement>('[data-hold-trigger="menu"]')?.focus({ preventScroll: true });
      } else {
        if (store.getHolds().includes('menu') || topControls.parentElement === topBar) return;
        const focusWasInMenu = !!menuPanel?.contains(root.activeElement);
        const focusWasTrigger = root.activeElement === root.querySelector('[data-hold-trigger="menu"]');
        topBar.append(topControls);
        bottomBar.append(bottomControls);
        if (focusWasInMenu || focusWasTrigger) {
          const remaining = store.getHolds().at(-1);
          const target = remaining
            ? root.querySelector<HTMLElement>(`[data-hold-panel="${remaining}"] [data-hold-close]`)
            : topControls.querySelector<HTMLElement>('a, button');
          target?.focus({ preventScroll: true });
        }
      }
    };
    store.subscribeHolds(({ holds, cause }) => {
      if (holds.includes('menu') || isCompact() || topControls?.parentElement !== menuControls) return;
      reflow();
      if (cause === 'hold' && holds.length === 0) topControls?.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true });
    });
    if (typeof media?.addEventListener === 'function') media.addEventListener('change', reflow);
    else if (typeof media?.addListener === 'function') media.addListener(reflow);
    else view.addEventListener('resize', reflow);
    reflow();
    mountKeyboard(root, host, destination => { chrome[destination](); }, () => store.getHolds().length > 0);
    host.addEventListener('filmseek', (event) => {
      const beatId = (event as CustomEvent<string>).detail;
      if (store.seek(beatId)) scroll.scrollToProgress(store.getSnapshot().progress);
    });
    host.dataset.filmState = 'ready';
    if (entry) {
      entry.dataset.active = '';
      entry.setAttribute('aria-modal', 'true');
      const inertBackground: Element[] = [];
      for (let current: Element = entry; current.parentElement; current = current.parentElement) {
        for (const sibling of Array.from(current.parentElement.children)) {
          if (sibling !== current && !sibling.hasAttribute('inert')) {
            sibling.setAttribute('inert', '');
            inertBackground.push(sibling);
          }
        }
        if (current.parentElement === root.body) break;
      }
      const dismiss = () => {
        audio?.dismiss();
        inertBackground.forEach(element => element.removeAttribute('inert'));
        entry.hidden = true;
        entry.removeAttribute('aria-modal');
      };
      const startContainer = entry.querySelector<HTMLElement>('[data-entry-start-container]');
      if (startContainer) startContainer.hidden = false;
      const soundContainer = entry.querySelector<HTMLElement>('[data-entry-sound-container]');
      const sound = entry.querySelector<HTMLButtonElement>('[data-entry-sound]');
      const soundStatus = entry.querySelector<HTMLElement>('[data-entry-sound-status]');
      audio = browserEntryAudio(view, state => {
        sound?.setAttribute('aria-pressed', String(state === 'on' || state === 'pending'));
        if (soundStatus) {
          const key = `entry.sound-${state}`;
          soundStatus.dataset.i18n = key;
          soundStatus.textContent = copy?.[key] ?? '';
        }
      }, !root.hidden);
      sound?.addEventListener('click', () => audio?.toggle());
      if (soundContainer) soundContainer.hidden = false;
      if (soundStatus) soundStatus.hidden = false;
      const updateAudioVisibility = () => audio?.setVisible(!root.hidden);
      root.addEventListener('visibilitychange', updateAudioVisibility, { signal: benchmarkLifetime.signal });
      view.addEventListener('pageshow', updateAudioVisibility, { signal: benchmarkLifetime.signal });
      const motionContainer = entry.querySelector<HTMLElement>('[data-entry-motion-container]');
      if (motionContainer) motionContainer.hidden = false;
      const pair = entry.querySelector<HTMLElement>('[data-entry-tier-pair]');
      if (pair) {
        const cinematic = pair.querySelector<HTMLButtonElement>('[data-entry-tier="cinematic"]');
        const lite = pair.querySelector<HTMLButtonElement>('[data-entry-tier="lite"]');
        const helper = entry.querySelector<HTMLElement>('[data-entry-tier-help]');
        const renderTier = ({ tier, tierSource, motion, recommendedTier }: ReturnType<typeof store.getSnapshot>) => {
          for (const button of [cinematic, lite]) {
            const pressed = String(tier === button?.dataset.entryTier);
            if (button?.getAttribute('aria-pressed') !== pressed) button?.setAttribute('aria-pressed', pressed);
          }
          if (helper) helper.hidden = tierSource === 'manual' || tier !== 'lite' || !(motion === 'reduced' || recommendedTier === 'lite');
        };
        cinematic?.addEventListener('click', () => store.setTier('cinematic'));
        lite?.addEventListener('click', () => store.setTier('lite'));
        store.subscribe(renderTier);
        renderTier(store.getSnapshot());
        pair.hidden = false;
      }
      entry.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(entry.querySelectorAll<HTMLElement>('#entry-title, [data-entry-start], [data-entry-sound], [data-entry-tier], [data-entry-motion], [data-entry-skip], [data-entry-contact]'));
        const index = controls.indexOf(root.activeElement as HTMLElement);
        const next = event.shiftKey ? (index <= 0 ? controls.length - 1 : index - 1) : (index + 1) % controls.length;
        if (controls[next]) {
          event.preventDefault();
          controls[next].focus();
        }
      });
      const activate = () => {
        dismiss();
        host.dataset.activated = '';
        root.documentElement.dataset.filmActive = '';
        root.querySelectorAll<HTMLElement>('[data-film-chrome]').forEach(element => { element.hidden = false; });
        canvas ??= mountCanvas(host);
        measureAspect();
        startMedia();
        canvas.setPaused(!active);
        overlay ??= mountOverlay(host);
        render();
        schedule();
      };
      entry.querySelector<HTMLButtonElement>('[data-entry-start]')?.addEventListener('click', () => {
        audio?.start();
        fullscreen.enter();
        activate();
        scroll.scrollToProgress(0);
        store.setProgress(0, 'boot');
        root.querySelector<HTMLElement>('[data-act-one]')?.focus({ preventScroll: true });
      });
      const skip = timeline.beats.findIndex(beat => beat.id === 'offer');
      const bindSeek = (selector: string, beat: string | undefined, focus?: string) => {
        entry.querySelector<HTMLAnchorElement>(selector)?.addEventListener('click', event => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (!beat || timeline.startOf(beat) === null) {
            dismiss();
            return;
          }
          event.preventDefault();
          activate();
          if (store.seek(beat)) scroll.scrollToProgress(store.getSnapshot().progress);
          if (focus) root.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
        });
      };
      bindSeek('[data-entry-skip]', skip > 0 ? timeline.beats[skip - 1]?.id : undefined, '[data-act-five]');
      bindSeek('[data-entry-contact]', timeline.startOf('offer') === null ? undefined : 'offer', '[data-offer-heading]');
      if (pair) {
        const edge = stageShortEdge(host.clientWidth, host.clientHeight, view.innerWidth, view.innerHeight);
        const hints = browserCapabilityHints(view);
        const start = () => {
          if (disposed) return;
          void runCapabilityBenchmark(assets.bench, assets.mediaVersion, policy.deadlineMs, view.fetch.bind(view),
            () => new Worker(new URL('./adapters/media-decode.worker.ts', import.meta.url), { type: 'module' }),
            benchmarkLifetime.signal).then(mean => {
              if (!disposed) store.publishCapability(recommendCapability(edge, mean, hints, policy));
            });
        };
        view.requestAnimationFrame(() => view.requestAnimationFrame(start));
      }
    } else {
      host.dataset.activated = '';
      root.documentElement.dataset.filmActive = '';
      root.querySelectorAll<HTMLElement>('[data-film-chrome]').forEach(element => { element.hidden = false; });
      canvas = mountCanvas(host);
      startMedia();
      canvas.setPaused(!active);
      overlay = mountOverlay(host);
      render();
      schedule();
    }
  }
  return timeline;
}
