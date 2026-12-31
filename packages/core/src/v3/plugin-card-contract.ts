import { z } from 'zod';
import { viewContainmentSchema } from './plugin-view-contract.js';

/**
 * What a person reads about a plugin before trusting it: clio-agent's
 * `plugins/card.py`. The server sends typed lines and no words; the app writes the
 * sentences (`web/src/lib/plugin-card-text.ts`).
 *
 * A kind of line this version does not know becomes a line of kind `other` with its
 * name, so the card can say that something is missing. A known kind without what it has
 * to say is an error: nothing on this card may read as if it had been said.
 */

export const cardSubjects = [
  'message',
  'reply',
  'tool_call',
  'tool_result',
  'instructions',
  'tools',
  'model_request',
  'model',
  'context',
  'turn',
  'compaction',
  'subagent_task',
  'subagent_answer',
  'conversation',
  'background_task',
  'artifact',
  'file',
] as const;
export type CardSubject = (typeof cardSubjects)[number];

export const cardPowers = [
  'deny',
  'ask',
  'change',
  'answer',
  'add',
  'route',
  'again',
  'compact',
  'finish',
  'follow_up',
  'note',
  'check',
  'revise',
] as const;
export type CardPower = (typeof cardPowers)[number];

export const cardPartKinds = [
  'tool',
  'hook',
  'command',
  'skill',
  'reminder',
  'role',
  'setting',
  'sign_in',
  'subagent',
  'flow',
  'peer',
  'mcp_server',
  'tab',
  'viewer',
  'data',
  'mention',
  'kernel_binding',
] as const;
export type CardPartKind = (typeof cardPartKinds)[number];

export const cardCapabilities = [
  'session',
  'context',
  'records',
  'calls',
  'tools',
  'processes',
  'questions',
  'models',
  'artifacts',
  'tasks',
  'settings',
  'paths',
  'web',
  'file',
  /** For its pages, as those after it. */
  'live_connections',
  'microphone',
  'camera',
  'answer',
  'thinking',
  'send_messages',
] as const;
export type CardCapability = (typeof cardCapabilities)[number];

export const cardPoints = [
  'session_start',
  'session_fork',
  'session_end',
  'prompt_submit',
  'prompt_expansion',
  'turn_start',
  'before_model',
  'after_model',
  'model_failed',
  'tool_call',
  'tool_result',
  'tool_batch',
  'step_end',
  'pre_compact',
  'post_compact',
  'subagent_start',
  'subagent_stop',
  'stop',
  'answer',
  'turn_settled',
] as const;
export type CardPoint = (typeof cardPoints)[number];

/** A word of a fixed set that may have grown since: kept as sent, and named by the reader. */
const word = z.string().min(1);
const names = z.array(z.string());

/** Calls of every tool, or only of those named or matched. */
const callFilter = {
  subject: word,
  tools: names.default([]),
  /** Regular expressions over tool names. */
  tool_patterns: names.default([]),
};
/** `after`: the person sees a reply once it was changed; `live`: before that too. */
const shows = z.enum(['after', 'live']).nullable().default(null);

/** A host the plugin's code, pages or servers reach. */
export const pluginOnlineLineSchema = z.object({
  kind: z.literal('online'),
  host: z.string().min(1),
  /** Null for the usual one. */
  port: z.number().int().nullable().default(null),
  /** `internet`, `local_network` or `this_computer`. */
  place: word,
  /** The tool server that is there; empty for the plugin's own code and pages. */
  server: z.string().default(''),
});
export type PluginOnlineLine = z.infer<typeof pluginOnlineLineSchema>;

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

/** One behavior: the author's words, and every fact about it. */
export const pluginBehaviorLineSchema = z.object({
  kind: z.literal('behavior'),
  name: z.string().min(1),
  title: z.string().default(''),
  description: z.string().default(''),
  point: word,
  powers: names.default([]),
  declares_powers: z.boolean().default(true),
  tools: names.default([]),
  tool_pattern: z.string().default(''),
  purposes: names.default([]),
  shows,
  fail_closed: z.boolean().default(false),
});
export type PluginBehaviorLine = z.infer<typeof pluginBehaviorLineSchema>;

/** A view the plugin adds. */
export const pluginViewLineSchema = z.object({
  kind: z.literal('view'),
  /** `tab`, `page` or `viewer`. */
  view: word,
  name: z.string().min(1),
  title: z.string().default(''),
  /** The title in other languages, by language tag. */
  titles: z.record(z.string(), z.string()).default({}),
  files: names.default([]),
  companions: names.default([]),
});
export type PluginViewLine = z.infer<typeof pluginViewLineSchema>;

/** What a plugin adds to what `@` can name: with `files`, places inside such files. */
export const pluginNamesLineSchema = z.object({
  kind: z.literal('names'),
  name: z.string().min(1),
  title: z.string().default(''),
  /** The title in other languages, by language tag. */
  titles: z.record(z.string(), z.string()).default({}),
  files: names.default([]),
});
export type PluginNamesLine = z.infer<typeof pluginNamesLineSchema>;

