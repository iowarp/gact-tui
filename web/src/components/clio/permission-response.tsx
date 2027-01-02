import { useState } from 'react';
import type { PendingInteraction } from '@clio/core/v3';
import {
  BanIcon,
  BotIcon,
  ClockIcon,
  FileCode2Icon,
  FolderCheckIcon,
  FolderLockIcon,
  KeyRoundIcon,
  MessagesSquareIcon,
  ShieldAlertIcon,
  ShieldIcon,
  ShieldQuestionIcon,
  UserRoundIcon,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@clio/view-kit/react/dialog';
import { humanizePluginId } from '@/lib/plugin-presentation';
import { askedKey } from '@/lib/plugin-keys';
import { askedPlugin, unconfinedReason } from '@/lib/plugin-question';
import { secretsQuestion, workspaceLimits } from '@/lib/workspace-limits';
import { answerWord } from '@/lib/binary-answers';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { AskBody, AskCard, AskError, type AskFact } from './ask-card';
import { KeyQuestionCard } from './key-question-card';
import { askKeyAttributes } from './ask-card-keys';
import { ApprovalDecision, type ApprovalScope } from './approval-decision';
import { AskCode } from './ask-code';
import { askedOnPage, BehaviorQuestionCard, replacedBy } from './behavior-question-card';
import { pendingInteractionDomId } from './interaction-control';
import type { ClioPendingInteractionsProps } from './pending-interactions';
import {
  PermissionOperationDetails,
  PermissionPaths,
  permissionSpokenSummary,
} from './permission-operation-details';
import { SecretsOpenCard } from './secrets-open-card';
import { CommandBlock } from './workspace-refusal';
import { PluginQuestionCard } from './plugin-question-card';
import { legacyToolCallName, permissionTitle } from './permission-operation-labels';
import { unlistedOwnerName } from './workspace-route-state';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { t, ph, plural } from '@lingui/core/macro';

/** That the same question is open in other conversations, and one answer settles it. */
function askedElsewhere(interaction: PendingInteraction): AskFact[] {
  const count = interaction.payload?.also_asked ?? 0;
  if (!count) return [];
  return [
    {
      label: t`Also asked in`,
      icon: <MessagesSquareIcon />,
      value: plural(count, {
        one: '# other conversation waits for the same answer. Answer in either, and both go on.',
        other: '# other conversations wait for the same answer. Answer in one, and all go on.',
      }),
      wrap: true,
    },
  ];
}

const LIMIT_ICONS = {
  instead: <FolderCheckIcon />,
  administrator: <ShieldIcon />,
  open: <FolderLockIcon />,
  tickets: <KeyRoundIcon />,
  later: <ClockIcon />,
};

const SCOPES = [
  { action: 'allow', label: t`Approve once` },
  { action: 'allow_session', label: t`Approve for this conversation` },
  { action: 'allow_workspace', label: t`Approve for this workspace` },
  // Offered only on a question asked from a run_code script.
  { action: 'allow_script', label: t`Approve for the rest of this script` },
];
const KNOWN_ACTIONS = new Set(['deny', ...SCOPES.map((scope) => scope.action)]);

/**
 * A person acting on a server's surface answers one question for all of that server's
 * view-only tools, so the lasting answer leads: allowing once would ask again at the next
 * control. On a plugin page the page's own context is the session, so it reads as the page.
 * A question whose allow is kept beyond the call (`consent.lasting`, such as a connector's
 * server running outside the sandbox) answers with the plain Approve, never "Approve once".
 */
function surfaceScopes(interaction: PendingInteraction, scopes: typeof SCOPES): typeof SCOPES {
  const consent = interaction.payload?.consent;
  if (consent?.lasting === true && consent.scope !== 'server_surface') {
    const approve = answerWord('Approve');
    return scopes.map((scope) => (scope.action === 'allow' ? { ...scope, label: approve } : scope));
  }
  if (consent?.scope !== 'server_surface') return scopes;
  const lasting = scopes.find((scope) => scope.action === 'allow_session');
  if (!lasting) return scopes;
  const first = consent.place === 'page' ? { ...lasting, label: t`Approve on this page` } : lasting;
  return [first, ...scopes.filter((scope) => scope !== lasting)];
}

/** The tool's own arguments: CLIO's `_clio_*` annotations ride along but are not for people. */
function agentArguments(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input).filter(([key]) => !key.startsWith('_clio_')));
}

