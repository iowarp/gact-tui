import { z } from 'zod';

/** The sign-ins of a plugin, as clio-agent's `plugins/sign_ins.py` and `card.py` say them. */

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

/** What a sign-in of an installed plugin lacks; `ready` for nothing. */
export const pluginSignInStates = [
  'ready',
  'needs_sign_in',
  'needs_sign_in_again',
  'needs_secret',
] as const;

/** One sign-in, or secret of a program the plugin brings, with its state. Never a value. */
export const pluginSignInSchema = pluginSignInLineSchema.omit({ kind: true }).extend({
  /** Where it is sent. Empty for a secret that only a program on this computer is given. */
  hosts: z.array(z.string().min(1)),
  /** The tool servers and programs of the plugin that are given its value. Empty: none is. */
  servers: z.array(z.string().min(1)).default([]),
  /** The plugin works without it. */
  optional: z.boolean().default(false),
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
