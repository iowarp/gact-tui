import { z } from 'zod';
import {
  pluginCardDifferenceSchema,
  pluginCardSchema,
  pluginSignInSchema,
  pluginViewLineSchema,
} from './plugin-card-contract.js';
import { viewContainmentSchema } from './plugin-view-contract.js';

/**
 * The question whether to use a plugin: clio-agent's `gact/trust_question.py`. It is the
 * `tool_call.input` of an ordinary permission request, told by its `trust_kind`, and
 * `GET /v1/plugins/questions/{id}` answers it as it is now.
 */

/** What the model says of the plugin's code. It is no answer: the person gives that. */
export const pluginQuestionReviewSchema = z.object({
  state: z.enum(['running', 'done', 'failed']),
  /** `provider/model`. */
  model: z.string().default(''),
  /** When it was asked for, as an ISO time. */
  started_at: z.string().default(''),
  /** The model's words, in Markdown, as far as they have arrived. */
  text: z.string().default(''),
  error: z.string().default(''),
});
export type PluginQuestionReview = z.infer<typeof pluginQuestionReviewSchema>;

/** One button, and the body it posts. */
export const pluginQuestionAnswerSchema = z.object({
  /** `accept`, `keep_applying` or `decline`. */
  id: z.string().min(1),
  action: z.enum(['allow', 'deny']),
  input: z.record(z.string(), z.boolean()).nullable().default(null),
});
export type PluginQuestionAnswer = z.infer<typeof pluginQuestionAnswerSchema>;

/**
 * Where a plugin file is used: in the conversations it was added to, in its project's, or in
 * all of the person's.
 */
export const pluginAppliesTo = ['here', 'workspace', 'every_conversation'] as const;
export const pluginAppliesToSchema = z.enum(pluginAppliesTo);
export type PluginAppliesTo = z.infer<typeof pluginAppliesToSchema>;

/** One type of file a new viewer is for: `opens` of the question. */
export const pluginOpensSchema = z.object({
  /** `.scan`, or the whole name of a file without an extension. */
  file_type: z.string().min(1),
  view: z.string().min(1),
  title: z.string().default(''),
  /** What opens them without it: `text` is taken over by a yes, the others are asked about. */
  now: z.enum(['text', 'clio', 'plugin']),
  /** The other plugin's viewer. */
  now_title: z.string().default(''),
});
export type PluginOpens = z.infer<typeof pluginOpensSchema>;

export const pluginTrustKinds = ['add_plugin', 'run_flow'] as const;

export const pluginQuestionSchema = z.object({
  trust_kind: z.enum(pluginTrustKinds),
  question_id: z.string().min(1),
  plugin: z.string().min(1),
  marketplace: z.string().min(1),
  /** What undo and the other routes of My plugins take. */
  ref: z.string().min(1),
  version: z.string().default(''),
  /** The exact files asked about. */
  version_id: z.string().min(1),
  /** `personal`, `project`, or null for a marketplace's. */
  place: z.string().nullable().default(null),
  path: z.string().default(''),
  workspace_id: z.string().default(''),
  /** Where a yes has it used. */
  applies_to: pluginAppliesToSchema,
  /** What the person can choose instead, `applies_to` being selected; empty: no choice. */
  applies_to_choices: z.array(pluginAppliesToSchema).default([]),
  author: z.string().default(''),
  authored_by_clio: z.boolean().default(false),
  /** Null for a plugin of another host's format, which states nothing CLIO can show. */
  card: pluginCardSchema.nullable().default(null),
  /** What it changes of the version in use; null: none is in use. */
  difference: pluginCardDifferenceSchema.nullable().default(null),
  code_changed: z.boolean().default(true),
  files: z
    .object({
      added: z.array(z.string()).default([]),
      removed: z.array(z.string()).default([]),
      changed: z.array(z.string()).default([]),
    })
    .default({}),
  /** What it installs, once that was looked up. */
  packages: z.array(z.object({ name: z.string(), version: z.string() })).default([]),
  /** What this computer downloads for them; null: not known. */
  packages_bytes: z.number().nonnegative().nullable().default(null),
  /** Hosts the person let it reach before, apart from those the card names. */
  approved_hosts: z.array(z.string()).default([]),
  /** Its sign-ins, and what each lacks now. */
  sign_in_states: z.array(pluginSignInSchema).default([]),
  /** This computer can confine its code. Else it runs with the person's own access. */
  can_confine: z.boolean(),
  has_page: z.boolean().default(false),
  /** The types of file it has a new viewer for, when the agent made it. */
  opens: z.array(pluginOpensSchema).default([]),
  /** How well the asking app's engine keeps the page in; null until the app said which it is. */
  containment: viewContainmentSchema.nullable().default(null),
  answers: z.array(pluginQuestionAnswerSchema).min(1),
  review_url: z.string().default(''),
  changes_url: z.string().default(''),
  review: pluginQuestionReviewSchema.nullable().default(null),
  /** Why the last yes could not be carried out: it is asked again with this. */
  problem: z.object({ code: z.string(), message: z.string() }).nullable().default(null),
  /** The flow that was to run, and its file, for `run_flow`. */
  flow: z.string().default(''),
  file: z.string().default(''),
  /** The card or the difference in English, for a plugin with neither to draw. */
  text: z.array(z.string()).default([]),
});
export type PluginQuestion = z.infer<typeof pluginQuestionSchema>;

