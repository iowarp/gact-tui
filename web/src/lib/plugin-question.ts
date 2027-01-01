import {
  isPluginQuestion,
  pluginQuestionSchema,
  type PendingInteraction,
  type PluginAppliesTo,
  type PluginOpens,
  type PluginQuestion,
} from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { vocab } from './brand-vocabulary';
import { formatList } from '@clio/view-kit/react/locale-format';

/** The question about a plugin a permission carries: what it asks, or that it cannot be read. */
export type AskedPlugin =
  | { question: PluginQuestion }
  /** The service's own English lines, as the only thing left to judge by. */
  | { question?: undefined; plugin: string; text: string[]; error: Error };

/** The question about a plugin, or `undefined` for any other permission. */
export function askedPlugin(interaction: PendingInteraction): AskedPlugin | undefined {
  const input = interaction.payload?.tool_call?.input;
  if (interaction.kind !== 'permission' || !isPluginQuestion(input)) return undefined;
  const read = pluginQuestionSchema.safeParse(input);
  if (read.success) return { question: read.data };
  const { plugin, text } = input as { plugin?: unknown; text?: unknown };
  return {
    plugin: typeof plugin === 'string' ? plugin : '',
    text: Array.isArray(text)
      ? text.filter((line): line is string => typeof line === 'string')
      : [],
    error: read.error,
  };
}

/** The plugin's name for a person. */
export const pluginTitle = ({ card, plugin }: PluginQuestion): string => card?.title || plugin;

/** What the question asks, as its title. */
export function pluginQuestionTitle(question: PluginQuestion): string {
  const plugin = pluginTitle(question);
  if (question.trust_kind === 'run_flow') {
    const flow = question.flow || plugin;
    return t`Run the flow ${flow} of the plugin ${plugin}?`;
  }
  return question.difference ? t`Use the new version of ${plugin}?` : t`Use the plugin ${plugin}?`;
}

/** Who wrote a plugin, and its version when known, as one sentence. */
export function pluginOrigin({
  author,
  authored_by_clio: own,
  version,
}: Pick<PluginQuestion, 'author' | 'authored_by_clio' | 'version'>): string {
  const { agent } = vocab;
  const known = version && version !== '0.0.0' ? version : '';
  if (own) return known ? t`Written by ${agent}, version ${known}` : t`Written by ${agent}`;
  if (author) return known ? t`From ${author}, version ${known}` : t`From ${author}`;
  return known
    ? t`It does not say who wrote it, version ${known}`
    : t`It does not say who wrote it`;
}

/** Where a plugin can be used, as the answers to "Use it in". */
export const APPLIES_TO: Record<PluginAppliesTo, string> = {
  here: t`This conversation`,
  workspace: t`This workspace`,
  every_conversation: t`All my conversations`,
};

/** Every place a plugin can be used, in the order the choice lists them. */
export const APPLIES_TO_ORDER: readonly PluginAppliesTo[] = [
  'here',
  'workspace',
  'every_conversation',
];

/** What a choice of where it is used means, from the moment it is accepted. */
export function chosenSentence(appliesTo: PluginAppliesTo): string {
  switch (appliesTo) {
    case 'here':
      return t`It is used in this conversation only, from the next message. You can change that later on its page.`;
    case 'workspace':
      return t`It is used in this workspace’s conversations, from the next message. Its file moves into the workspace’s folder, for everyone who shares it.`;
    case 'every_conversation':
      return t`It is used in all your conversations, from the next message.`;
  }
}

/** Who selected the place shown, when it was the agent. */
export function proposedSentence(appliesTo: PluginAppliesTo): string {
  const { agent } = vocab;
  const place = APPLIES_TO[appliesTo];
  return t`${agent} proposes “${place}”; you choose.`;
}

/** The files a yes has its viewer open, in the place of plain text; `undefined`: none. */
export function opensSentence({ opens }: PluginQuestion): string | undefined {
  const types = opens.filter(({ now }) => now === 'text').map(({ file_type: type }) => type);
  const files = formatList(types, { and: true });
  return types.length ? t`Opens your ${files} files, in place of plain text.` : undefined;
}

