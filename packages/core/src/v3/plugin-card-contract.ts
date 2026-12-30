import { z } from 'zod';

/**
 * What a person reads about a plugin before trusting it: clio-agent's
 * `plugins/card.py`. The server sends typed lines and no words; the app writes the
 * sentences. Only the lines the app shows so far are decoded in full. The others keep
 * their `kind`, so a new one never hides the card.
 */

/** A host the plugin's code, pages or servers reach. */
export const pluginOnlineLineSchema = z.object({
  kind: z.literal('online'),
  host: z.string().min(1),
  /** Null for the usual one. */
  port: z.number().int().nullable().default(null),
  place: z.string().default(''),
  /** The tool server that is there; empty for the plugin's own code and pages. */
  server: z.string().default(''),
});
export type PluginOnlineLine = z.infer<typeof pluginOnlineLineSchema>;

/** The lines this version decodes in full. */
const KNOWN = ['sign_in', 'online'];
const otherLineSchema = z
  .object({ kind: z.string().min(1) })
  .passthrough()
  .refine(({ kind }) => !KNOWN.includes(kind), 'a known line without what it has to say');

/** A sign-in the service adds to the plugin's requests, which its code never has. */
export const pluginSignInLineSchema = z.object({
  kind: z.literal('sign_in'),
  name: z.string().min(1),
  title: z.string().default(''),
  /** The person's saved connection; null: a secret they give this plugin. */
  connection: z.string().nullable(),
  connection_title: z.string().default(''),
  hosts: z.array(z.string().min(1)).min(1),
  /** The plugin's views read from the hosts with it too, without a tool being called. */
  views: z.boolean().default(false),
});
export type PluginSignInLine = z.infer<typeof pluginSignInLineSchema>;

export const pluginCardSchema = z.object({
  id: z.string().min(1),
  version: z.string().default(''),
  title: z.string().default(''),
  author: z.string().default(''),
  description: z.string().default(''),
  lines: z.array(z.union([pluginSignInLineSchema, pluginOnlineLineSchema, otherLineSchema])),
});
export type PluginCard = z.infer<typeof pluginCardSchema>;

/** Every host a card says the plugin reaches, each once and in the card's order. */
export function pluginCardHosts(card: PluginCard): string[] {
  const hosts = card.lines.flatMap((line) => {
    const online = pluginOnlineLineSchema.safeParse(line).data;
    if (online) return [online.port === null ? online.host : `${online.host}:${online.port}`];
    return pluginSignInLineSchema.safeParse(line).data?.hosts ?? [];
  });
  return [...new Set(hosts)];
}

/** What a sign-in of an installed plugin lacks; `ready` for nothing. */
export const pluginSignInStates = [
  'ready',
  'needs_sign_in',
  'needs_sign_in_again',
  'needs_secret',
] as const;

/** One sign-in with its state. It never carries a value. */
export const pluginSignInSchema = pluginSignInLineSchema.omit({ kind: true }).extend({
  /** Where the person gets a secret, in the author's words. */
  description: z.string().default(''),
  state: z.enum(pluginSignInStates),
});
export type PluginSignIn = z.infer<typeof pluginSignInSchema>;

/** `GET /v1/plugins/{marketplace}/{plugin}/sign-ins` and the answer to giving a secret. */
export const pluginSignInsSchema = z.object({
  marketplace: z.string().min(1),
  plugin: z.string().min(1),
  sign_ins: z.array(pluginSignInSchema),
});
export type PluginSignIns = z.infer<typeof pluginSignInsSchema>;

/** A plugin's card in its review, with what its sign-ins lack. */
export const pluginReviewCardSchema = z.object({
  marketplace: z.string().min(1),
  card: pluginCardSchema,
  sign_ins: z.array(pluginSignInSchema).default([]),
});
export type PluginReviewCard = z.infer<typeof pluginReviewCardSchema>;
