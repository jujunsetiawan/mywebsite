import { expect, it } from 'vitest';
import { filmActsSchema } from '../../src/content/schemas.ts';

const acts = [
  { id: 'I', heading: { id: 'Babak I dari 5: Mulai', en: 'Act I of 5: Start' } },
  { id: 'II', heading: { id: 'Babak II dari 5: Sendiri', en: 'Act II of 5: Alone' } },
  { id: 'III', heading: { id: 'Babak III dari 5: Tegang', en: 'Act III of 5: Tense' } },
  { id: 'IV', heading: { id: 'Babak IV dari 5: Berhasil', en: 'Act IV of 5: Success' } },
  { id: 'V', heading: { id: 'Babak V dari 5: Akhir', en: 'Act V of 5: Ending' } },
];

it('requires bilingual act names in the five-act order', () => {
  expect(filmActsSchema.safeParse({ acts }).success).toBe(true);
  expect(filmActsSchema.safeParse({ acts: acts.map((act, index) => index === 2 ? { ...act, heading: { id: act.heading.id } } : act) }).success).toBe(false);
  expect(filmActsSchema.safeParse({ acts: [...acts].reverse() }).success).toBe(false);
});
