type Language = 'id' | 'en';
export type FilmCopy = Record<string, string>;

/** Loads only complete resources, and prevents older requests from committing. */
export function createLanguageSwitch(
  initialLanguage: Language,
  initialCopy: FilmCopy,
  load: (language: Language) => Promise<unknown>,
  apply: (copy: FilmCopy, language: Language) => void,
) {
  const keys = Object.keys(initialCopy).sort();
  const cache = new Map<Language, FilmCopy>([[initialLanguage, initialCopy]]);
  const pending = new Map<Language, Promise<FilmCopy | null>>();
  let generation = 0;
  const valid = (value: unknown): value is FilmCopy => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const candidate = value as Record<string, unknown>;
    const actual = Object.keys(candidate).sort();
    return actual.length === keys.length && actual.every((key, index) => key === keys[index] && typeof candidate[key] === 'string' && (candidate[key] as string).trim().length > 0);
  };
  return async (language: Language): Promise<void> => {
    const request = ++generation;
    let copy = cache.get(language);
    if (!copy) {
      let promise = pending.get(language);
      if (!promise) {
        promise = Promise.resolve().then(() => load(language)).then(value => valid(value) ? value : null).catch(() => null);
        pending.set(language, promise);
      }
      const result = await promise;
      if (pending.get(language) === promise) pending.delete(language);
      if (!result) return;
      cache.set(language, result);
      copy = result;
    }
    if (request === generation) apply(copy, language);
  };
}
