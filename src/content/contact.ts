// Data loader for the contact facts (Story 2.1): the single `contact` entry.
import { getCollection, type CollectionEntry } from 'astro:content';
import { singleContactEntry } from './integrity.ts';

/** The one `content/contact/contact.yaml` entry; fails the build for zero or several entries. */
export async function loadContactContent(): Promise<CollectionEntry<'contact'>> {
  return singleContactEntry(await getCollection('contact'));
}
