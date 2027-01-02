import { t, ph, plural } from '@lingui/core/macro';
import type {
  ComposerMessagePart,
  SummonPart,
  SummonTargets,
  WorkspaceReference,
} from '@clio/core/v3';

export type ReferencePart = Exclude<
  ComposerMessagePart,
  { type: 'text' } | { type: 'comment_session' }
>;

/**
 * One reference the person put in a draft, and where it sits in the draft text.
 *
 * The offset is a plain-text character offset, so the inline editor can place
 * the token back at the same point in the prose after any re-render, and the
 * draft's owner can hold the selection across a composer remount.
 */
export interface InlineReferenceSelection {
  offset: number;
  reference: WorkspaceReference;
}

export function referenceIdentity(part: ReferencePart): string {
  if (part.type === 'summon') return `${part.target_kind}:${part.target}:`;
  return part.type === 'resource_ref'
    ? `resource:${part.resource_id}:${part.resource_revision}`
    : `${part.ref_kind}:${part.ref_id}:${part.revision ?? ''}`;
}

const SUMMON_KINDS: ReadonlySet<string> = new Set([
  'subagent',
  'workflow',
  'flow',
  'server',
  'plugin',
]);

/**
 * A subagent, workflow, flow, MCP server, or a plugin to add, that the person can
 * `@`-summon, as the popover lists it.
 */
export function isSummonReference<T extends { kind: string }>(
  reference: T,
): reference is T & { kind: SummonPart['target_kind'] } {
  return SUMMON_KINDS.has(reference.kind);
}

/**
 * How a reference reads in the sent text, the way `@path` reads in a Claude Code
 * prompt: a workspace file by its path (with any `::/object` locator), anything
 * else by its label. The structured part still travels beside the text; the
 * mention keeps the reference where the person put it in the sentence.
 */
export function referenceMention(reference: { kind: string; id: string; label: string }): string {
  return `@${reference.kind === 'workspace_file' ? reference.id : reference.label}`;
}

/** The draft text with each selected reference written back in at its offset. */
export function withReferenceMentions(
  input: string,
  selections: readonly InlineReferenceSelection[],
): string {
  return [...selections]
    .sort((left, right) => right.offset - left.offset)
    .reduce((text, { offset, reference }) => {
      const at = Math.max(0, Math.min(offset, text.length));
      return `${text.slice(0, at)}${referenceMention(reference)}${text.slice(at)}`;
    }, input);
}

/**
 * A draft whose references that `gone` names are only words any more: each `@name` stands in
 * the text where its chip was. One in the attachment tray has no place there and leaves.
 */
export function referencesAsWords(
  text: string,
  selections: readonly InlineReferenceSelection[],
  gone: (reference: WorkspaceReference) => boolean,
): { text: string; references: InlineReferenceSelection[] } {
  let shift = 0;
  let words = text;
  const references: InlineReferenceSelection[] = [];
  for (const row of [...selections].sort((left, right) => left.offset - right.offset)) {
    const tray = isSourceAttachment(row.reference);
    if (!gone(row.reference)) {
      references.push(tray ? row : { ...row, offset: row.offset + shift });
      continue;
    }
    if (tray) continue;
    const at = Math.min(row.offset + shift, words.length);
    const mention = referenceMention(row.reference);
    words = `${words.slice(0, at)}${mention}${words.slice(at)}`;
    shift += mention.length;
  }
  return { references, text: words };
}

/** Source selections use the attachment tray while retaining ordinary resource message parts. */
export function isSourceAttachment(reference: WorkspaceReference): boolean {
  return reference.kind === 'resource' && typeof reference.navigation.source_id === 'string';
}

export function workspaceReferenceIdentity(reference: WorkspaceReference): string {
  return `${reference.kind}:${reference.id}:${reference.revision}`;
}

/**
 * How each reference kind is named to a reader.
 *
 * The wire names a reference by its protocol kind (`workspace_file`,
 * `evidence_source`). Those are internal vocabulary, so every surface that
 * shows a kind — the inline token, the transcript card, a refusal — reads it
 * through here rather than humanising the token on its own.
 */
