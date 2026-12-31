import { pluginSignInSchema, type PendingInteraction, type PluginSignIn } from '@clio/core/v3';
import { formatList } from '@clio/view-kit/react/locale-format';
import type { PluginName } from '@/hooks/use-plugin-keys';
import { ph, t } from '@lingui/core/macro';
import { vocab } from './brand-vocabulary';

const { agent } = vocab;

/** What a sign-in is called for a person. */
export const signInName = ({ title, name, connection, connection_title }: PluginSignIn): string =>
  connection ? connection_title || connection : title || name;

/** Where a key goes and who sees it. */
export function keyGoesTo({ hosts, servers }: PluginSignIn): string {
  if (servers.length)
    return t`It is kept in ${agent}’s vault and given to ${ph({ programs: formatList(servers, { and: true }) })}, which can read it.`;
  return t`It is kept in ${agent}’s vault and sent to ${ph({ hosts: formatList(hosts, { and: true }) })} only.`;
}

/** What a permission asks when code of a plugin needs a sign-in that is not there. */
export interface AskedKey extends PluginName {
  title: string;
  signIn: PluginSignIn;
}

/** The sign-in a permission asks for, or `undefined` for any other permission. */
export function askedKey(interaction: PendingInteraction): AskedKey | undefined {
  const call = interaction.payload?.tool_call;
  if (interaction.kind !== 'permission' || call?.tool_name !== 'plugin_sign_in') return undefined;
  const input = (call.input ?? {}) as Record<string, unknown>;
  const read = pluginSignInSchema.safeParse(input.sign_in);
  if (!read.success) return undefined;
  const plugin = String(input.plugin ?? '');
  return {
    marketplace: String(input.marketplace ?? ''),
    plugin,
    title: String(input.plugin_title ?? '') || plugin,
    signIn: read.data,
  };
}

/** The question of a missing sign-in, as its title. */
export const keyQuestionTitle = (plugin: string, signIn: PluginSignIn): string =>
  signIn.connection
    ? t`Sign in to ${ph({ connection: signInName(signIn) })} for ${ph({ plugin })}?`
    : t`Give ${ph({ plugin })} your ${ph({ key: signInName(signIn) })}?`;
