import { workspaceName } from '@/lib/workspace-labels';
import type { PermissionPolicy, Workspace } from '@clio/core/v3';
import type { StatusTone } from '@clio/view-kit/react/status-indicator';
import { vocab } from '@/lib/brand-vocabulary';
import { plural, t, ph } from '@lingui/core/macro';

export type PolicyKind = NonNullable<PermissionPolicy['kind']>;

export interface PolicyDraft {
  kind: PolicyKind;
  scope: 'session' | 'workspace';
  scopeId: string;
  action: string;
  subject: string;
  pathPattern: string;
  priority: string;
  modes: string;
  events: string;
}

export const emptyDraft: PolicyDraft = {
  kind: 'tool',
  scope: 'workspace',
  scopeId: '',
  action: 'ask',
  subject: '',
  pathPattern: '',
  priority: '',
  modes: '',
  events: '',
};

const isDefaultWorkspaceNoun = () => vocab.workspace.trim().toLowerCase() === 'workspace';

/** Decisions as offered in the dialog (evaluated in the active locale). */
export function getActionLabels(): Record<string, string> {
  return {
    ask: t`Ask every time`,
    allow: t`Allow`,
    allow_session: t`Allow for conversation`,
    allow_workspace: isDefaultWorkspaceNoun()
      ? t`Allow for workspace`
      : t`Allow for ${ph({ workspace: vocab.workspace })}`,
    deny: t`Block`,
  };
}

/** Decisions as a rule's status word (evaluated in the active locale). */
export function ruleStatus(action: string): { label: string; tone: StatusTone } {
  switch (action) {
    case 'ask':
      return { label: t`Ask every time`, tone: 'warning' };
    case 'allow':
      return { label: t`Allowed`, tone: 'success' };
    case 'allow_session':
      return { label: t`Allowed for conversation`, tone: 'success' };
    case 'allow_workspace':
      return {
        label: isDefaultWorkspaceNoun()
          ? t`Allowed for workspace`
          : t`Allowed for ${ph({ workspace: vocab.workspace })}`,
        tone: 'success',
      };
    case 'deny':
      return { label: t`Blocked`, tone: 'error' };
    default:
      return { label: action, tone: 'info' };
  }
}

const ALL_POLICY_KINDS: readonly PolicyKind[] = [
  'tool',
  'domain',
  'fs_root',
  'fs_read',
  'plan_acl',
  'hook',
  'browser_host',
  'browser_certificate',
];

/** Whether the service's word for what a rule is about is one this app knows. */
export const isPolicyKind = (kind: string | undefined): kind is PolicyKind =>
  (ALL_POLICY_KINDS as readonly (string | undefined)[]).includes(kind);

export function kindLabel(kind: PolicyKind): string {
  switch (kind) {
    case 'tool':
      return t`Tool action`;
    case 'domain':
      return t`Internet domain`;
    case 'fs_root':
      return t`File location`;
    case 'fs_read':
      return t({ message: 'File read', context: 'access rule kind' });
    case 'plan_acl':
      return t`Planning mode action`;
    case 'hook':
      return t`Tool lifecycle event`;
    case 'browser_host':
      return t`Website in the shared browser`;
    case 'browser_certificate':
      return t`Trusted certificate`;
  }
}

/** Rules the person makes from the shared browser itself: they can be removed, not edited. */
export const BROWSER_KINDS: ReadonlySet<PolicyKind> = new Set([
  'browser_host',
  'browser_certificate',
]);

export const editableKinds = ALL_POLICY_KINDS.filter((kind) => !BROWSER_KINDS.has(kind));

/** Shared by every rule row so status words and actions line up. */
export const RULE_COLUMNS = { statusWidth: 158, actionsWidth: 96 } as const;

export function inferredKind(policy: PermissionPolicy): PolicyKind {
  if (policy.kind) return policy.kind;
  if (policy.host_pattern) return 'domain';
  return 'tool';
}