/** What opens a type of file now, said beside the choice of having the new viewer do it. */
export function opensNowSentence({ now, now_title: title }: PluginOpens): string {
  return now === 'plugin'
    ? t`They open in ${title} now.`
    : t`They open in the app’s own viewer now.`;
}

/** Where a yes has it used, when there is nothing to choose. */
export function appliesToSentence(question: PluginQuestion): string {
  if (question.applies_to === 'every_conversation') {
    return t`A yes has it used in all your conversations, from the next message.`;
  }
  if (question.applies_to === 'workspace') {
    return t`A yes has it used in this workspace’s conversations, from the next message.`;
  }
  if (question.place && question.difference) {
    return t`A yes has it used in the conversations it was added to, this one included.`;
  }
  if (question.place) return t`A yes has it used in this conversation, from the next message.`;
  return question.trust_kind === 'run_flow'
    ? t`A yes trusts it, and runs the flow here.`
    : t`A yes trusts it, and has it used only where it is added.`;
}

/** Why the last yes could not be carried out, and what to do about it. */
export function problemSentences({ code }: { code: string }): { said: string; todo: string } {
  switch (code) {
    case 'requirements_failed':
      return {
        said: t`Its Python packages could not be found, so nothing was accepted.`,
        todo: t`Check your connection and accept again. If it happens again, the plugin’s list of packages has to change.`,
      };
    case 'package_lock_outdated':
      return {
        said: t`Its Python packages were chosen for another version of Python.`,
        todo: t`Update its packages, and accept what they become.`,
      };
    case 'trust_content_changed':
      return {
        said: t`Its files changed while you were deciding, so nothing was accepted.`,
        todo: t`Read what it does now, and decide again.`,
      };
    case 'plugin_id_taken':
      return {
        said: t`Another plugin you have goes by the same name.`,
        todo: t`Rename this one, or remove the other.`,
      };
    default:
      return {
        said: t`It could not be accepted.`,
        todo: t`Read the reason below, then accept again or decline.`,
      };
  }
}

/**
 * Why a permission is asked because nothing on this computer can hold a plugin to its card:
 * to let the plugin run at all, or to use one of its tools.
 */
export function unconfinedReason(interaction: PendingInteraction): string | undefined {
  const { consent, reason } = interaction.payload ?? {};
  if (consent?.scope === 'plugin_own_access') {
    const plugin = String(consent.plugin ?? '');
    if (consent.lacks === 'network')
      return t`The sandbox on this computer keeps ${plugin} from your keys and ${ph({ agent: vocab.agent })}’s records, but not off the network: its code can go online anywhere, past ${ph({ agent: vocab.agent })}. With a yes it may also run where there is no sandbox, and can then read, change and send anything you can.`;
    return t`Nothing on this computer can hold ${plugin} to what its card says now. With a yes its code can read, change and send anything you can, your keys and ${ph({ agent: vocab.agent })}’s own files included.`;
  }
  if (consent?.scope === 'plugin_shared_sign_in') {
    const part = String(consent.part ?? '');
    return t`${part} does not run in a sandbox of its own on this computer. What it signs in with can be read by the agent’s commands, and by other plugins’ programs that run there, while it runs. You accepted this plugin before its card said so. With a no, ${part} does not start.`;
  }
  return reason === 'plugin_unconfined'
    ? t`Nothing on this computer can hold this plugin’s code to what its card says, so each use of its tools asks you.`
    : undefined;
}

/** Why a viewer asks for a file outside the workspace, above its view and on the permission. */
export function linkedFileReason(plugin: string): string {
  return t`The open file names it, and ${plugin} needs it to show you what is there. Your answer holds for this file while ${ph({ agent: vocab.agent })} runs.`;
}

/** What a plugin's code does by itself, read from it. */
export function pluginReachLabel(reach: string): string {
  switch (reach) {
    case 'files':
      return t`Reads or writes files directly`;
    case 'network':
      return t`Uses the network directly`;
    case 'commands':
      return t`Runs commands`;
    case 'dynamic code':
      return t`Builds and runs code at run time, so its behaviour can't be read from the code alone`;
    default:
      return t`Reaches something this version cannot name (${reach})`;
  }
}
