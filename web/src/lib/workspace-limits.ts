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
/** The same, asked while the program waits: its yes tries the call again. */
export const SECRETS_QUESTION = 'stored_secrets_open';

/** What would give that computer the stronger sandbox: which remedy, and the command for it. */
const strongerShape = {
  stronger: z.string().default(''),
  stronger_command: z.string().default(''),
};

const limitsSchema = z.object({
  open: z.array(z.object({ path: z.string(), what: z.string() })).default([]),
  tickets: z.array(z.string()).default([]),
  tickets_open: z.boolean().default(false),
  ticket_folder: z.string().default(''),
  made_later: z.boolean().default(false),
  old_kernel: z.boolean().default(false),
  ...strongerShape,
});
type Limits = z.infer<typeof limitsSchema>;

const refusalSchema = z.object({
  secrets: z.array(z.string()),
  /** A workspace in another folder helps: it is this one that holds the secrets. */
  elsewhere: z.boolean().default(true),
  encrypt: z.boolean().default(false),
  /** It was tried again, and nothing had changed. */
  again: z.boolean().default(false),
  ...strongerShape,
});
type Stronger = Pick<Limits, 'stronger' | 'stronger_command'>;

/** One thing the sandbox cannot do there, and what to do instead. */
export interface WorkspaceLimit {
  id: 'instead' | 'open' | 'tickets' | 'later' | 'administrator';
  label: string;
  text: string;
  /** What the person runs for it. */
  command?: string;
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

/** How this computer gets the stronger sandbox; `undefined` where that is not known. */
function strongerSandbox(
  { stronger, stronger_command: command }: Stronger,
  tries: boolean,
): { text: string; command?: string } | undefined {
  // A call that waits looks at the sandbox anew; anything else has it from a start.
  const then = tries ? '' : t`Then restart ${ph({ agent: vocab.agent })}.`;
  if (stronger === 'install')
    return {
      text: sentences(
        t`Install the stronger sandbox, which can close a folder inside a workspace.`,
        then,
      ),
      command,
    };
  if (stronger === 'user_namespaces' && command)
    return {
      text: sentences(
        t`Let programs make user namespaces, which the stronger sandbox needs. This takes an administrator of this computer.`,
        then,
      ),
      command,
    };
  if (stronger === 'user_namespaces')
    return {
      text: sentences(
        t`The stronger sandbox needs user namespaces, and programs here may not make them. In a container, whoever runs it has to allow them.`,
        then,
      ),
    };
  return undefined;
}

const sentences = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(sentenceGap());

function describe(limits: Limits): WorkspaceLimit[] {
  const found: WorkspaceLimit[] = [];
  const closable = limits.open.length > 0;
  // What the person can do alone comes first; what needs an administrator, last.
  const byAdministrator = limits.stronger === 'user_namespaces';
  const stronger = strongerSandbox(limits, false);
  if (closable || (limits.made_later && !limits.old_kernel))
    found.push({
      id: 'instead',
      label: t`What you can do`,
      text: sentences(
        t`Use a folder inside your home folder as the workspace. Your keys and sign-ins then stay closed to them.`,
        closable && !byAdministrator ? stronger?.text : '',
      ),
      command: closable && !byAdministrator ? stronger?.command : undefined,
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
  if (closable && byAdministrator && stronger)
    found.push({ id: 'administrator', label: t`Administrator`, ...stronger });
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

/** One thing the person can do so that programs run there. */
export interface WorkspaceRemedy {
  id: 'elsewhere' | 'encrypt' | 'stronger';
  text: string;
  /** What the person runs for it, in a terminal. */
  command?: string;
}

/** A refusal as a call's row says it in a few words, and as a notice says it in full. */
export interface WorkspaceRefusal {
  outcome: string;
  headline: string;
  text: string;
  remedies: WorkspaceRemedy[];
}

/** What a program that waits is told about; `undefined` for any other permission. */
export function secretsQuestion(
  interaction: PendingInteraction,
): (WorkspaceRefusal & { command: string; again: boolean }) | undefined {
  const consent = interaction.payload?.consent;
  if (consent?.scope !== SECRETS_QUESTION) return undefined;
  const command = personCommand(interaction.payload?.tool_call?.input);
  const { agent } = vocab;
  return {
    ...secretsRefusal(consent, true),
    headline: command
      ? t`${agent}'s own secrets would be open to this command`
      : t`${agent}'s own secrets would be open to this program`,
    command,
    again: consent.again === true,
  };
}

/** A call's command as a person runs it from the workspace's folder; empty without one. */
export function personCommand(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const { command, cwd } = input as Record<string, unknown>;
  if (typeof command !== 'string' || !command.trim()) return '';
  if (typeof cwd !== 'string' || !cwd) return command;
  return `cd '${cwd.replaceAll("'", "'\\''")}' && ${command}`;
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
      remedies: [],
    };
  return kind === SECRETS_OPEN ? secretsRefusal(facts, false) : undefined;
}

/** Why CLIO's own secrets keep every program from starting; `tries`: the call still waits. */
function secretsRefusal(facts: unknown, tries: boolean): WorkspaceRefusal {
  const read = refusalSchema.safeParse(facts);
  const { secrets, elsewhere, encrypt, ...sandbox } = read.success
    ? read.data
    : refusalSchema.parse({ secrets: [] });
  const { agent } = vocab;
  const named = [
    ...(secrets.includes('vault') ? [t`the secrets in its vault`] : []),
    ...(secrets.includes('kept') ? [t`the sign-ins it keeps for plugins and services`] : []),
    ...(secrets.includes('access_key') ? [t`its own access key`] : []),
  ];
  const kept = named.length ? formatList(named, { and: true }) : t`secrets`;
  const stronger = strongerSandbox(sandbox, tries);
  return {
    outcome: t({ message: 'nothing runs here', context: 'tool outcome' }),
    headline: t`Not run: ${agent}'s own secrets would be open here`,
    text: elsewhere
      ? t`This workspace holds files in which ${agent} keeps ${kept}, and this computer's sandbox cannot close a folder inside the workspace.`
      : t`${agent} keeps ${kept} inside the temporary folder, which every program may write, and this computer's sandbox cannot close a folder there.`,
    remedies: [
      ...(elsewhere
        ? [
            {
              id: 'elsewhere' as const,
              text: t`Use a folder inside your home folder as the workspace.`,
            },
          ]
        : []),
      ...(encrypt
        ? [
            {
              id: 'encrypt' as const,
              text: t`Encrypt the vault. ${agent} then needs its passphrase after each start.`,
            },
          ]
        : []),
      ...(stronger ? [{ id: 'stronger' as const, ...stronger }] : []),
    ],
  };
}
