import { ph, t } from '@lingui/core/macro';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { vocab } from '@/lib/brand-vocabulary';
import { ExternalAgentRequestError, type ExternalAgentEntry } from '@/lib/external-agents';

/**
 * Peers: agents outside the service's own loop, as `/v1/external-agents` lists and
 * changes them. A person adds their own, and sets the address and token of one a
 * plugin declares.
 */

const { agent } = vocab;

export type PeerField =
  | 'id'
  | 'title'
  | 'description'
  | 'card'
  | 'token'
  | 'required_skills'
  | 'command'
  | 'args'
  | 'workspace_mode';

const PEER_FIELDS: readonly PeerField[] = [
  'id',
  'title',
  'description',
  'card',
  'token',
  'required_skills',
  'command',
  'args',
  'workspace_mode',
];

const isPeerField = (value: unknown): value is PeerField =>
  PEER_FIELDS.includes(value as PeerField);

export type PeerProtocol = 'a2a' | 'acp';
export type PeerWorkspaceMode = 'cwd' | 'worktree';

export interface Peer {
  /** Unique in the list; two scripts may define a peer of the same id. */
  key: string;
  id: string;
  source: 'plugin' | 'person' | 'script';
  protocol: string;
  title: string;
  description: string;
  pluginId: string;
  marketplace: string;
  /** For a script's peer: the agent whose script defines it. */
  agent: string;
  card: string;
  tokenSet: boolean;
  requiredSkills: string[];
  command: string;
  args: string[];
  workspaceMode: PeerWorkspaceMode;
  editable: ReadonlySet<PeerField>;
  removable: boolean;
  availability: ExternalAgentEntry['availability'];
}

/** A listed row as the app uses it. A service that can't change peers lists them read-only. */
export function decodePeer(row: ExternalAgentEntry): Peer {
  const source = row.source === 'person' || row.source === 'script' ? row.source : 'plugin';
  const owner = row.agent ?? '';
  return {
    key: `${source}:${source === 'script' ? owner : ''}:${row.id}`,
    id: row.id,
    source,
    protocol: row.protocol,
    title: row.title || row.id,
    // A person's peer without a description lists its title there; what they wrote is
    // what other agents are told.
    description: (source === 'person' ? row.subagent?.description : undefined) ?? row.description,
    pluginId: row.plugin_id,
    marketplace: row.marketplace ?? '',
    agent: owner,
    card: row.card ?? '',
    tokenSet: row.token_set === true,
    requiredSkills: row.required_skills ?? [],
    command: row.command ?? '',
    args: row.args ?? [],
    workspaceMode: row.workspace_mode === 'worktree' ? 'worktree' : 'cwd',
    editable: new Set((row.editable ?? []).filter(isPeerField)),
    removable: row.removable === true,
    availability: row.availability,
  };
}

const SOURCE_ORDER = { person: 0, plugin: 1, script: 2 } as const;

/** The person's own peers first, then the plugins', then the scripts', each by name. */
export function listedPeers(rows: readonly ExternalAgentEntry[] | undefined): Peer[] {
  return (rows ?? [])
    .map(decodePeer)
    .sort(
      (a, b) =>
        SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
        a.title.localeCompare(b.title) ||
        a.key.localeCompare(b.key),
    );
}

/** What is to happen to a peer's saved token, which is never shown. */
export type TokenDraft = { mode: 'keep' } | { mode: 'remove' } | { mode: 'set'; value: string };

export interface PeerDraft {
  id: string;
  title: string;
  description: string;
  card: string;
  token: TokenDraft;
  /** One skill id on each line. */
  skills: string;
  command: string;
  /** One argument on each line, each passed as it is written. */
  args: string;
  workspaceMode: PeerWorkspaceMode;
}

export function peerDraft(peer?: Peer): PeerDraft {
  return {
    id: peer?.id ?? '',
    title: peer?.title ?? '',
    description: peer?.description ?? '',
    card: peer?.card ?? '',
    token: peer?.tokenSet ? { mode: 'keep' } : { mode: 'set', value: '' },
    skills: (peer?.requiredSkills ?? []).join('\n'),
    command: peer?.command ?? '',
    args: (peer?.args ?? []).join('\n'),
    workspaceMode: peer?.workspaceMode ?? 'cwd',
  };
}