/** Kinds whose subject is `path_pattern`. */
export const isPathKind = (kind: PolicyKind) => kind === 'fs_root' || kind === 'fs_read';

/** The read-rule subject the service expands to every stored secret. */
export const STORED_SECRETS = ':stored_secrets';

/** The read-rule subject the service expands to CLIO's own folders. */
export const CLIO_FOLDERS = ':clio_folders';

/** The read-rule subject the service expands to the person's own keys and sign-ins. */
export const SIGN_INS = ':sign_ins';

/** The subject of the person's yes to programs that run where the sandbox cannot close these. */
export const BESIDE_SIGN_INS = ':beside_sign_ins';

/** Read-rule subjects the service names rather than matches as a path, in words. */
export function getNamedReadSubjects(): Readonly<Record<string, string>> {
  return {
    [STORED_SECRETS]: t`Stored sign-in tokens and API keys`,
    [CLIO_FOLDERS]: t`${ph({ product: vocab.product })}'s own settings, conversations and logs`,
    [SIGN_INS]: t`Your own keys and sign-ins`,
  };
}

/** Whether a rule is the person's yes to programs in one workspace: removed, never edited. */
export function isBesideSignIns(policy: PermissionPolicy): boolean {
  return inferredKind(policy) === 'fs_read' && policy.path_pattern === BESIDE_SIGN_INS;
}

/** The network-rule subject the service expands to the hosts of the person's relay sites. */
export const RELAY_SITES = ':relay_sites';

/** Network-rule subjects the service names rather than matches as a host, in words. */
function getNamedHostSubjects(): Readonly<Record<string, string>> {
  return {
    [RELAY_SITES]: t`Compute sites you added`,
  };
}

/** A named subject's words (`kind` and `subject` of a rule or draft); `undefined` otherwise. */
export function namedSubjectFor(kind: PolicyKind, subject: string): string | undefined {
  if (kind === 'fs_read')
    return subject === BESIDE_SIGN_INS
      ? t`Programs beside your keys and sign-ins`
      : getNamedReadSubjects()[subject];
  if (kind === 'domain') return getNamedHostSubjects()[subject.trim().toLowerCase()];
  return undefined;
}

/** A named rule subject's words; `undefined` for a path, host or pattern. */
export function namedSubject(policy: PermissionPolicy): string | undefined {
  const kind = inferredKind(policy);
  return namedSubjectFor(
    kind,
    (kind === 'domain' ? policy.host_pattern : policy.path_pattern) ?? '',
  );
}

/** What the rule matches, as the row's mono title (words for a named subject). */
export function ruleTarget(policy: PermissionPolicy): string {
  const kind = inferredKind(policy);
  if (kind === 'domain') return namedSubject(policy) ?? (policy.host_pattern || '*');
  if (kind === 'browser_host' || kind === 'browser_certificate') {
    return policy.host_pattern || '*';
  }
  if (isPathKind(kind)) return namedSubject(policy) ?? (policy.path_pattern || '*');
  return policy.tool_name_pattern || '*';
}

/** Read rules ignore scope and priority: one set for every workspace, and Block wins. */
export const READ_ACTIONS = ['allow', 'ask', 'deny'] as const;

/** A workspace rule's `scope_id` for every workspace. A domain rule needs it or one workspace. */
export const EVERY_WORKSPACE = '*';

export interface RuleScope {
  label: string;
  /** The identifier of a workspace this connection no longer knows. */
  missingId?: string;
}

