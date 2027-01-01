import { TransportError, type PendingInteraction } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { formatList, sentenceGap } from '@clio/view-kit/react/locale-format';
import { z } from 'zod';
import { vocab } from './brand-vocabulary';

/** The permission that asks before programs run where the sandbox cannot close everything. */
export const WORKSPACE_LIMITS = 'workspace_beside_sign_ins';
/** A program did not run: nobody allowed it in its workspace. */
export const NOT_ANSWERED = 'workspace_not_answered';
/** A program did not run: the service's own secrets would be open to it. */
export const SECRETS_OPEN = 'stored_secrets_unprotected';

const limitsSchema = z.object({
  open: z.array(z.object({ path: z.string(), what: z.string() })).default([]),
  tickets: z.array(z.string()).default([]),
  tickets_open: z.boolean().default(false),
  ticket_folder: z.string().default(''),
  made_later: z.boolean().default(false),
  old_kernel: z.boolean().default(false),
  stronger: z.string().default(''),
});
type Limits = z.infer<typeof limitsSchema>;

const refusalSchema = z.object({
  secrets: z.array(z.string()),
  stronger: z.string().default(''),
  encrypt: z.boolean().default(false),
});

/** One thing the sandbox cannot do there, and what to do instead. */
export interface WorkspaceLimit {
  id: 'instead' | 'open' | 'tickets' | 'later' | 'administrator';
  label: string;
  text: string;
}

/** What a place keeps, by the group the service gives it. */
function placeName(what: string): string {
  switch (what) {
    case 'ssh':
      return t`SSH keys`;
    case 'git':
      return t`Git sign-ins`;
    case 'netrc':
      return t`saved sign-ins for other hosts`;
    case 'gnupg':
      return t`GnuPG keys`;
    case 'passwords':
      return t`saved passwords`;
    case 'certificates':
      return t`certificates and their keys`;
    case 'browser':
      return t`a browser profile`;
    case 'agents':
      return t`the sign-in of a coding agent`;
    case 'github':
      return t`the GitHub sign-in`;
    case 'aws':
    case 'azure':
    case 'gcloud':
    case 'oracle':
    case 'cloud':
      return t`a cloud sign-in`;
    case 'kubernetes':
    case 'docker':
      return t`a sign-in for clusters or containers`;
    case 'globus':
    case 'storage':
    case 'databases':
      return t`a sign-in for data`;
    case 'python':
    case 'npm':
    case 'cargo':
    case 'huggingface':
    case 'kaggle':
      return t`a sign-in for packages or models`;
    case 'clio':
      return t`${ph({ agent: vocab.agent })}'s own settings and records`;
    default:
      return t`a sign-in`;
  }
}