const knownLineSchemas = [
  z.object({ kind: z.literal('sees'), ...callFilter }),
  z.object({ kind: z.literal('changes'), ...callFilter, power: word, shows }),
  z.object({ kind: z.literal('stops'), ...callFilter, power: z.enum(['deny', 'ask']) }),
  pluginOnlineLineSchema,
  z.object({
    kind: z.literal('runs'),
    /** A tool, or every tool of the tool server `name`. */
    part: word,
    name: z.string().min(1),
    title: z.string().default(''),
    /** The tool server a tool is of; empty for the plugin's own. */
    server: z.string().default(''),
    /** It says that it changes files, or only reads; null: neither is declared. */
    can_change: z.boolean().nullable().default(null),
  }),
  z.object({
    kind: z.literal('replaces'),
    tool: z.string().min(1),
    replaced: z.string().min(1),
  }),
  z.object({
    kind: z.literal('starts'),
    part: word,
    name: z.string().min(1),
    /** The program, then its arguments. */
    command: names,
  }),
  z.object({
    kind: z.literal('hands_work'),
    name: z.string().min(1),
    title: z.string().default(''),
    /** `acp`: a program on this computer; `a2a`: an agent at an address. */
    protocol: word,
    /** Empty for an address the person gives later. */
    address: z.string().default(''),
    host: z.string().default(''),
    command: names.default([]),
    /** The plugin's own function that starts it, in place of `command`. */
    launcher: z.string().default(''),
  }),
  z.object({
    kind: z.literal('secret'),
    name: z.string().min(1),
    part: word,
    holder: z.string().min(1),
    /** Empty for a program on this computer. */
    host: z.string().default(''),
  }),
  z.object({
    kind: z.literal('identity'),
    /** `ssh_agent` or `kerberos`: what of the person's it signs in to other machines with. */
    identity: word,
    /** The tool server that has it. */
    holder: z.string().min(1),
  }),
  z.object({
    kind: z.literal('connection'),
    name: z.string().min(1),
    connection: z.string().min(1),
  }),
  pluginSignInLineSchema,
  z.object({
    kind: z.literal('installs'),
    package: z.string().min(1),
    requirement: z.string().default(''),
  }),
  z.object({
    kind: z.literal('downloads'),
    runtime: word,
    /** Null when it is not known. */
    size_bytes: z.number().nonnegative().nullable().default(null),
  }),
  z.object({
    kind: z.literal('requires'),
    plugin: z.string().min(1),
    range: z.string().default(''),
    marketplace: z.string().default(''),
    /** A plugin of the pack, not one it needs. */
    member: z.boolean().default(false),
  }),
  z.object({ kind: z.literal('uses'), capability: word }),
  pluginBehaviorLineSchema,
  pluginViewLineSchema,
  pluginNamesLineSchema,
  z.object({
    kind: z.literal('adds'),
    part: word,
    name: z.string().min(1),
    title: z.string().default(''),
  }),
  z.object({
    kind: z.literal('own_access'),
    /** Null for the whole plugin. */
    part: z.string().nullable().default(null),
    name: z.string().default(''),
  }),
  z.object({ kind: z.literal('project') }),
] as const;

const KNOWN: readonly string[] = knownLineSchemas.map((schema) => schema.shape.kind.value);

export const pluginCardLineSchema = z.union([
  z.discriminatedUnion('kind', knownLineSchemas),
  z
    .object({ kind: z.string().min(1) })
    .refine(({ kind }) => !KNOWN.includes(kind), 'a known line without what it has to say')
    .transform(({ kind }) => ({ kind: 'other' as const, name: kind })),
]);
export type PluginCardLine = z.infer<typeof pluginCardLineSchema>;

export const pluginCardSchema = z.object({
  id: z.string().min(1),
  version: z.string().default(''),
  kind: z.string().default('plugin'),
  title: z.string().default(''),
  author: z.string().default(''),
  description: z.string().default(''),
  /** The service holds all of its code to the lines. Only then may the app say what it can *not* do. */
  confined: z.boolean(),
  lines: z.array(pluginCardLineSchema),
});
export type PluginCard = z.infer<typeof pluginCardSchema>;

/** What the card of one version shows and that of another does not. */
export const pluginCardDifferenceSchema = z.object({
  id: z.string().min(1),
  old_version: z.string().default(''),
  new_version: z.string().default(''),
  added: z.array(pluginCardLineSchema).default([]),
  removed: z.array(pluginCardLineSchema).default([]),
  changed: z
    .array(z.object({ before: pluginCardLineSchema, after: pluginCardLineSchema }))
    .default([]),
});
export type PluginCardDifference = z.infer<typeof pluginCardDifferenceSchema>;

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

/** What the person let a plugin do, apart from what its card names. */
export const pluginApprovalsSchema = z.object({
  approved_hosts: z.array(z.string()).default([]),
  /** Methods of code that otherwise only reads, each at a host: `POST api.example.org`. */
  approved_methods: z.array(z.string()).default([]),
  /** Sign-ins of the person's, each at an address: `ndp ndp.example.org`. */
  approved_sign_ins: z.array(z.string()).default([]),
  /** What its pages may use, beside what the card names: `microphone`. */
  approved_capabilities: z.array(z.string()).default([]),
});
export type PluginApprovals = z.infer<typeof pluginApprovalsSchema>;

/** A plugin's card in its review, with what its sign-ins lack. */
export const pluginReviewCardSchema = z.object({
  marketplace: z.string().min(1),
  card: pluginCardSchema,
  /** Of an update: what it changes of the version in use. Null: none is in use. */
  difference: pluginCardDifferenceSchema.nullable().default(null),
  sign_ins: z.array(pluginSignInSchema).default([]),
  ...pluginApprovalsSchema.shape,
  /** How well the asking app's engine keeps its page in; null: it has none. */
  containment: viewContainmentSchema.nullable().default(null),
});
export type PluginReviewCard = z.infer<typeof pluginReviewCardSchema>;
