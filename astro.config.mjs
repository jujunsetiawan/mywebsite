// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { loadSiteConfig } from './config/load.ts';
import ogImages from './src/integrations/og-images.ts';
import siteEnv from './src/integrations/site-env.ts';
import filmCopyParity from './src/integrations/film-copy-parity.ts';
import { SITEMAP_I18N, sitemapFilter } from './src/seo/sitemap.ts';

const siteConfig = loadSiteConfig();

export default defineConfig({
  site: siteConfig.productionOrigin,
  output: 'static',
  srcDir: './src',
  publicDir: './public',
  outDir: './dist',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    inlineStylesheets: 'never',
  },
  integrations: [siteEnv(siteConfig), sitemap({ i18n: SITEMAP_I18N, filter: sitemapFilter }), ogImages(), filmCopyParity()],
  vite: {
    build: {
      assetsInlineLimit: 0,
    },
    server: {
      watch: {
        ignored: ['**/spike/**', '**/pipeline/**'],
      },
    },
  },
});
