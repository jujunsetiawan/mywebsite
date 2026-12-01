import { getCollection } from 'astro:content';

export async function loadFilmActs() {
  const entries = await getCollection('film-acts');
  if (entries.length !== 1) throw new Error('Expected exactly one film act document');
  return entries[0]!.data.acts;
}
