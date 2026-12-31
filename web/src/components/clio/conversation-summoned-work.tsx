import {
  BookOpenIcon,
  BotIcon,
  CircleSlashIcon,
  MessageSquareQuoteIcon,
  PlugIcon,
  WorkflowIcon,
  WrenchIcon,
} from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { t, ph } from '@lingui/core/macro';

interface Summons {
  subagents: string[];
  workflows: string[];
  flows: string[];
  plugins: string[];
  servers: string[];
  failed: { role: string; error: string }[];
}

interface Outcome {
  started: { kind: string; target: string }[];
  notStarted: { kind: string; target: string; reason: string }[];
}

interface McpPrompt {
  server: string;
  prompt: string;
  arguments: Record<string, string>;
  text: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function targets(value: unknown): { kind: string; target: string; reason: string }[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const item = record(row);
    return item
      ? [
          {
            kind: String(item.kind ?? ''),
            target: String(item.target ?? ''),
            reason: String(item.reason ?? ''),
          },
        ]
      : [];
  });
}

/**
 * The public summons, loaded skill and MCP prompt a person's message carries, and
 * on the turn's answer which of the summoned targets its calls started.
 */
function summonedWork(metadata: Record<string, unknown> | undefined): {
  summons?: Summons;
  outcome?: Outcome;
  loadedSkill?: string;
  prompt?: McpPrompt;
} {
  const summons = record(metadata?.summons);
  const outcome = record(metadata?.summons_outcome);
  const prompt = record(metadata?.mcp_prompt);
  return {
    outcome: outcome
      ? { started: targets(outcome.started), notStarted: targets(outcome.not_started) }
      : undefined,
    summons: summons
      ? {
          subagents: strings(summons.subagents),
          workflows: strings(summons.workflows),
          flows: strings(summons.flows),
          plugins: strings(summons.plugins),
          servers: strings(summons.servers),
          failed: (Array.isArray(summons.failed) ? summons.failed : []).flatMap((row) => {
            const failure = record(row);
            return failure
              ? [{ role: String(failure.role ?? ''), error: String(failure.error ?? '') }]
              : [];
          }),
        }
      : undefined,
    loadedSkill: typeof metadata?.loaded_skill === 'string' ? metadata.loaded_skill : undefined,
    prompt: prompt
      ? {
          server: String(prompt.server ?? ''),
          prompt: String(prompt.prompt ?? ''),
          arguments: Object.fromEntries(
            Object.entries(record(prompt.arguments) ?? {}).map(([key, value]) => [
              key,
              String(value),
            ]),
          ),
          text: String(prompt.text ?? ''),
        }
      : undefined,
  };
}

function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </p>
  );
}

