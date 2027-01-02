import { z } from 'zod';
import {
  pluginApprovalsSchema,
  pluginCardDifferenceSchema,
  pluginCardSchema,
  pluginViewLineSchema,
} from './plugin-card-contract.js';
import { pluginSignInSchema } from './plugin-sign-in-contract.js';
import { viewContainmentSchema } from './plugin-view-contract.js';

/**
 * The question whether to use a plugin: clio-agent's `gact/trust_question.py`. It is the
 * `tool_call.input` of an ordinary permission request, told by its `trust_kind`, and
 * `GET /v1/plugins/questions/{id}` answers it as it is now.
 */

/** What the model says of the plugin's code. It is no answer: the person gives that. */
export const pluginUnreadPackageSchema = z.object({
  /** `npm` or `python`. */
  kind: z.string().min(1),
  /** As the plugin states it, such as `katex@0.16.11`. */
  package: z.string().min(1),
  /** The plugin's files that import an npm package: those of its pages, and the others. */
  pages: z.array(z.string()).default([]),
  programs: z.array(z.string()).default([]),
});
export type PluginUnreadPackage = z.infer<typeof pluginUnreadPackageSchema>;

export const pluginQuestionReviewSchema = z.object({
  state: z.enum(['running', 'done', 'failed']),
  /** `provider/model`. */
  model: z.string().default(''),
  /** When it was asked for, as an ISO time. */
  started_at: z.string().default(''),
  /** The model's words, in Markdown, as far as they have arrived. */
  text: z.string().default(''),
  error: z.string().default(''),
  /** The packages the plugin installs: their code was not read. */
  unread: z.array(pluginUnreadPackageSchema).default([]),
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

/** The npm packages a version installs, those its own bring along included; null where there are
 * none, or they are not known. */
export const pluginNpmSchema = z.object({
  packages: z.array(z.object({ name: z.string(), version: z.string() })),
  /** The registries they come from. */
  hosts: z.array(z.string()).default([]),
  /** About what they take on this computer; null: not known. */
  size_bytes: z.number().nonnegative().nullable().default(null),
});
export type PluginNpm = z.infer<typeof pluginNpmSchema>;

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
  /** The choice the agent proposes, to be selected in place of `applies_to`; null: none. */
  proposed: pluginAppliesToSchema.nullable().default(null),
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
  npm: pluginNpmSchema.nullable().default(null),
  ...pluginApprovalsSchema.shape,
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
      /** Names the version, for accepting or declining it. */
      version: z.string().default(''),
      card: pluginCardSchema.nullable().default(null),
      difference: pluginCardDifferenceSchema.nullable().default(null),
      code_changed: z.boolean().default(true),
      packages: z.array(z.object({ name: z.string(), version: z.string() })).default([]),
      npm: pluginNpmSchema.nullable().default(null),
      /** "Accept future edits too" can be chosen with it. */
      can_keep_applying: z.boolean().default(false),
      /** The person said no to it, or went back from it: they are not asked again. */
      set_aside: z.boolean().default(false),
      applies_to: pluginAppliesToSchema.default('every_conversation'),
      /** Where it can be used instead, as it is accepted. */
      applies_to_choices: z.array(pluginAppliesToSchema).default([]),
    })
    .nullable()
    .default(null),
  ...pluginApprovalsSchema.shape,
  applies_to: pluginAppliesToSchema,
  /** What it can be set to. */
  applies_to_choices: z.array(pluginAppliesToSchema).default([]),
  /** The version accepted before the one that runs can be gone back to. */
  can_undo: z.boolean().default(false),
  /** The version that runs; null: none does. */
  running: z
    .object({ version: z.string().default(''), description: z.string().default('') })
    .nullable()
    .default(null),
  /** What is wrong with the file, with its line. */
  diagnostics: z
    .array(
      z.object({
        severity: z.string().default('error'),
        code: z.string().default(''),
        message: z.string().default(''),
        file: z.string().default(''),
        line: z.number().int().nonnegative().default(0),
        /** What to do about it. */
        fix: z.string().default(''),
      }),
    )
    .default([]),
  /** Later edits to its code apply without a question. */
  keep_applying: z.boolean().default(false),
  can_keep_applying: z.boolean().default(false),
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

/** `GET /v1/plugins/mine` whole: the files, and the folder of each place they can be in. */
export const myPluginsSchema = pluginFilesSchema.extend({
  /** By place, `personal` and `project`; a place that is not allowed is not among them. */
  folders: z.record(z.string(), z.string()).default({}),
});
export type MyPlugins = z.infer<typeof myPluginsSchema>;

/** `GET /v1/plugins/examples`: what a new plugin file can start as. */
export const pluginExamplesSchema = z.object({
  examples: z
    .array(
      z.object({
        /** `tab`, `viewer`, `tool` or `behavior`. */
        id: z.string().min(1),
        /** Its author's words. */
        description: z.string().default(''),
        files: z.array(z.string()).default([]),
        /** It opens files of a type the person can name. */
        file_type: z.boolean().default(false),
      }),
    )
    .default([]),
});
export type PluginExample = z.infer<typeof pluginExamplesSchema>['examples'][number];

const settingValueSchema = z.union([z.boolean(), z.number(), z.string()]);
export type PluginSettingValue = z.infer<typeof settingValueSchema>;

const roleModelSchema = z.object({ provider_id: z.string().min(1), model_id: z.string().min(1) });
export type PluginRoleModel = z.infer<typeof roleModelSchema>;

/**
 * `GET /v1/plugins/{marketplace}/{plugin}/settings`: what the person can set for a plugin, and
 * the models they can choose for its roles.
 */
export const pluginSettingsSchema = z.object({
  settings: z
    .array(
      z.object({
        name: z.string().min(1),
        title: z.string().default(''),
        description: z.string().default(''),
        /** Its kind is the setting's kind: text, a number, or true and false. */
        default: settingValueSchema,
        value: settingValueSchema,
        /** The person set it; else the value is the default. */
        set: z.boolean().default(false),
      }),
    )
    .default([]),
  roles: z
    .array(
      z.object({
        name: z.string().min(1),
        title: z.string().default(''),
        description: z.string().default(''),
        /** What the plugin suggests: a model of an account, or the helper model of a `role`. */
        prefers: z
          .object({
            model: z.string().default(''),
            provider: z.string().default(''),
            role: z.string().default(''),
          })
          .default({}),
        /** The person's choice; null: the suggestion, else the conversation's model. */
        model: roleModelSchema.nullable().default(null),
      }),
    )
    .default([]),
});
export type PluginSettings = z.infer<typeof pluginSettingsSchema>;
export type PluginSetting = PluginSettings['settings'][number];
export type PluginRole = PluginSettings['roles'][number];

/** A plugin file that cannot be used as it is now: the first mistake in it, and where. */
const pluginFileMistakeSchema = z.object({
  ref: z.string().min(1),
  title: z.string().default(''),
  file: z.string().default(''),
  line: z.number().default(0),
  code: z.string().default(''),
  message: z.string().default(''),
  fix: z.string().default(''),
  /** How many mistakes it has beside this one. */
  more: z.number().default(0),
  /** The version accepted last goes on meanwhile; else nothing of it is used. */
  runs: z.boolean().default(false),
});
export type PluginFileMistake = z.infer<typeof pluginFileMistakeSchema>;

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
  /** Every plugin file with a mistake that would be used here; absent when it says nothing. */
  mistakes: z.array(pluginFileMistakeSchema).optional(),
});
export type PluginFileUpdate = z.infer<typeof pluginFilesUpdatedSchema>['files'][number];
