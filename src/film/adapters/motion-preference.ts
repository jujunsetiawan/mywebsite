import { REDUCED_MOTION_QUERY, type MotionPreferenceSource } from '../core/capability.ts';

export function browserMotionPreference(view: Window): MotionPreferenceSource | undefined {
  let query: MediaQueryList;
  try { query = view.matchMedia(REDUCED_MOTION_QUERY); } catch { return undefined; }
  return {
    get matches() { return query.matches; },
    subscribe(listener) {
      const change = (event: MediaQueryListEvent) => listener(event.matches);
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', change);
        return () => query.removeEventListener('change', change);
      }
      query.addListener?.(change);
      return () => query.removeListener?.(change);
    },
  };
}