/** Each reference kind in the middle of a sentence and as a title on its own. */
const REFERENCE_KIND_LABELS: Record<string, { noun: string; title: string }> = {
  agent_run: { noun: t`agent run`, title: t`Agent run` },
  artifact: { noun: t`artifact`, title: t`Artifact` },
  context_frame: { noun: t`context record`, title: t`Context record` },
  diff: { noun: t`changed file`, title: t`Changed file` },
  evidence_source: { noun: t`source`, title: t`Source` },
  flow: { noun: t`flow`, title: t`Flow` },
  plan: { noun: t`plan`, title: t`Plan` },
  plugin: { noun: t`plugin`, title: t`Plugin` },
  plugin_item: { noun: t`item of a plugin`, title: t`Item of a plugin` },
  resource: { noun: t`source`, title: t`Source` },
  server: { noun: t`tools`, title: t`Tools` },
  session: { noun: t`conversation`, title: t`Conversation` },
  subagent: { noun: t`agent`, title: t`Agent` },
  workflow: { noun: t`workflow`, title: t`Workflow` },
  workspace_file: { noun: t`local file`, title: t`Local file` },
};

/** The reader-facing name for a reference kind, including one this build does not know. */
export function referenceKindLabel(kind: string): string {
  return REFERENCE_KIND_LABELS[kind]?.noun ?? kind.replaceAll('_', ' ');
}

/** The same name as a heading or label on its own. */
export function referenceKindTitle(kind: string): string {
  const title = REFERENCE_KIND_LABELS[kind]?.title;
  if (title) return title;
  const words = kind.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function toMessagePart(reference: WorkspaceReference): ReferencePart {
  if (reference.kind === 'unknown') {
    // Unreachable from the composer, which never offers a reference whose kind
    // this build has no wire mapping for. Explicit so a future caller gets a
    // refusal instead of an invalid ref_kind on the wire.
    throw new Error('This version cannot send a reference of an unrecognized kind.');
  }
  if (
    reference.kind === 'subagent' ||
    reference.kind === 'workflow' ||
    reference.kind === 'flow' ||
    reference.kind === 'server' ||
    reference.kind === 'plugin'
  ) {
    return { type: 'summon', target_kind: reference.kind, target: reference.id };
  }
  if (reference.kind === 'resource') {
    return {
      type: 'resource_ref',
      resource_id: reference.id,
      resource_revision: reference.revision,
      name: reference.label,
    };
  }
  return {
    type: 'context_ref',
    ref_kind: reference.kind,
    ref_id: reference.id,
    label: reference.label,
    revision: reference.revision || undefined,
  };
}

/**
 * The session's summon targets as popover rows: Agents (subagents), Workflows,
 * Flows, Tools (servers) and Plugins to add (what the person has that this
 * conversation does not carry yet; naming one asks the agent to offer it).
 */
export function summonReferences(targets?: SummonTargets): WorkspaceReference[] {
  if (!targets) return [];
  const row = (
    kind: SummonPart['target_kind'],
    id: string,
    detail: string,
  ): WorkspaceReference => ({
    kind,
    id,
    label: id,
    detail,
    media_type: '',
    revision: '',
    navigation: {},
  });
  return [
    ...targets.subagents.map((agent) => row('subagent', agent.id, agent.description)),
    ...(targets.workflows ?? []).map((workflow) =>
      row(
        'workflow',
        workflow.id,
        [
          workflow.description,
          workflow.inputs.length
            ? t`takes ${ph({ inputs: workflow.inputs.map((input) => input.name).join(', ') })}`
            : '',
        ]
          .filter(Boolean)
          .join(' — '),
      ),
    ),
    ...(targets.flows ?? []).map((flow) => row('flow', flow.id, flow.description)),
    ...targets.servers.map((server) =>
      row(
        'server',
        server.name,
        [
          server.description,
          server.tools !== null
            ? plural(server.tools, { one: '# tool', other: '# tools' })
            : server.deferred
              ? 'tools load when used'
              : '',
        ]
          .filter(Boolean)
          .join(' — '),
      ),
    ),
    ...(targets.plugins ?? []).map((plugin) =>
      row(
        'plugin',
        plugin.id,
        [plugin.name && plugin.name !== plugin.id ? plugin.name : '', plugin.description]
          .filter(Boolean)
          .join(' — '),
      ),
    ),
  ];
}

/**
 * The summon rows a typed `@query` offers, best first: a name that starts with
 * the query, then a name that contains it, then a description that mentions it.
 * Enter picks the first row, so `@rev` must offer `review` before an agent whose
 * description merely says "review".
 */
export function matchingSummons(
  rows: readonly WorkspaceReference[],
  query: string,
): WorkspaceReference[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...rows];
  const rank = (row: WorkspaceReference): number => {
    const name = row.label.toLocaleLowerCase();
    if (name.startsWith(needle)) return 0;
    if (name.includes(needle)) return 1;
    return row.detail.toLocaleLowerCase().includes(needle) ? 2 : -1;
  };
  return rows
    .map((row, index) => ({ row, index, rank: rank(row) }))
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.row);
}

