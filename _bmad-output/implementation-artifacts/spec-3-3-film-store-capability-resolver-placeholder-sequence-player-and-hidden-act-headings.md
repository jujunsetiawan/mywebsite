---
title: 'Story 3.3: Film store with actions, capability-resolver stub, placeholder sequence player and hidden act headings'
type: 'feature'
created: '2026-12-01'
status: 'in-review'
baseline_commit: 'db6939cf1df061826df033983ac7ed914955e29b'
route: 'dispatch'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The native-scroll playhead resolves a placeholder frame but the film stage remains visually empty, has no central state boundary, and exposes no act heading structure for assistive technology.

**Approach:** Introduce a pure film store and capability stub, compose a no-network canvas placeholder sequence through the existing timeline and viewport seams, and render localized hidden act/Offer document structure with the contact section at the Offer beat.

**Decision:** Act heading content uses `Mulai` / `Start`, `Sendiri` / `Alone`, `Tegang` / `Tense`, `Berhasil` / `Success`, and `Akhir` / `Ending` for Acts I-V respectively.

## Boundaries & Constraints

**Always:** Keep `core/` and `systems/` pure; mutate film state only through `seek`, `setProgress`, `setAspect`, `setTier`, and `setMotion`; have the island compose store, sequence, canvas, capability and scroll boundaries. `seek` resolves a timeline beat start synchronously, labels the update `seek`, and delegates native auto-scroll to the browser adapter. The capability stub returns `cinematic`, the placeholder manifest asset tier, and `full` motion, then mirrors tier/motion to the root HTML element. Draw only locally generated placeholder imagery: each shot has deterministic solid colour and its selected frame index, with one canvas paint per animation frame at most and no frame network request. Render one hidden focusable heading per act from bilingual content and place the existing contact section under the Offer heading.

**Never:** Do not add real media, frame fetching, device or media-query detection, benchmark logic, persistence, capability overrides, reduced-motion behavior, visible act title cards, captions, or canvas text other than the placeholder frame-index pixels. Do not import Spike code or allow pages to import `core/` or `systems/`.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|---------------|---------------------------|----------------|
| STORE_SEEK | Known beat id | Snapshot has that beat's start progress and `cause: 'seek'`; adapter receives an auto-scroll request | Unknown beat leaves the snapshot unchanged and returns failure |
| CAPABILITY | Valid placeholder manifest | `cinematic`, manifest asset tier and `full` motion are returned and mirrored on `<html>` | Invalid/missing manifest does not mount a player |
| SEQUENCE | Valid timeline frame and stage geometry | One canvas paint uses the frame's deterministic shot colour and index, without network requests | Invalid canvas context or frame skips drawing without throwing |
| STRUCTURE | Localized server render | Five hidden, focusable act headings precede their act content; Offer heading contains contact section | Missing localized act data fails the build/content validation |

</frozen-after-approval>

## Code Map

- `src/film/island.ts` -- sole browser composition root; currently validates map/manifest and receives scroll playhead updates.
- `src/film/core/timeline.ts`, `src/film/core/viewport.ts` -- existing pure frame resolution and drawing transform; reuse rather than duplicate mapping math.
- `src/film/core/playhead.ts`, `src/film/adapters/scroll.ts` -- current native-scroll owner; extend through an explicit island callback, never a second scroll reader.
- `src/film/core/store.ts` -- new pure snapshot store and named action API.
- `src/film/core/capability.ts` -- new browser-free fixed capability resolver; no `navigator` or `matchMedia` access.
- `src/film/systems/sequence.ts` -- new pure timeline-frame-to-placeholder-draw description.
- `src/film/adapters/canvas.ts` -- new browser canvas lifecycle, DPR sizing and rAF-coalesced draw application.
- `src/content.config.ts`, `src/content/schemas.ts`, `content/film/acts.yaml` -- new bilingual act-heading content contract with build-time validation.
- `src/pages/[lang]/index.astro` -- server-render hidden headings, visual canvas stage and Offer/contact document ordering; retain page-to-island-only film import boundary.
- `tests/unit/store.test.ts`, `tests/unit/capability.test.ts`, `tests/unit/sequence.test.ts` -- new pure action, fallback and frame-description coverage.
- `tests/e2e/home.spec.ts`, `tests/unit/manifest-types.test.ts`, `tests/unit/layer-imports.test.ts` -- mount, scroll-driven canvas/capability attributes, server structure and layer regression coverage.

## Tasks & Acceptance

**Execution:**
- [x] `src/film/core/store.ts`, `tests/unit/store.test.ts` -- add immutable snapshots, subscriptions and the five named state actions; bind `seek` to `Timeline.startOf()` without browser APIs.
- [x] `src/film/core/capability.ts`, `tests/unit/capability.test.ts` -- return the fixed placeholder capability result, including manifest asset tier, without feature probes.
- [x] `src/film/systems/sequence.ts`, `tests/unit/sequence.test.ts` -- produce a pure deterministic colour/frame draw description from a timeline result and state.
- [x] `src/film/adapters/canvas.ts`, `tests/unit/sequence.test.ts` -- own canvas context, DPR backing dimensions, resize and rAF-coalesced local draw application; do not fetch or read pixels.
- [x] `src/film/adapters/scroll.ts`, `src/film/island.ts` -- dispatch native updates to the store, route `seek` auto-scroll through the scroll adapter, mount and synchronize the sequence/canvas, and mirror fixed capability attributes.
- [x] `src/content.config.ts`, `src/content/schemas.ts`, `content/film/acts.yaml`, `src/pages/[lang]/index.astro` -- validate bilingual names, render canvas plus hidden focusable act headings, and make Offer the contact-section heading/host.
- [x] `tests/e2e/home.spec.ts`, `tests/unit/manifest-types.test.ts`, `tests/unit/layer-imports.test.ts` -- verify local rendering, no frame fetches, root data attributes, accessible static structure and preserved layer rules.

**Acceptance Criteria:**
- Given a progress update or named store action, when film state changes, then every subscriber receives the new snapshot and no film module directly assigns state.
- Given `seek` receives a known beat, when it runs, then progress changes immediately to the beat start with `cause: 'seek'` and browser scrolling is automatic rather than eased.
- Given valid generated film inputs, when the island mounts and progress changes, then the stage canvas draws the selected placeholder frame through the shared timeline and viewport transform without a frame request.
- Given either localized home is server-rendered, when its heading structure is inspected with or without JavaScript, then all five act headings and the Offer/contact heading are available in reading order and are focusable programmatically.

## Implementation Notes

## Spec Change Log

## Review Triage Log

## Design Notes

Store state remains intentionally minimal for this story: progress/cause, aspect, tier and motion are sufficient to define the placeholder draw. The canvas adapter receives complete draw descriptions from the pure sequence system, so it can coalesce browser paint work without becoming a second resolver or source of state.

## Verification

**Commands:**
- `npm run test:unit` -- expected: store, capability, sequence and existing film boundaries pass.
- `npm run check` -- expected: Astro/content diagnostics are clean.
- `npm run typecheck` -- expected: typed store, sequence, canvas and island APIs compile.
- `npm run build` -- expected: both localized homes emit the canvas and valid hidden heading structure.
- `npm run budgets` -- expected: layer and first-load budget checks pass.
- `npm run test:e2e -- tests/e2e/home.spec.ts` -- expected: canvas, capability attributes, scroll updates and heading structure pass across configured projects.