/**
 * Arguments that carry code (run_code's `code`) read as code with its real lines, and the
 * rest as key-values. Arguments without a multi-line string stay one JSON block. Code the
 * card already shows as its Script is named, not repeated.
 */
function argumentParts(
  input: unknown,
  script: string | undefined,
): { blocks: [string, string][]; facts: KeyValueItem[] } | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const entries = Object.entries(input as Record<string, unknown>);
  const multiline = (value: unknown): value is string =>
    typeof value === 'string' && value.includes('\n');
  const shown = (value: unknown) => script !== undefined && value === script;
  if (!entries.some(([, value]) => multiline(value) || shown(value))) return undefined;
  const blocks = entries.filter(
    (entry): entry is [string, string] => multiline(entry[1]) && !shown(entry[1]),
  );
  const facts = entries
    .filter(([, value]) => !multiline(value) || shown(value))
    .map(
      ([key, value]): KeyValueItem =>
        shown(value)
          ? {
              label: key,
              value: <span className="text-muted-foreground">{t`same as Script above`}</span>,
            }
          : {
              label: key,
              mono: true,
              value: typeof value === 'string' ? value : JSON.stringify(value),
            },
    );
  return { blocks, facts };
}

/**
 * The script the decision is about: the script a tool was called from, or run_code's own code
 * (spec 04, "A whole script"). Only a script already running has a call to open as a tab.
 */
function permissionScript(
  interaction: PendingInteraction,
  toolName: string | undefined,
): { code: string; call_id?: string } | undefined {
  if (interaction.payload?.script) return interaction.payload.script;
  const input = interaction.payload?.tool_call?.input;
  if ((toolName !== 'run_python' && toolName !== 'run_code') || !input || typeof input !== 'object')
    return undefined;
  const code = (input as Record<string, unknown>).code;
  return typeof code === 'string' && code.trim() ? { code } : undefined;
}

/** Who asked, when it is not the conversation on screen. */
function askedBy(
  interaction: PendingInteraction,
  ownerLabel: string | undefined,
  show: boolean,
): AskFact[] {
  if (!show) return [];
  return [
    {
      label: t`Asked by`,
      icon: <UserRoundIcon />,
      title: ownerLabel ?? t`Requested by session ${ph({ session: interaction.owner_session_id })}`,
      // Who asked moves into Technical details at a fifth of the window.
      narrow: false,
      value: (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <BotIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate text-accent-foreground">
            {ownerLabel ?? unlistedOwnerName()}
          </span>
        </span>
      ),
    },
  ];
}

interface PermissionResponseProps {
  disabled?: boolean;
  interaction: PendingInteraction;
  onOpenScript?: ClioPendingInteractionsProps['onOpenScript'];
  onResponse: ClioPendingInteractionsProps['onResponse'];
  ownerLabel?: string;
  responseError?: Error;
  showOwner: boolean;
}

/**
 * One permission decision. Trusting a plugin is decided on the plugin's card, and what a
 * plugin's behavior asks is answered in the behavior's own words; every other permission has
 * the same card of facts and scopes.
 */
export function PermissionResponse(props: PermissionResponseProps) {
  const { disabled, interaction, onResponse, ownerLabel, responseError, showOwner } = props;
  const asker = showOwner ? (ownerLabel ?? unlistedOwnerName()) : undefined;
  const shared = { askedBy: asker, disabled, interaction, onResponse, responseError };
  const plugin = askedPlugin(interaction);
  if (plugin) return <PluginQuestionCard {...shared} asked={plugin} />;
  const key = askedKey(interaction);
  if (key) return <KeyQuestionCard {...shared} asked={key} />;
  const secrets = secretsQuestion(interaction);
  if (secrets)
    return (
      <SecretsOpenCard
        {...shared}
        alsoAsked={askedElsewhere(interaction)[0]?.value}
        asked={secrets}
      />
    );
  const behaviors = interaction.payload?.hook;
  if (behaviors?.questions.length) return <BehaviorQuestionCard {...shared} asked={behaviors} />;
  return <OperationPermission {...props} />;
}