/** Names that exist but cannot be summoned here, under the server's one reason for them. */
export interface UnavailableSummonGroup {
  message: string;
  names: string[];
}

/**
 * The unavailable names a typed `@query` matches, best first, one group per reason
 * (kinds that share the server's message share a line). An empty query keeps every name.
 */
export function unavailableSummons(
  targets: SummonTargets | undefined,
  query: string,
): UnavailableSummonGroup[] {
  const needle = query.trim().toLocaleLowerCase();
  const byMessage = new Map<string, Set<string>>();
  for (const { message, targets: names } of targets?.unavailable ?? []) {
    const matches = names.filter((name) => name.toLocaleLowerCase().includes(needle));
    if (!matches.length) continue;
    const known = byMessage.get(message) ?? new Set<string>();
    for (const name of matches) known.add(name);
    byMessage.set(message, known);
  }
  const startsLate = (name: string) => Number(!name.toLocaleLowerCase().startsWith(needle));
  return [...byMessage].map(([message, names]) => ({
    message,
    names: [...names].sort((left, right) => startsLate(left) - startsLate(right)),
  }));
}

const TYPED_MENTION =
  /(?:^|(?<=[\s([{"'“]))@([\w-]+(?:@[\w-]+)?)(?=$|[\s,;:!?)\]}"'”]|\.(?:\s|$))/gu;

/**
 * Summon parts for each `@name` the person typed in full, as its own word, that
 * exactly names one of the conversation's summon targets. Anything else
 * stays prose: `bob@example.org` is an address, `@explorer` names nobody. Of two peers with one
 * name, each goes by its plugin's too: `@weather@lab`.
 */
export function typedSummons(
  text: string,
  targets: SummonTargets | undefined,
  picked: readonly ReferencePart[],
): SummonPart[] {
  if (!targets) return [];
  // A plugin to add comes first so a name the conversation already has wins.
  const kinds = new Map<string, SummonPart['target_kind']>([
    ...(targets.plugins ?? []).map((plugin) => [plugin.id, 'plugin'] as const),
    ...targets.servers.map((server) => [server.name, 'server'] as const),
    ...(targets.flows ?? []).map((flow) => [flow.id, 'flow'] as const),
    ...(targets.workflows ?? []).map((workflow) => [workflow.id, 'workflow'] as const),
    ...targets.subagents.map((agent) => [agent.id, 'subagent'] as const),
  ]);
  const seen = new Set(
    picked.flatMap((part) =>
      part.type === 'summon' ? [`${part.target_kind}:${part.target}`] : [],
    ),
  );
  const found: SummonPart[] = [];
  for (const match of text.matchAll(TYPED_MENTION)) {
    const name = match[1] ?? '';
    const kind = kinds.get(name);
    if (!kind || seen.has(`${kind}:${name}`)) continue;
    seen.add(`${kind}:${name}`);
    found.push({ type: 'summon', target_kind: kind, target: name });
  }
  return found;
}

/**
 * The same for what plugins add to `@`: a part for each `@name` that is exactly the title of an
 * item a plugin listed (`listed`) and names no summon target.
 */
export function typedPluginItems(
  text: string,
  listed: readonly WorkspaceReference[],
  picked: readonly ReferencePart[],
): ReferencePart[] {
  const named = new Map(listed.map((row) => [row.label, row]));
  const seen = new Set(picked.map(referenceIdentity));
  const summoned = new Set(picked.flatMap((part) => (part.type === 'summon' ? [part.target] : [])));
  return [...text.matchAll(TYPED_MENTION)].flatMap(([, name = '']) => {
    const row = named.get(name);
    if (!row || summoned.has(name)) return [];
    const part = toMessagePart(row);
    if (seen.has(referenceIdentity(part))) return [];
    seen.add(referenceIdentity(part));
    return [part];
  });
}