export function ruleScope(policy: PermissionPolicy, workspaces?: readonly Workspace[]): RuleScope {
  if (policy.scope === 'session') {
    return { label: policy.scope_id ? t`One conversation` : t`Any conversation` };
  }
  if (policy.scope_id === EVERY_WORKSPACE) {
    return {
      label: isDefaultWorkspaceNoun()
        ? t`Every workspace`
        : t`Every ${ph({ workspace: vocab.workspace })}`,
    };
  }
  // The service never applies a domain rule without a workspace.
  if (!policy.scope_id && inferredKind(policy) === 'domain') {
    return {
      label: isDefaultWorkspaceNoun()
        ? t`No workspace chosen`
        : t`No ${ph({ workspace: vocab.workspace })} chosen`,
    };
  }
  if (!policy.scope_id) {
    if (!policy.scope || policy.scope === 'workspace') {
      return {
        label: isDefaultWorkspaceNoun()
          ? t`Any workspace`
          : t`Any ${ph({ scope: vocab.workspace })}`,
      };
    }
    return { label: t`Any ${ph({ scope: policy.scope })}` };
  }
  const workspace = workspaces?.find((entry) => entry.id === policy.scope_id);
  return workspace
    ? { label: workspaceName(workspace) }
    : {
        label: isDefaultWorkspaceNoun()
          ? t`Unregistered workspace`
          : t`Unregistered ${ph({ workspace: vocab.workspace })}`,
        missingId: policy.scope_id,
      };
}

function isWildcard(value?: string): boolean {
  return !value || value === '*' || value === '**';
}

/** One fact on a rule's meta line; a `long` one (a path or key) goes last. */
export interface RuleDetail {
  text: string;
  long: boolean;
}

/** Facts after the kind on the meta line: modes, events, path limit, certificate key. */
export function ruleDetails(policy: PermissionPolicy): RuleDetail[] {
  const kind = inferredKind(policy);
  const details: RuleDetail[] = [];
  if (policy.modes?.length) details.push({ text: policy.modes.join(', '), long: false });
  if (policy.on?.length) details.push({ text: policy.on.join(', '), long: false });
  if (
    (kind === 'tool' || kind === 'plan_acl' || kind === 'hook') &&
    !isWildcard(policy.path_pattern)
  ) {
    details.push({ text: t`in ${ph({ path: policy.path_pattern ?? '' })}`, long: true });
  }
  const root = isBesideSignIns(policy) ? text(policy.metadata?.workspace_root) : undefined;
  if (root) details.push({ text: t`in ${ph({ path: root })}`, long: true });
  if (kind === 'browser_certificate' && policy.fingerprint) {
    details.push({
      text: t`key sha256/${ph({ fingerprint: policy.fingerprint })}`,
      long: true,
    });
  }
  return details;
}

/** What the service says about a rule it ships: the traffic and why. */
export interface ShippedRule {
  protocol?: string;
  reason?: string;
}

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** Localized descriptions for every built-in rule seeded by clio-agent (`metadata.default_id`). */
function shippedRuleReason(
  defaultId: string | undefined,
  fallback: string | undefined,
): string | undefined {
  switch (defaultId) {
    case 'github-ssh':
      return t`git and gh over SSH to GitHub repositories`;
    case 'github-ssh-443':
      return t`git over SSH to GitHub through port 443, where port 22 is blocked`;
    case 'github-https':
      return t`git and gh over HTTPS to GitHub repositories`;
    case 'github-api':
      return t`the GitHub API used by gh and ${ph({ agent: vocab.agent })} storage`;
    case 'github-codeload':
      return t`GitHub archive downloads used to install plugins and skills`;
    case 'github-objects':
      return t`GitHub release assets and git LFS objects`;
    case 'pypi':
      return t`the Python package index used by uv and pip`;
    case 'pypi-files':
      return t`Python package downloads from PyPI`;
    case 'npm-registry':
      return t`npm package installs for skills and tools`;
    case 'relay-sites':
      return t`Connections to the Compute sites you added, often on a private network`;
    case 'read-anywhere':
      return t`tools read anywhere on this computer`;
    case 'read-stored-secrets':
      return t`sign-in tokens and API keys`;
    case 'read-clio-folders':
      return t`${ph({ product: vocab.product })}'s own settings, conversations and logs`;
    case 'read-sign-ins':
      return t`SSH keys, and what Git, cloud and package tools, password stores and browsers sign in with`;
    default:
      return fallback;
  }
}