/** `plugin.review.updated`: more of a review, or its end. */
export const pluginReviewUpdatedSchema = z.object({
  question_id: z.string(),
  review: pluginQuestionReviewSchema,
});

/** Whether the input of a permission request is a question about a plugin. */
export function isPluginQuestion(input: unknown): boolean {
  const kind = (input as { trust_kind?: unknown } | null | undefined)?.trust_kind;
  return (pluginTrustKinds as readonly unknown[]).includes(kind);
}

/** `GET /v1/plugins/questions/{question_id}`. */
export const openPluginQuestionSchema = z.object({
  permission_id: z.string(),
  session_id: z.string(),
  question: pluginQuestionSchema,
});
export type OpenPluginQuestion = z.infer<typeof openPluginQuestionSchema>;

/** The answer to asking for a review. */
export const pluginReviewStartedSchema = z.object({
  question_id: z.string(),
  review: pluginQuestionReviewSchema,
});

/** The text of what a waiting version changes: `GET /v1/plugins/mine/changes`. */
export const pluginFileChangesSchema = z.object({
  added: z.array(z.string()).default([]),
  removed: z.array(z.string()).default([]),
  changed: z.array(z.string()).default([]),
  /** One unified diff over them all. A first version adds every file. */
  unified: z.string().default(''),
  /** How many characters of it were left out. */
  unified_truncated: z.number().default(0),
});
export type PluginFileChanges = z.infer<typeof pluginFileChangesSchema>;

/**
 * One of the person's plugin files, or a project's: `GET /v1/plugins/mine`. What its page
 * and its card read of it.
 */
export const pluginFileSchema = z.object({
  ref: z.string().min(1),
  plugin: z.string().default(''),
  /** `personal` or `project`. */
  place: z.string().min(1),
  path: z.string().default(''),
  /** The card of the version that runs; null: none does, or it states nothing. */
  card: pluginCardSchema.nullable().default(null),
  /** The version that waits to be accepted. */
  waiting: z
    .object({
      card: pluginCardSchema.nullable().default(null),
      difference: pluginCardDifferenceSchema.nullable().default(null),
      code_changed: z.boolean().default(true),
    })
    .nullable()
    .default(null),
  approved_hosts: z.array(z.string()).default([]),
  applies_to: pluginAppliesToSchema,
  /** What it can be set to. */
  applies_to_choices: z.array(pluginAppliesToSchema).default([]),
  /** The version accepted before the one that runs can be gone back to. */
  can_undo: z.boolean().default(false),
});
export type PluginFile = z.infer<typeof pluginFileSchema>;

/** The conversations a plugin was added to: `GET /v1/plugins/mine/conversations`. */
export const pluginConversationsSchema = z.object({
  conversations: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().default(''),
      workspace_id: z.string().default(''),
      /** The agent made it there. */
      made_here: z.boolean().default(false),
    }),
  ),
});
export type PluginConversation = z.infer<typeof pluginConversationsSchema>['conversations'][number];

/** What changes of where a plugin is used; `add` and `remove` are conversations. */
export interface PluginScopeChange {
  ref: string;
  workspace_id?: string;
  applies_to?: PluginAppliesTo;
  add?: readonly string[];
  remove?: readonly string[];
}

export const pluginFilesSchema = z.object({ plugins: z.array(pluginFileSchema).default([]) });

/** `session.updated` with `reason: "plugin_updated"`: what became of the plugin files here. */
export const pluginFilesUpdatedSchema = z.object({
  reason: z.literal('plugin_updated'),
  files: z
    .array(
      z.object({
        ref: z.string().min(1),
        /** `joined`, `changed` or `left`. */
        kind: z.string().min(1),
        title: z.string().default(''),
        can_undo: z.boolean().default(false),
        /** The views it has now and had not before, as its card's lines. */
        views: z.array(pluginViewLineSchema).default([]),
        /** The types of file its viewers open by themselves here. */
        opens: z.array(z.string()).default([]),
        /** The agent wrote it in this conversation. */
        made_here: z.boolean().default(false),
      }),
    )
    .default([]),
});
export type PluginFileUpdate = z.infer<typeof pluginFilesUpdatedSchema>['files'][number];