/** The facts, the exact command, then Decline and Approve once with the scopes the server offered. */
function OperationPermission({
  disabled,
  interaction,
  onOpenScript,
  onResponse,
  ownerLabel,
  responseError,
  showOwner,
}: PermissionResponseProps) {
  const offered = (action: string) => !interaction.actions || interaction.actions.includes(action);
  const scopes = surfaceScopes(
    interaction,
    SCOPES.filter((scope) => offered(scope.action)),
  );
  const toolCall = interaction.payload?.tool_call;
  const legacyName = legacyToolCallName(interaction.title);
  const toolName = toolCall?.tool_name ?? interaction.source.tool_name ?? legacyName;
  const script = permissionScript(interaction, toolName);
  const scriptCallId = script?.call_id;
  // The script block carries the lines run_code's own title summarises ("Run a Python script
  // (48 lines): readings = …"), so the title is the spec's plain "Run script".
  const named = permissionTitle(interaction, toolName);
  const title = script && !interaction.payload?.script ? t`Run script` : named;
  const scriptLines = script ? script.code.replace(/\n$/u, '').split('\n').length : 0;
  // A comment rides with the decision as its note; with Decline it is the reason.
  const respond = (action: string, comment: string) =>
    onResponse(interaction, comment ? { action, answer: comment } : { action });
  const approvals = scopes.map(
    (scope): ApprovalScope => ({
      label: scope.label,
      onApprove: (comment) => respond(scope.action, comment),
    }),
  );
  const unconfined = unconfinedReason(interaction);
  const workspace = workspaceLimits(interaction);
  const owner = askedBy(interaction, ownerLabel, showOwner);
  const cwd = interaction.payload?.execution?.cwd;
  const args = toolCall?.input === undefined ? undefined : agentArguments(toolCall.input);
  const parts = argumentParts(args, script?.code);
  const argsLanguage = (args as { language?: unknown } | undefined)?.language;
  const codeLanguage =
    argsLanguage === 'python' ||
    ((toolName === 'run_python' || toolName === 'run_code') && argsLanguage === undefined)
      ? 'python'
      : undefined;
  const detailFacts: KeyValueItem[] = [
    ...(owner.length
      ? [
          {
            label: t`Asked by`,
            title: owner[0]?.title,
            // Beside the facts while they show it; here once they give it up, at a fifth.
            wide: false as const,
            value: (
              <span className="min-w-0 truncate text-accent-foreground">
                {ownerLabel ?? unlistedOwnerName()}
              </span>
            ),
          },
        ]
      : []),
    ...(toolName ? [{ label: t`Tool`, value: toolName, mono: true }] : []),
    ...((toolName === 'web_fetch' || toolName === 'web_search') && cwd
      ? [{ label: t`Working folder`, value: cwd, mono: true }]
      : []),
    ...(parts?.facts ?? []),
  ];
  const [detailsOpen, setDetailsOpen] = useState(false);
  const hasTechnicalDetails = Boolean(
    toolName || toolCall?.input !== undefined || interaction.payload?.access?.paths.length,
  );
  return (
    <>
      <AskCard
        data-interaction-kind="permission"
        headerActions={
          hasTechnicalDetails ? (
            <IconButton
              {...askKeyAttributes(['d'])}
              aria-expanded={detailsOpen}
              className="text-muted-foreground hover:text-foreground"
              data-slot="permission-info-button"
              icon={<InfoIcon />}
              label={t`Technical details`}
              onClick={() => setDetailsOpen(true)}
              size="sm"
            />
          ) : undefined
        }
        icon={ShieldQuestionIcon}
        id={pendingInteractionDomId(interaction.id)}
        kind="permission"
        spokenDetail={permissionSpokenSummary(interaction, named || toolName, script?.code)}
        title={title}
        titleText={title}
        wrapTitle
      >
        <AskBody>
          <PermissionOperationDetails
            extraFacts={[
              ...(unconfined
                ? [
                    {
                      label: t`Why it asks`,
                      icon: <ShieldAlertIcon />,
                      value: unconfined,
                      wrap: true,
                    },
                  ]
                : []),
              ...askedElsewhere(interaction),
              ...(workspace
                ? [
                    { label: t`Why it asks`, icon: <ShieldAlertIcon />, text: workspace.why },
                    ...workspace.limits.map(({ id, label, text, command }) => ({
                      label,
                      icon: LIMIT_ICONS[id],
                      text: command ? (
                        <div className="min-w-0">
                          {text}
                          <CommandBlock command={command} />
                        </div>
                      ) : (
                        text
                      ),
                    })),
                    { label: t`If you decline`, icon: <BanIcon />, text: workspace.declined },
                  ].map(({ text, ...fact }) => ({ ...fact, value: text, wrap: true }))
                : []),
              ...(askedOnPage(interaction) ?? []),
              ...(replacedBy(interaction, humanizePluginId) ?? []),
              ...owner,
            ]}
            interaction={interaction}
            pathsInline={false}
            showCommand={!script}
            title={title}
          />
        </AskBody>
        {script ? (
          // Under a cap the script gives up height first, so the facts above stay whole. Its floor
          // counts its header and footer (a translated footer wraps to two lines when narrow), so
          // the code itself keeps about three lines. At a card's ceiling it keeps only the whole
          // lines that leave the first option in view (--ask-code-fit). A script of one or two
          // lines keeps its own height: the floor would only pad it. The script stands in for the
          // command line.
          <AskCode
            className={cn(
              'flex flex-col',
              scriptLines > 2 &&
                'min-h-[min(calc(64px+4.5rem),var(--ask-code-fit,100dvh))] shrink-[100] @max-[420px]/ask:min-h-[min(calc(70px+4.5rem),var(--ask-code-fit,100dvh))]',
            )}
            code={script.code}
            copyLabel={t`Copy script`}
            icon={FileCode2Icon}
            label={t`Script`}
            language="python"
            meta={plural(scriptLines, { one: 'Python, # line', other: 'Python, # lines' })}
            name={t`Script`}
            onOpen={
              onOpenScript && scriptCallId
                ? () => onOpenScript(interaction, scriptCallId)
                : undefined
            }
            wrapToggle
          />
        ) : null}
        <AskError error={responseError} />
        <ApprovalDecision
          disabled={disabled}
          label={t`Decision`}
          onDecline={offered('deny') ? (comment) => respond('deny', comment) : undefined}
          scopes={approvals}
          unavailable={(interaction.actions ?? [])
            .filter((action) => !KNOWN_ACTIONS.has(action))
            .map((action) => ({
              label: action,
              title: t`This client cannot offer "${action}" yet.`,
            }))}
        />
      </AskCard>
      {hasTechnicalDetails ? (
        <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
          <DialogContent className="max-h-[min(82vh,calc(100dvh-var(--app-banner-offset,0px)-2rem))] max-w-2xl overflow-y-auto clio-scrollbar">
            <DialogHeader>
              <DialogTitle>{t`${title}: Technical details`}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-2.5 text-label text-muted-foreground [overflow-wrap:anywhere]">
              {detailFacts.length ? (
                <div data-slot="ask-details-facts">
                  <KeyValueGrid
                    className="@max-[420px]:grid-cols-[110px_minmax(0,1fr)]"
                    items={detailFacts}
                    variant="facts"
                  />
                </div>
              ) : null}
              <PermissionPaths paths={interaction.payload?.access?.paths ?? []} />
              {args === undefined ? null : parts ? (
                parts.blocks.map(([key, code]) => {
                  const lines = code.replace(/\n$/u, '').split('\n').length;
                  return (
                    <AskCode
                      className="mt-1 ml-0"
                      code={code}
                      copyLabel={t`Copy ${key}`}
                      key={key}
                      label={t`Argument ${key}`}
                      language={codeLanguage}
                      meta={
                        codeLanguage === 'python'
                          ? plural(lines, { one: 'Python, # line', other: 'Python, # lines' })
                          : plural(lines, { one: '# line', other: '# lines' })
                      }
                      name={key}
                      previewLines={12}
                    />
                  );
                })
              ) : (
                <AskCode
                  className="mt-1 ml-0"
                  code={JSON.stringify(args, null, 2)}
                  copyLabel={t`Copy arguments`}
                  label={t`Arguments`}
                  language="json"
                  name={t`Arguments`}
                  previewLines={12}
                />
              )}
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
