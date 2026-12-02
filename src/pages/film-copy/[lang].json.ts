import type { GetStaticPaths } from 'astro';
import { LOCALES, type Locale } from '../../content/schemas.ts';
import { filmResources } from '../../i18n/film-resources.ts';

export const getStaticPaths = (() => LOCALES.map(lang => ({ params: { lang } }))) satisfies GetStaticPaths;
export async function GET({ params }: { params: { lang?: string } }) {
  return Response.json(await filmResources(params.lang as Locale));
}