/** Lines that say something. An argument keeps its own spaces. */
const argumentLines = (text: string) => text.split(/\r?\n/u).filter((line) => line.trim());
const skillLines = (text: string) => argumentLines(text).map((line) => line.trim());

/** The body of `POST /v1/external-agents`. */
export function newPeerBody(protocol: PeerProtocol, draft: PeerDraft): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: draft.id.trim(),
    protocol,
    title: draft.title.trim(),
    description: draft.description.trim(),
  };
  if (protocol === 'a2a') {
    body.card = draft.card.trim();
    if (draft.token.mode === 'set' && draft.token.value.trim())
      body.token = draft.token.value.trim();
    body.required_skills = skillLines(draft.skills);
  } else {
    body.command = draft.command.trim();
    body.args = argumentLines(draft.args);
    body.workspace_mode = draft.workspaceMode;
  }
  return body;
}

/** The body of `PATCH`: only what was changed, and only what this peer takes. */
export function peerChanges(peer: Peer, draft: PeerDraft): Record<string, unknown> {
  const before = peerDraft(peer);
  const all: Partial<Record<PeerField, unknown>> = {};
  if (draft.title.trim() !== before.title) all.title = draft.title.trim();
  if (draft.description.trim() !== before.description.trim())
    all.description = draft.description.trim();
  if (draft.card.trim() !== before.card) all.card = draft.card.trim();
  if (draft.token.mode === 'remove') all.token = null;
  else if (draft.token.mode === 'set' && draft.token.value.trim())
    all.token = draft.token.value.trim();
  if (draft.skills !== before.skills) all.required_skills = skillLines(draft.skills);
  if (draft.command.trim() !== before.command) all.command = draft.command.trim();
  if (draft.args !== before.args) all.args = argumentLines(draft.args);
  if (draft.workspaceMode !== before.workspaceMode) all.workspace_mode = draft.workspaceMode;
  return Object.fromEntries(
    Object.entries(all).filter(([field]) => peer.editable.has(field as PeerField)),
  );
}

/** An id made from a name: lowercase letters and digits joined by single hyphens. */
export function proposedPeerId(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .slice(0, 64)
    .replace(/^-+|-+$/gu, '');
}

export function peerKindLabel(protocol: string): string {
  if (protocol === 'a2a') return t`An agent at an address`;
  if (protocol === 'acp') return t`A program on ${agent}’s computer`;
  return protocol;
}

/** Where a peer comes from, in words. */
export function peerSourceLabel(peer: Peer, pluginName: (id: string) => string): string {
  if (peer.source === 'person') return t`Added by you`;
  if (peer.source === 'script')
    return t`From the script of agent ${ph({ agentId: peer.agent.replace(/^script\//u, '') })}`;
  return t`From the plugin ${ph({ plugin: pluginName(peer.pluginId) })}`;
}

/** Whether a peer can be used now, as one status word or two. */
export function peerStatus(peer: Peer): { tone: StatusTone; label: string } {
  const { available, reason, details } = peer.availability;
  if (!available)
    return reason === 'a2a_url_missing'
      ? { tone: 'warning', label: t`Needs an address` }
      : { tone: 'warning', label: t`Can’t be used` };
  if (details?.checked === false) return { tone: 'idle', label: t`Not checked` };
  return { tone: 'success', label: t`Ready` };
}

/** Why a peer can't be used now, and the field that puts it right, if one does. */
export interface PeerProblem {
  text: string;
  /** The service's own words, when they say more. */
  detail?: string;
  fix?: string;
  remedy?: { field: PeerField; label: string };
}

