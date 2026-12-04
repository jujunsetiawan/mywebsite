import { expect, it } from 'vitest';
import { createFilmStorage } from '../../src/film/adapters/storage.ts';

it('round-trips only the four versioned fields', () => {
  const values = new Map<string, string>();
  const open = () => ({ getItem: (key: string) => values.get(key) ?? null, setItem: values.set.bind(values) });
  const storage = createFilmStorage(open, true);
  storage.write('visitorName', 'Alya');
  storage.write('completion', false);
  storage.write('lastAct', 'III');
  storage.write('motion', 'reduced');
  expect([...values.keys()].sort()).toEqual(['film.completion.v1', 'film.last-act.v1', 'film.motion.v1', 'film.visitor-name.v1']);
  const reloaded = createFilmStorage(open, true);
  expect([reloaded.read('visitorName'), reloaded.read('completion'), reloaded.read('lastAct'), reloaded.read('motion')])
    .toEqual(['Alya', false, 'III', 'reduced']);
});

it('ignores an unsupported version and invalid persisted values', () => {
  const values = new Map([['film.motion.v2', 'reduced'], ['film.completion.v1', 'maybe'], ['film.last-act.v1', 'VI']]);
  const storage = createFilmStorage(() => ({ getItem: key => values.get(key) ?? null, setItem: values.set.bind(values) }), true);
  expect(storage.read('motion')).toBeUndefined();
  expect(storage.read('completion')).toBeUndefined();
  expect(storage.read('lastAct')).toBeUndefined();
  values.set('film.motion.v1', 'auto');
  expect(storage.read('motion')).toBeUndefined();
});

it('keeps a failed write in page memory, even if an older value can still be read', () => {
  const open = () => ({ getItem: () => 'full', setItem: () => { throw new Error('denied'); } });
  const storage = createFilmStorage(open, true);
  storage.write('motion', 'reduced');
  expect(storage.read('motion')).toBe('reduced');
  expect(createFilmStorage(open, true).read('motion')).toBe('full');
});

it.each([true, false])('ignores malformed writes before accessing storage (available=%s)', available => {
  let opens = 0;
  const values = new Map<string, string>();
  const open = () => {
    opens++;
    if (!available) throw new Error('denied');
    return { getItem: (key: string) => values.get(key) ?? null, setItem: values.set.bind(values) };
  };
  const storage = createFilmStorage(open, false);
  storage.write('motion', 'reduced');
  opens = 0;
  storage.write('motion', 'auto' as 'full');
  storage.write('completion', 'false' as unknown as boolean);
  storage.write('lastAct', 'VI' as 'V');
  storage.write('visitorName', null as unknown as string);
  expect(opens).toBe(0);
  expect(storage.read('motion')).toBe('reduced');
  expect(storage.read('completion')).toBeUndefined();
  expect(storage.read('lastAct')).toBeUndefined();
  expect(storage.read('visitorName')).toBeUndefined();
  if (!available) expect(createFilmStorage(open, false).read('motion')).toBeUndefined();
});

it.each([true, false])('rejects unknown keys without opening storage (development=%s)', development => {
  let opens = 0;
  const storage = createFilmStorage(() => { opens++; throw new Error('denied'); }, development);
  const unknown = 'constructor' as 'motion';
  if (development) expect(() => storage.write(unknown, 'reduced')).toThrow(/unknown.*key/i);
  else expect(() => storage.write(unknown, 'reduced')).not.toThrow();
  expect(storage.read(unknown)).toBeUndefined();
  expect(opens).toBe(0);
  expect(storage.read('motion')).toBeUndefined();
  storage.write('motion', 'full');
  expect(storage.read('motion')).toBe('full');
});
