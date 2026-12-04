import { isMotion, type Motion } from '../core/store.ts';

interface Fields {
  visitorName: string;
  completion: boolean;
  lastAct: 'I' | 'II' | 'III' | 'IV' | 'V';
  motion: Motion;
}

export const FILM_STORAGE_KEYS = {
  visitorName: 'film.visitor-name.v1',
  completion: 'film.completion.v1',
  lastAct: 'film.last-act.v1',
  motion: 'film.motion.v1',
} as const satisfies Record<keyof Fields, string>;

const decoders: { [K in keyof Fields]: (raw: string) => Fields[K] | undefined } = {
  visitorName: raw => raw.trim() ? raw : undefined,
  completion: raw => raw === 'true' ? true : raw === 'false' ? false : undefined,
  lastAct: raw => raw === 'I' || raw === 'II' || raw === 'III' || raw === 'IV' || raw === 'V' ? raw : undefined,
  motion: raw => isMotion(raw) ? raw : undefined,
};

const hasOwn = (object: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(object, key);

export function createFilmStorage(open: () => Pick<Storage, 'getItem' | 'setItem'>, development: boolean) {
  const fallback: Partial<Fields> = {};
  return {
    read<K extends keyof Fields>(key: K): Fields[K] | undefined {
      if (!hasOwn(FILM_STORAGE_KEYS, key)) return undefined;
      if (hasOwn(fallback, key)) return fallback[key];
      try {
        const raw = open().getItem(FILM_STORAGE_KEYS[key]);
        return raw === null ? undefined : decoders[key](raw);
      } catch { return undefined; }
    },
    write<K extends keyof Fields>(key: K, value: Fields[K]): void {
      if (!hasOwn(FILM_STORAGE_KEYS, key)) {
        if (development) throw new Error(`Unknown film storage key: ${String(key)}`);
        return;
      }
      const raw = typeof value === 'string' || typeof value === 'boolean' ? String(value) : undefined;
      if (raw === undefined || decoders[key](raw) !== value) return;
      try {
        open().setItem(FILM_STORAGE_KEYS[key], raw);
        delete fallback[key];
      } catch { fallback[key] = value; }
    },
  };
}

export function browserFilmStorage(view: Window) {
  return createFilmStorage(() => view.localStorage, import.meta.env.DEV);
}