export function peerProblem(peer: Peer): PeerProblem | undefined {
  const { available, reason, message, fix } = peer.availability;
  if (available) return undefined;
  const more = { detail: message || undefined, fix: fix || undefined };
  switch (reason) {
    case 'a2a_url_missing':
      return {
        text: t`It has no address yet.`,
        remedy: { field: 'card', label: t`Set the address` },
      };
    case 'a2a_card_unavailable':
      return {
        ...more,
        text: t`No agent answered at its address. Check the address, and that the agent is running.`,
        remedy: { field: 'card', label: t`Change the address` },
      };
    case 'a2a_invalid_endpoint':
      return {
        ...more,
        text: t`The agent at this address sends work to another server, so it isn’t used.`,
        remedy: { field: 'card', label: t`Change the address` },
      };
    case 'a2a_auth_unavailable':
      return {
        ...more,
        text: t`Its token can’t be used. Save the token again, or check that the address starts with https://.`,
        remedy: { field: 'token', label: t`Change the token` },
      };
    case 'a2a_skills_missing':
      return {
        ...more,
        text: t`The agent doesn’t offer every skill this peer must have.`,
        remedy: { field: 'required_skills', label: t`Change the skills` },
      };
    case 'command_missing':
      return {
        text: t`It names no program.`,
        remedy: { field: 'command', label: t`Set the program` },
      };
    case 'command_not_found':
      return {
        text: peer.command
          ? t`The program “${ph({ command: peer.command })}” isn’t installed on ${agent}’s computer. Install it, or give its full path.`
          : t`Its program isn’t installed on ${agent}’s computer.`,
        detail: peer.command ? undefined : message || undefined,
        remedy: { field: 'command', label: t`Change the program` },
      };
    default:
      return { text: message || t`It can’t be used now.`, fix: fix || undefined };
  }
}

/** Why a change was refused, in the form's words, at the field it is about. */
export interface PeerFailure {
  text: string;
  field?: PeerField;
  /** The whole page can't be changed; `text` says who set it. */
  locked?: boolean;
  /** The list is out of date. */
  gone?: boolean;
}

/** Why the list of peers can't be changed here, by who fixed it. */
export function lockedSentence(source: unknown): string {
  switch (source) {
    case 'managed':
    case 'managed_default':
      return t`Your organization sets the peers for this service, so they can’t be changed here.`;
    case 'environment':
      return t`The peers are set in the environment ${agent} runs in, so they can’t be changed here.`;
    case 'launch':
      return t`The peers were set when ${agent} was started, so they can’t be changed here.`;
    default:
      return t`The peers are set outside this app, so they can’t be changed here.`;
  }
}

function invalidValue(field: PeerField | undefined): string {
  switch (field) {
    case 'id':
      return t`Use up to 64 lowercase letters and digits, joined by single hyphens. “self” is reserved.`;
    case 'command':
      return t`Enter the program to start.`;
    default:
      return field
        ? t`The service didn’t accept this value.`
        : t`The service didn’t accept these details.`;
  }
}

export function peerFailure(error: unknown): PeerFailure {
  if (!(error instanceof ExternalAgentRequestError))
    return { text: t`The change wasn’t saved. Check the connection and try again.` };
  const field = isPeerField(error.details?.field) ? error.details.field : undefined;
  switch (error.code) {
    case 'invalid_request':
      return { field, text: invalidValue(field) };
    case 'peer_card_invalid':
      return {
        field: field ?? 'card',
        text: t`Enter an address that starts with https:// or http://, without a user name, “?” or “#”.`,
      };
    case 'peer_auth_requires_https':
      return {
        field: field ?? 'card',
        text: t`With a token, the address must start with https://, unless the agent is on ${agent}’s own computer.`,
      };
    case 'peer_token_invalid':
      return {
        field: field ?? 'token',
        text: t`The token has characters that can’t be sent. Copy it again, without line breaks.`,
      };
    case 'peer_token_needed':
      return {
        field: field ?? 'token',
        text: t`The new address is on another server, and the saved token isn’t sent there. Replace the token or remove it.`,
      };
    case 'peer_token_unsaved':
      return {
        field: field ?? 'token',
        text: t`The token couldn’t be stored securely, so nothing was saved. Check Security in Settings, then try again.`,
      };
    case 'peer_field_not_editable':
      return { field, text: t`This can’t be changed for this peer.` };
    case 'peer_id_taken':
      return {
        field: 'id',
        text: t`Another peer or an installed plugin has this id. Choose another.`,
      };
    case 'external_agent_not_found':
      return { gone: true, text: t`This peer no longer exists.` };
    case 'peer_not_removable':
      return { text: t`A plugin provides this peer. Uninstall the plugin to remove it.` };
    case 'peers_locked':
      return { locked: true, text: lockedSentence(error.details?.source) };
    case 'peers_unwritable':
      return {
        text: t`The settings file on ${agent}’s computer couldn’t be read or changed. Check the file and its permissions, then try again.`,
      };
    default:
      return [404, 405, 501].includes(error.status)
        ? { text: t`This service can’t change peers. Update it, then try again.` }
        : { text: t`The change wasn’t saved. Try again.` };
  }
}