function PromptRow({ prompt }: { prompt: McpPrompt }) {
  const [open, setOpen] = useState(false);
  const args = Object.entries(prompt.arguments)
    .map(([key, value]) => `${key}: ${value}`)
    .join(', ');
  return (
    <Collapsible onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <MessageSquareQuoteIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          {args
            ? t`Prompt ${ph({ prompt: prompt.prompt })} from ${ph({ server: prompt.server })} (${args})`
            : t`Prompt ${ph({ prompt: prompt.prompt })} from ${ph({ server: prompt.server })}`}
        </span>
        <span className="sr-only">
          {open ? t`Hide the fetched prompt` : t`Show the fetched prompt`}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-2 text-xs">
          {prompt.text || t`The prompt returned no text.`}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** A summoned target in words: `explore`, `the workflow draft-review`. */
/** "You asked for the workflow survey on this message". */
function askedForLabel(kind: string, target: string): string {
  if (kind === 'workflow') return t`You asked for the workflow ${target} on this message`;
  if (kind === 'flow') return t`You asked for the flow ${target} on this message`;
  if (kind === 'plugin') return t`You asked to add the plugin ${target} for this message`;
  return t`You asked for ${target} on this message`;
}

/** "Started the workflow survey as you asked". */
function startedLabel(kind: string, target: string): string {
  if (kind === 'workflow') return t`Started the workflow ${target} as you asked`;
  if (kind === 'flow') return t`Started the flow ${target} as you asked`;
  if (kind === 'plugin') return t`Added the plugin ${target} as you asked`;
  return t`Started ${target} as you asked`;
}

/** "The workflow survey was not started", with why when there is more to say than that it was not. */
function notStartedLabel(kind: string, target: string, why: string): string {
  const reason = !why || why === 'not_called' ? '' : why;
  if (kind === 'plugin') {
    if (why === 'plugin_offer_declined')
      return t`The plugin ${target} was not added: you chose Not now`;
    if (why === 'plugin_offer_cancelled')
      return t`The plugin ${target} was not added: the turn was stopped first`;
    return reason
      ? t`The plugin ${target} was not added: ${reason}`
      : t`The plugin ${target} was not added`;
  }
  if (kind === 'workflow') {
    return reason
      ? t`The workflow ${target} was not started: ${reason}`
      : t`The workflow ${target} was not started`;
  }
  if (kind === 'flow') {
    return reason
      ? t`The flow ${target} was not started: ${reason}`
      : t`The flow ${target} was not started`;
  }
  return reason ? t`${target} was not started: ${reason}` : t`${target} was not started`;
}

function kindIcon(kind: string) {
  if (kind === 'plugin') return <PlugIcon aria-hidden="true" className="size-3.5 shrink-0" />;
  return kind === 'workflow' || kind === 'flow' ? (
    <WorkflowIcon aria-hidden="true" className="size-3.5 shrink-0" />
  ) : (
    <BotIcon aria-hidden="true" className="size-3.5 shrink-0" />
  );
}

/**
 * Under a person's message: what they asked for and what their command loaded.
 * Under the turn's answer: which of the summoned subagents, workflows and flows
 * its calls started (each then appears like any child), and which they did not.
 */
export function ConversationSummonedWork({ metadata }: { metadata?: Record<string, unknown> }) {
  const { summons, outcome, loadedSkill, prompt } = summonedWork(metadata);
  const asked = [
    ...(summons?.subagents ?? []).map((target) => ({ kind: 'subagent', target })),
    ...(summons?.workflows ?? []).map((target) => ({ kind: 'workflow', target })),
    ...(summons?.flows ?? []).map((target) => ({ kind: 'flow', target })),
    ...(summons?.plugins ?? []).map((target) => ({ kind: 'plugin', target })),
  ];
  if (
    !asked.length &&
    !summons?.servers.length &&
    !summons?.failed.length &&
    !outcome?.started.length &&
    !outcome?.notStarted.length &&
    !loadedSkill &&
    !prompt
  )
    return null;
  return (
    <div className="mt-2 grid min-w-0 gap-1" data-slot="summoned-work">
      {asked.map((row) => (
        <Row icon={kindIcon(row.kind)} key={`asked:${row.kind}:${row.target}`}>
          {askedForLabel(row.kind, row.target)}
        </Row>
      ))}
      {outcome?.started.map((row) => (
        <Row icon={kindIcon(row.kind)} key={`started:${row.kind}:${row.target}`}>
          {startedLabel(row.kind, row.target)}
        </Row>
      ))}
      {outcome?.notStarted.map((row) => (
        <Row
          icon={<CircleSlashIcon aria-hidden="true" className="size-3.5 shrink-0" />}
          key={`not-started:${row.kind}:${row.target}`}
        >
          {notStartedLabel(row.kind, row.target, row.reason)}
        </Row>
      ))}
      {summons?.failed.map((row) => (
        <Row
          icon={<BotIcon aria-hidden="true" className="size-3.5 shrink-0" />}
          key={`failed:${row.role}`}
        >
          {row.error
            ? t`${ph({ role: row.role })} did not start: ${ph({ error: row.error })}`
            : t`${ph({ role: row.role })} did not start: no reason was given`}
        </Row>
      ))}
      {summons?.servers.map((server) => (
        <Row icon={<WrenchIcon aria-hidden="true" className="size-3.5 shrink-0" />} key={server}>
          {t`You pointed this message at the ${server} tools`}
        </Row>
      ))}
      {loadedSkill ? (
        <Row icon={<BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0" />}>
          {t`Loaded skill ${loadedSkill}`}
        </Row>
      ) : null}
      {prompt ? <PromptRow prompt={prompt} /> : null}
    </div>
  );
}
