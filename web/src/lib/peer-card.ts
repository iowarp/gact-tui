import { t } from '@lingui/core/macro';
import { ExternalAgentRequestError } from '@/lib/external-agents';
import { formatList } from '@clio/view-kit/react/locale-format';
import type { PeerFailure } from '@/lib/peers';

/**
 * An agent's own card: what `POST /v1/external-agents/card` reads from it, and the copy
 * a peer keeps of it. The text on it is the other party's: it is shown as plain text.
 */

export interface PeerCardSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  examples: string[];
}

/** What a peer keeps of its card, and what every read of a card has. */
export interface PeerCard {
  name: string;
  description: string;
  version: string;
  provider: { organization: string; url: string };
  skills: PeerCardSkill[];
  /** When a kept copy was read; absent on a card read just now. */
  fetchedAt?: string;
  /** Only on a card read just now. */
  live?: LivePeerCard;
}

export interface PeerCardProblem {
  code: string;
  message: string;
}

/** What the service adds when it reads a card: how the agent is called, and whether it can be. */
export interface LivePeerCard {
  documentationUrl: string;
  /** The interface the service would use; absent when it can use none. */
  protocol?: { version: string; binding: string; url: string };
  /** The bindings the card offers. */
  offered: string[];
  streaming: boolean;
  inputModes: string[];
  outputModes: string[];
  auth: { required: boolean; schemes: string[]; supported: boolean; tokenGiven: boolean };
  usable: boolean;
  problems: PeerCardProblem[];
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const texts = (value: unknown): string[] => list(value).map(text).filter(Boolean);
/** A link from the card, only when it is one a browser opens as a page. */
const webLink = (value: unknown): string => (/^https?:\/\//iu.test(text(value)) ? text(value) : '');

/** The card fields a kept copy and a fresh read share; `undefined` when there is no card. */
export function decodePeerCard(value: unknown): PeerCard | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const card = value as Json;
  const provider = record(card.provider);
  return {
    name: text(card.name),
    description: text(card.description),
    version: text(card.version),
    provider: { organization: text(provider.organization), url: webLink(provider.url) },
    skills: list(card.skills)
      .map(record)
      .map((skill) => ({
        id: text(skill.id),
        name: text(skill.name) || text(skill.id),
        description: text(skill.description),
        tags: texts(skill.tags),
        examples: texts(skill.examples),
      })),
    fetchedAt: text(card.fetched_at) || undefined,
  };
}

/** The answer of `POST /v1/external-agents/card`. */
export function decodeLivePeerCard(value: unknown): PeerCard {
  const answer = record(value);
  const protocol = record(answer.protocol);
  const auth = record(answer.auth);
  const card = decodePeerCard(answer);
  if (!card) throw new Error('The service answered without a card');
  return {
    ...card,
    live: {
      documentationUrl: webLink(answer.documentation_url),
      protocol: answer.protocol
        ? {
            version: text(protocol.version),
            binding: text(protocol.binding),
            url: text(protocol.url),
          }
        : undefined,
      offered: texts(list(answer.interfaces).map((row) => record(row).binding)),
      streaming: record(answer.capabilities).streaming === true,
      inputModes: texts(answer.input_modes),
      outputModes: texts(answer.output_modes),
      auth: {
        required: auth.required === true,
        schemes: texts(auth.schemes),
        supported: auth.supported !== false,
        tokenGiven: auth.token_given === true,
      },
      usable: answer.usable === true,
      problems: list(answer.problems)
        .map(record)
        .map((problem) => ({ code: text(problem.code), message: text(problem.message) })),
    },
  };
}

/** What differs between the card a peer keeps and the one its agent shows now. */
export interface PeerCardChanges {
  name?: { was: string; now: string };
  version?: { was: string; now: string };
  description?: { was: string; now: string };
  added: PeerCardSkill[];
  changed: { was: PeerCardSkill; now: PeerCardSkill }[];
  removed: PeerCardSkill[];
}

/** `undefined` when nothing a peer keeps has changed. */
export function peerCardChanges(kept: PeerCard, now: PeerCard): PeerCardChanges | undefined {
  const differs = (field: 'name' | 'version' | 'description') =>
    kept[field] === now[field] ? undefined : { was: kept[field], now: now[field] };
  const before = new Map(kept.skills.map((skill) => [skill.id || skill.name, skill]));
  const after = new Set(now.skills.map((skill) => skill.id || skill.name));
  const added = now.skills.filter((skill) => !before.has(skill.id || skill.name));
  const changed = now.skills.flatMap((skill) => {
    const old = before.get(skill.id || skill.name);
    return old !== undefined && JSON.stringify(old) !== JSON.stringify(skill)
      ? [{ was: old, now: skill }]
      : [];
  });
  const removed = kept.skills.filter((skill) => !after.has(skill.id || skill.name));
  const changes: PeerCardChanges = {
    name: differs('name'),
    version: differs('version'),
    description: differs('description'),
    added,
    changed,
    removed,
  };
  return changes.name ||
    changes.version ||
    changes.description ||
    added.length ||
    changed.length ||
    removed.length
    ? changes
    : undefined;
}

function schemeLabel(scheme: string): string {
  switch (scheme) {
    case 'bearer':
      return t`a token`;
    case 'basic':
      return t`a user name and password`;
    case 'api_key':
      return t`an API key`;
    case 'oauth2':
      // i18n-ignore: a protocol's name, identical in every language
      return 'OAuth 2.0';
    case 'openid':
      // i18n-ignore: a protocol's name, identical in every language
      return 'OpenID Connect';
    case 'mtls':
      return t`a client certificate`;
    default:
      return scheme;
  }
}

/** Whether an agent can be used, as its card shows it. */
export interface PeerCardStanding {
  kind: 'ready' | 'token' | 'blocked' | 'unchecked';
  title: string;
  /** A few quiet words beside the title. */
  note?: string;
  /** Why it can't be used. */
  reasons: string[];
  /** What to do about it. */
  remedy?: string;
}

/** The code of a problem that a token puts right. */
export const PEER_TOKEN_REQUIRED = 'a2a_token_required';

/** What only the agent's own operator can put right. */
const OPERATOR_PROBLEMS = new Set([
  'a2a_auth_unsupported',
  'a2a_binding_unsupported',
  'a2a_version_unsupported',
  'a2a_extension_required',
  'a2a_invalid_endpoint',
]);

export const peerNeedsToken = (): PeerCardStanding => ({
  kind: 'token',
  title: t`Needs a token`,
  note: t`It can’t be used without one.`,
  reasons: [],
});

/** Whether the service can use the agent of a card read just now, and what to do if not. */
export function peerCardStanding({ auth, usable, problems }: LivePeerCard): PeerCardStanding {
  if (usable)
    return {
      kind: 'ready',
      title: t({ message: 'Ready to use', context: 'an agent that can be used' }),
      note: !auth.required
        ? t`It needs no token.`
        : auth.tokenGiven
          ? t`It needs a token, and has one.`
          : undefined,
      reasons: [],
    };
  // A missing token is worth saying only when giving one would be enough.
  const blocking = problems.filter(({ code }) => code !== PEER_TOKEN_REQUIRED);
  if (problems.length && !blocking.length) return peerNeedsToken();
  const schemes = formatList(auth.schemes.map(schemeLabel));
  return {
    kind: 'blocked',
    title: t`This agent can’t be used`,
    reasons: blocking.map((problem) =>
      problem.code === 'a2a_auth_unsupported' && schemes
        ? t`It asks for this kind of sign-in: ${schemes}. Only a token can be sent.`
        : peerCardProblemText(problem),
    ),
    remedy: blocking.some(({ code }) => OPERATOR_PROBLEMS.has(code))
      ? t`Only whoever runs the agent can change this. Check again when they have.`
      : undefined,
  };
}

/** Why the service can't use the agent, in the app's words where it knows the reason. */
export function peerCardProblemText({ code, message }: PeerCardProblem): string {
  switch (code) {
    case PEER_TOKEN_REQUIRED:
      return t`It needs a token.`;
    case 'a2a_auth_unsupported':
      return t`It asks for a kind of sign-in that isn’t supported here. Only a token can be sent.`;
    case 'a2a_binding_unsupported':
      return t`It offers no kind of connection that is supported here.`;
    case 'a2a_version_unsupported':
      return t`It speaks a version of A2A that isn’t supported here.`;
    case 'a2a_extension_required':
      return t`It asks for an addition to A2A that isn’t supported here.`;
    case 'a2a_invalid_endpoint':
      return t`Its card sends work to another server, so it isn’t used.`;
    default:
      return message || t`It can’t be used now.`;
  }
}

/** Why a card couldn't be read, at the field that is about it; `undefined` for another error. */
export function peerCardRefusal(error: unknown): PeerFailure | undefined {
  if (!(error instanceof ExternalAgentRequestError)) return undefined;
  switch (error.code) {
    case 'a2a_card_unavailable':
      return {
        field: 'card',
        text: t`No agent card was found at this address. Check the address, and that the agent is running.`,
      };
    case 'a2a_card_invalid':
      return {
        field: 'card',
        text: t`What answers at this address isn’t an agent card. Check the address.`,
      };
    case 'a2a_token_refused':
      return {
        field: 'token',
        text: t`The agent didn’t show its card: it needs a token, or it refused this one.`,
      };
    default:
      return undefined;
  }
}