/** The places, one name each with where they are. */
function places(open: Limits['open']): string {
  const byName = new Map<string, string[]>();
  for (const { path, what } of open) {
    const name = placeName(what);
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  return formatList(
    [...byName].map(([name, paths]) => t`${name} (${ph({ paths: formatList(paths) })})`),
  );
}

/** How this computer gets the stronger sandbox; empty where that is not known. */
function strongerSandbox(stronger: string): string {
  if (stronger === 'install')
    return t`You can also install the stronger sandbox with ${ph({ command: 'npm install -g @openai/codex' })} and restart ${ph({ agent: vocab.agent })}.`;
  if (stronger === 'user_namespaces')
    return t`An administrator of this computer can let programs make user namespaces, which the stronger sandbox needs (${ph({ command: 'sysctl kernel.unprivileged_userns_clone=1' })}, and on Ubuntu 23.10 or newer ${ph({ ubuntu: 'sysctl kernel.apparmor_restrict_unprivileged_userns=0' })}). Then restart ${ph({ agent: vocab.agent })}.`;
  return '';
}

const sentences = (...parts: string[]) => parts.filter(Boolean).join(sentenceGap());

function describe(limits: Limits): WorkspaceLimit[] {
  const found: WorkspaceLimit[] = [];
  const closable = limits.open.length > 0;
  // What the person can do alone comes first; what needs an administrator, last.
  const byAdministrator = limits.stronger === 'user_namespaces';
  if (closable || (limits.made_later && !limits.old_kernel))
    found.push({
      id: 'instead',
      label: t`What you can do`,
      text: sentences(
        t`Use a folder inside your home folder as the workspace. Your keys and sign-ins then stay closed to them.`,
        closable && !byAdministrator ? strongerSandbox(limits.stronger) : '',
      ),
    });
  if (closable)
    found.push({
      id: 'open',
      label: t`Open to them`,
      text: t`They could read and copy ${ph({ places: places(limits.open) })}, because this computer's sandbox cannot close a folder inside the workspace.`,
    });
  if (limits.tickets.length) {
    const files = formatList(limits.tickets);
    const command = `export KRB5CCNAME=DIR:${limits.ticket_folder}`;
    found.push({
      id: 'tickets',
      label: t`Kerberos ticket`,
      text: sentences(
        limits.tickets_open
          ? t`They could read and use your Kerberos ticket, a file in a folder every program may write (${files}).`
          : t`A program that runs while you renew your Kerberos ticket could read and use the new one, a file in a folder every program may write (${files}).`,
        limits.ticket_folder
          ? t`To keep it closed, run ${command} before kinit, or have your administrator set the KCM or KEYRING cache in krb5.conf.`
          : t`To keep it closed, set KRB5CCNAME to DIR: and a folder of yours outside every workspace before kinit, or have your administrator set the KCM or KEYRING cache in krb5.conf.`,
        t`Then remove the old file with kdestroy and restart ${ph({ agent: vocab.agent })} with that setting.`,
      ),
    });
  }
  if (limits.made_later)
    found.push({
      id: 'later',
      label: t`Keys you add later`,
      text: limits.old_kernel
        ? t`A key or sign-in you make or save again while a program runs can be read by that program until it ends, because this Linux kernel is older than 5.19. A newer kernel closes that.`
        : t`A key or sign-in you make or save again while a program runs can be read by that program, because this workspace holds your home folder.`,
    });
  if (closable && byAdministrator)
    found.push({
      id: 'administrator',
      label: t`Administrator`,
      text: strongerSandbox(limits.stronger),
    });
  return found;
}

/** What a question about a workspace is about; `undefined` for any other permission. */
export function workspaceLimits(
  interaction: PendingInteraction,
): { why: string; limits: WorkspaceLimit[]; declined: string } | undefined {
  const consent = interaction.payload?.consent;
  if (consent?.scope !== WORKSPACE_LIMITS) return undefined;
  const read = limitsSchema.safeParse(consent);
  return {
    why: t`In this workspace the sandbox cannot keep everything of yours closed to what ${ph({ agent: vocab.agent })} starts: commands, scripts, servers, hooks and plugins.`,
    limits: read.success ? describe(read.data) : [],
    declined: t`Without your approval, none of them runs in this workspace.`,
  };
}

/** A refusal as a call's row says it in a few words, and as a notice says it in full. */
export interface WorkspaceRefusal {
  outcome: string;
  headline: string;
  text: string;
}

/** The refusal a request was answered with; `undefined` for any other failure. */
export function refusedRequest(cause: unknown): WorkspaceRefusal | undefined {
  if (!(cause instanceof TransportError) || !cause.code) return undefined;
  const details = cause.details as { facts?: unknown } | undefined;
  return workspaceRefusal(cause.code, details?.facts);
}

/** Why a program did not run in its workspace, with what to do; `undefined` for another reason. */
export function workspaceRefusal(kind: string, facts: unknown): WorkspaceRefusal | undefined {
  if (kind === NOT_ANSWERED)
    return {
      outcome: t({ message: 'not allowed here', context: 'tool outcome' }),
      headline: t`Not run: you did not allow programs in this workspace`,
      text: t`A new conversation here asks you again. In a folder that holds no keys or sign-ins nothing is asked.`,
    };
  if (kind !== SECRETS_OPEN) return undefined;
  const read = refusalSchema.safeParse(facts);
  const { secrets, stronger, encrypt } = read.success
    ? read.data
    : { secrets: [], stronger: '', encrypt: false };
  const { agent } = vocab;
  const named = [
    ...(secrets.includes('vault') ? [t`the secrets in its vault`] : []),
    ...(secrets.includes('kept') ? [t`the sign-ins it keeps for plugins and services`] : []),
    ...(secrets.includes('access_key') ? [t`its own access key`] : []),
  ];
  return {
    outcome: t({ message: 'nothing runs here', context: 'tool outcome' }),
    headline: t`Not run: ${agent}'s own secrets would be open here`,
    text: sentences(
      named.length
        ? t`This workspace holds files in which ${agent} keeps ${ph({ secrets: formatList(named, { and: true }) })}, and this computer's sandbox cannot close a folder inside the workspace.`
        : t`This workspace holds files in which ${agent} keeps secrets, and this computer's sandbox cannot close a folder inside the workspace.`,
      t`To run programs, use a folder inside your home folder as the workspace.`,
      encrypt ? t`You can also encrypt the vault in Settings.` : '',
      strongerSandbox(stronger),
    ),
  };
}