/** A rule CLIO seeded (`metadata.source` `clio_default`), which the person may edit or remove. */
export function shippedRule(policy: PermissionPolicy): ShippedRule | undefined {
  const metadata = policy.metadata ?? {};
  if (metadata.source !== 'clio_default') return undefined;
  // A read rule's "file read" protocol repeats its kind.
  const protocol = inferredKind(policy) === 'fs_read' ? undefined : text(metadata.protocol);
  return {
    protocol: protocol?.toUpperCase(),
    reason: shippedRuleReason(text(metadata.default_id), text(metadata.reason)),
  };
}

/** The shipped-rule facts on the meta line: the source, the traffic, then the reason (long). */
export function shippedDetails(policy: PermissionPolicy): RuleDetail[] {
  const shipped = shippedRule(policy);
  if (!shipped) return [];
  return [
    { text: t`Shipped with ${ph({ agent: vocab.agent })}`, long: false },
    ...(shipped.protocol ? [{ text: shipped.protocol, long: false }] : []),
    ...(shipped.reason ? [{ text: shipped.reason, long: true }] : []),
  ];
}

export function draftForPolicy(policy: PermissionPolicy): PolicyDraft {
  const kind = inferredKind(policy);
  return {
    kind,
    scope: policy.scope === 'session' ? 'session' : 'workspace',
    scopeId: policy.scope_id ?? '',
    action: policy.action,
    subject:
      kind === 'domain'
        ? (policy.host_pattern ?? '')
        : isPathKind(kind)
          ? (policy.path_pattern ?? '')
          : (policy.tool_name_pattern ?? '*'),
    pathPattern:
      kind === 'tool' || kind === 'plan_acl' || kind === 'hook' ? (policy.path_pattern ?? '') : '',
    priority: policy.priority === undefined ? '' : String(policy.priority),
    modes: (policy.modes ?? []).join(', '),
    events: (policy.on ?? []).join(', '),
  };
}

function splitList(value: string): string[] | undefined {
  const values = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return values.length ? values : undefined;
}

/** `base` is the rule being edited: its metadata (a shipped rule's source and reason) stays. */
export function policyFromDraft(draft: PolicyDraft, base?: PermissionPolicy): PermissionPolicy {
  const read = draft.kind === 'fs_read';
  const policy: PermissionPolicy = {
    kind: draft.kind,
    scope: draft.kind === 'domain' || read ? 'workspace' : draft.scope,
    scope_id: read ? EVERY_WORKSPACE : draft.scopeId || undefined,
    action: draft.action,
    priority: draft.priority ? Number.parseInt(draft.priority, 10) : undefined,
    modes: splitList(draft.modes),
    on: splitList(draft.events),
    metadata: { ...base?.metadata },
  };
  if (draft.kind === 'domain') policy.host_pattern = draft.subject.trim();
  else if (isPathKind(draft.kind)) policy.path_pattern = draft.subject.trim();
  else {
    policy.tool_name_pattern = draft.subject.trim();
    policy.path_pattern = draft.pathPattern.trim() || undefined;
  }
  return policy;
}

export const subjectField: Record<
  'tool' | 'domain' | 'fs_root' | 'fs_read',
  { label: string; placeholder: string; error: string }
> = {
  tool: {
    label: t`Tool name`,
    placeholder: t`Tool name or pattern`,
    error: t`Enter a tool name or pattern.`,
  },
  domain: {
    label: t`Domain`,
    placeholder: t`Domain or pattern, like *.earthscope.org or github.com:22`,
    error: t`Enter a domain or pattern.`,
  },
  fs_root: {
    label: t`File location`,
    placeholder: t`Path or pattern, like D:/science/**`,
    error: t`Enter a path or pattern.`,
  },
  fs_read: {
    label: t`Path`,
    placeholder: t`Path or pattern, like D:/science/**`,
    error: t`Enter a path or pattern.`,
  },
};

export function subjectFor(kind: PolicyKind) {
  return kind === 'domain' || isPathKind(kind)
    ? subjectField[kind as 'domain' | 'fs_root' | 'fs_read']
    : subjectField.tool;
}

