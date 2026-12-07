/** Ensure a resource has exactly the keys referenced by rendered film markup. */
export function assertFilmCopyParity(renderedKeys: Iterable<string>, copy: Record<string, unknown>): void {
  const expected = new Set(renderedKeys);
  const actual = new Set(Object.keys(copy));
  const missing = [...expected].filter(key => !actual.has(key)).sort();
  const extra = [...actual].filter(key => !expected.has(key)).sort();
  if (missing.length || extra.length) {
    throw new Error(`Film copy keys differ: missing [${missing.join(', ')}]; extra [${extra.join(', ')}]`);
  }
}

/** Collect the explicit bindings from Astro's rendered HTML. */
export function renderedFilmKeys(html: string): Set<string> {
  const keys = new Set<string>();
  for (const match of html.matchAll(/\sdata-i18n="([^"]+)"/g)) keys.add(match[1]!);
  for (const match of html.matchAll(/\sdata-i18n-(?:motion|sound)="([^"]+)"/g)) {
    for (const key of match[1]!.split(';')) keys.add(key);
  }
  for (const match of html.matchAll(/\sdata-i18n-attr="([^"]+)"/g)) {
    for (const binding of match[1]!.split(';')) {
      const separator = binding.indexOf(':');
      if (separator < 1 || separator === binding.length - 1) throw new Error(`Invalid film translation binding: ${binding}`);
      keys.add(binding.slice(separator + 1));
    }
  }
  return keys;
}
