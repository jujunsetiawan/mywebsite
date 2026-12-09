// Site config schema (Story 1.2). Pure module: no file system, importable from
// astro.config.mjs, layouts, integrations and Vitest alike. No secrets belong
// in site config — every value here ends up in public build output or the repo.
import { z } from 'astro/zod';

export const SITE_ENVS = ['production', 'preview', 'development'] as const;
export type SiteEnv = (typeof SITE_ENVS)[number];

/** https origin only: no path, query, fragment, credentials or trailing slash. */
const origin = z
  .url({ protocol: /^https$/, error: 'must be an https URL' })
  .refine((value) => {
    try {
      return new URL(value).origin === value;
    } catch {
      return false;
    }
  }, 'must be a bare https origin without path or trailing slash (e.g. https://example.workers.dev)');

/** Public Web3Forms key (AD-25): committed, one per environment. */
const accessKey = z
  .string({ error: (issue) => (issue.input === undefined ? 'is required' : 'must be a string') })
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, {
    error: 'must be a UUID, e.g. "00000000-0000-4000-8000-000000000000"',
  });

const hcaptchaSiteKey = z
  .string({ error: (issue) => (issue.input === undefined ? 'is required' : 'must be a string') })
  .min(1);

const contact = z.strictObject({
  endpoint: z.url({ protocol: /^https$/, error: 'must be an https URL' }),
  accessKey,
  hcaptchaSiteKey,
});

export const siteConfigSchema = z.strictObject({
  env: z.enum(SITE_ENVS),
  productionOrigin: origin,
  mediaBase: z.literal('/media'),
  decodedByteCapacity: z.number().int().positive().optional(),
  assetNotReadyTimeoutMs: z.number().int().positive().optional(),
  capability: z.strictObject({
    deadlineMs: z.number().int().positive().max(2_147_483_647).optional(),
    memoryFloorGiB: z.number().positive().optional(),
    phoneShortEdgePx: z.number().int().positive().optional(),
    maxMeanMs: z.number().positive().optional(),
    /** Rolling scrub-time window whose dropped share is evaluated, in ms. */
    scrubWindowMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    /** Fraction of window intervals slower than 30 fps that triggers one step (0, 1]. */
    scrubDropShare: z.number().positive().max(1).optional(),
    /** Wall-clock wait required between adaptive steps, in ms. */
    scrubCooldownMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  }).optional(),
  analyticsToken: z.string().trim().min(1, 'must be a non-empty string or null').nullable(),
  flash: z.strictObject({
    rampMs: z.number().int().min(0).max(2_000).optional(),
    pulseMs: z.number().int().min(1).max(5_000).optional(),
    opacity: z.number().min(0).max(1).optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i, { error: 'must be a six-digit hex color' })
      .refine(value => value.toLowerCase() !== '#ffffff', 'must not be #ffffff')
      .optional(),
    alarmHz: z.number().min(0.1).max(2).optional(),
    intrusionHz: z.number().min(0.1).max(2).optional(),
  }).optional(),
  contact,
  features: z.strictObject({
    hubLinks: z.boolean(),
    contact: z.boolean(),
  }),
});

export type SiteConfig = z.infer<typeof siteConfigSchema>;

/** Only production output may be indexed by search engines. */
export function isIndexable(config: SiteConfig): boolean {
  return config.env === 'production';
}

/** Cloudflare Web Analytics token to embed, or null when no beacon may ship. */
export function beaconToken(config: SiteConfig): string | null {
  return config.env === 'production' ? config.analyticsToken : null;
}
