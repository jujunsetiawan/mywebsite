import { expect, it, vi } from 'vitest';
import manifest from '../../content/asset-manifest.json';
import { isManifest } from '../../src/film/core/manifest-types.ts';
import { mountIsland } from '../../src/film/island.ts';
import { wireForm } from '../../src/film/adapters/form.ts';

vi.mock('../../src/film/adapters/form.ts', () => ({ wireForm: vi.fn() }));

it('accepts the placeholder contract but rejects malformed shots and unknown versions', () => {
  expect(isManifest(manifest)).toBe(true);
  for (const value of [null, { ...manifest, schemaVersion: 2 }, { ...manifest, shots: [{}] }]) {
    expect(isManifest(value)).toBe(false);
  }
});

function root(form: object | null, assets: unknown = manifest, shotIds = ['act-one']) {
  const host = { dataset: { manifest: JSON.stringify(assets), beatMap: JSON.stringify({ beats: [{ id: 'I.1', shotIds, start: 0, end: 1, scrollWeight: 1 }] }) } };
  const spacer = { style: {} };
  return { defaultView: null, querySelector: (selector: string) => selector === '#contact-form' ? form : selector === '[data-film-spacer]' ? spacer : selector === '[data-film-stage]' ? host : null } as unknown as Document;
}

it('loads film without a form', () => {
  expect(mountIsland(root(null))?.beats[0]?.shots).toEqual([manifest.shots[0]]);
});

it('refuses unsupported film while still wiring the form', () => {
  const form = {};
  expect(mountIsland(root(form, { ...manifest, schemaVersion: 2 }))).toBeNull();
  expect(wireForm).toHaveBeenCalledWith(form, expect.any(Function));
});

it('refuses a mixed known and unknown shot list', () => {
  expect(mountIsland(root(null, manifest, ['act-one', 'missing']))).toBeNull();
});

it.each([{ frameCount: 0 }, { frameCount: 1.5 }, { authoringFps: -1 }, { authoringFps: Infinity }, { id: 'Bad ID' }])(
  'rejects bad shot metadata %j', edit => {
    expect(isManifest({ ...manifest, shots: [{ ...manifest.shots[0], ...edit }] })).toBe(false);
  });

it('ships a valid declared non-flashing ambient loop', () => {
  const loops = manifest.shots.flatMap(shot => 'ambient' in shot ? [shot.ambient] : []);
  expect(loops.length).toBeGreaterThan(0);
  expect(loops.every(loop => loop && (!('flashCapable' in loop) || !loop.flashCapable))).toBe(true);
  const ambient = { id: 'grain', frameCount: 4, fps: 8, breathAmplitude: 0.01, breathFrequency: 0.2 };
  expect(isManifest({ ...manifest, shots: [{ ...manifest.shots[0], ambient }] })).toBe(true);
  for (const edit of [{ fps: 0 }, { frameCount: 0 }, { breathAmplitude: Infinity }, { breathFrequency: -1 }, { flashCapable: 'yes' }]) {
    expect(isManifest({ ...manifest, shots: [{ ...manifest.shots[0], ambient: { ...ambient, ...edit } }] })).toBe(false);
  }
});
