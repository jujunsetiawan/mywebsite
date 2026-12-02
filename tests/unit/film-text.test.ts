import { expect, it } from 'vitest';
import { filmTextSchema } from '../../src/content/schemas.ts';

it('requires nonblank text in both languages and a recognized cue kind', () => {
  const cue = { key: 'scene.start', beat: 'I.1', kind: 'scene', text: { id: 'Adegan: Hujan.', en: 'Scene: Rain.' } };
  expect(filmTextSchema.safeParse({ cues: [cue] }).success).toBe(true);
  expect(filmTextSchema.safeParse({ cues: [{ ...cue, text: { id: ' ', en: 'Rain.' } }] }).success).toBe(false);
  expect(filmTextSchema.safeParse({ cues: [{ ...cue, kind: 'unknown' }] }).success).toBe(false);
});