/** A domain's `host:port` (`[::1]:8080` for IPv6) must name a port the service accepts. */
export function hostPortError(kind: PolicyKind, subject: string): string | undefined {
  if (kind !== 'domain' || namedSubjectFor(kind, subject)) return undefined;
  const value = subject.trim();
  const at = value.lastIndexOf(':');
  if (at < 0) return undefined;
  const head = value.slice(0, at);
  // A bare IPv6 address has colons of its own and names no port.
  if (head.includes(':') && !(head.startsWith('[') && head.endsWith(']'))) return undefined;
  const port = /^\d+$/.test(value.slice(at + 1)) ? Number(value.slice(at + 1)) : Number.NaN;
  return port >= 1 && port <= 65535
    ? undefined
    : t`Use a port from 1 to 65535, like github.com:22.`;
}

/**
 * Each rule's rank among the rules' priorities, counted from the lowest (1), so
 * "Priority N" stays small and positive while higher still wins. The agent
 * places approved grants below every existing rule (0, -1, -2…). Ties share a
 * rank; a rule without a priority has none.
 */
export function priorityRanks(policies: readonly { priority?: number }[]) {
  const levels = [...new Set(policies.flatMap((policy) => policy.priority ?? []))].sort(
    (left, right) => left - right,
  );
  return policies.map((policy) =>
    policy.priority === undefined ? undefined : levels.indexOf(policy.priority) + 1,
  );
}

export interface PriorityChoice {
  /** The raw priority the agent stores; '' leaves placement to the agent. */
  value: string;
  label: string;
  hint?: string;
}

/**
 * The editor's Priority choices in the rows' rank terms, so no raw number shows:
 * tie with a rank's rules, or go above or below all of them. A rule without a
 * priority (a new one) may stay "After existing rules", as the agent places it.
 * `editing` is the edited rule's index in `policies`.
 */
export function priorityChoices(
  policies: readonly PermissionPolicy[],
  editing: number | undefined,
): PriorityChoice[] {
  const levels = [...new Set(policies.flatMap((policy) => policy.priority ?? []))].sort(
    (left, right) => left - right,
  );
  const own = editing === undefined ? undefined : policies[editing]?.priority;
  const alone = (level: number | undefined) =>
    own !== undefined &&
    own === level &&
    policies.every((policy, index) => index === editing || policy.priority !== level);
  const lowest = levels[0];
  const highest = levels.at(-1);
  const choices: PriorityChoice[] = [];
  if (own === undefined) {
    choices.push({ value: '', label: t`After existing rules`, hint: t`The agent places it` });
  } else if (lowest !== undefined && !alone(lowest)) {
    choices.push({ value: String(lowest - 1), label: t`Below every rule` });
  }
  levels.forEach((level, index) => {
    const others = policies.filter((policy, at) => at !== editing && policy.priority === level);
    const names = others.map(ruleTarget);
    choices.push({
      value: String(level),
      label: t`Priority ${ph({ priority: index + 1 })}`,
      hint: names.length
        ? names.length > 2
          ? t`Same as ${ph({ names: names.slice(0, 2).join(', ') })} +${ph({ more: names.length - 2 })}`
          : t`Same as ${ph({ names: names.join(', ') })}`
        : t`This rule`,
    });
  });
  if (!alone(highest)) {
    choices.push({ value: String((highest ?? 0) + 1), label: t`Above every rule` });
  }
  return choices;
}

/** "1 rule added, 2 rules removed" */
export function changeSummary(added: number, changed: number, removed: number): string {
  return [
    added ? plural(added, { one: '# rule added', other: '# rules added' }) : '',
    changed ? plural(changed, { one: '# rule changed', other: '# rules changed' }) : '',
    removed ? plural(removed, { one: '# rule removed', other: '# rules removed' }) : '',
  ]
    .filter(Boolean)
    .join(', ');
}
