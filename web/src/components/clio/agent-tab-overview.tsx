import { BotIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { AgentTabSectionLabel } from './agent-tab-run-settings';
import {
  AGENT_USE_LABELS,
  CHANGED_FOR_CONVERSATION,
  type AgentUseKind,
  type AgentUseValue,
} from './agent-tab-values';
import { KeyValueGrid, KeyValueRowButton } from './primitives/key-value-grid';
import { t } from '@lingui/core/macro';

const USE_ORDER: readonly AgentUseKind[] = ['tools', 'subagents', 'skills', 'instructions'];

/**
 * The Agent window's one header line: whose agent this is, how a change reads,
 * and, once this conversation differs from its setup, the way back to it.
 */
export function AgentTabHeader({
  title,
  titleContent,
  reset,
  actions,
  className,
  titleShown = true,
  legend = true,
}: {
  title: string;
  /** Rich title content (for example a linked session chip) replacing the plain heading text. */
  titleContent?: ReactNode;
  /** Off when the host (a detail pane) already names the agent. */
  titleShown?: boolean;
  /**
   * The "Changed settings are teal" note. A detail pane shows it only once
   * something changed, so an untouched preview's actions start the line.
   */
  legend?: boolean;
  /** Shown only when something differs from the setup. */
  reset?: { label: string; description: string; disabled: boolean; onReset: () => void };
  /** Further header actions, after the reset. */
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        'flex min-h-9 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-3.5 pt-2.5 pb-2 text-meta text-muted-foreground',
        className,
      )}
    >
      {titleShown ? (
        <div
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2',
            titleContent && 'min-w-[14rem]',
          )}
        >
          <BotIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {titleContent ?? (
            <h2 className="min-w-0 truncate font-medium text-foreground">{title}</h2>
          )}
        </div>
      ) : null}
      {legend || reset || actions ? (
        <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-2 gap-y-1">
          {/* Notes fold first: in a narrow tab the title and actions keep the line. */}
          {legend ? (
            <span className="min-w-0 truncate text-caption text-faint @max-[24rem]/agent-tab:hidden">
              {t`Changed settings are teal`}
            </span>
          ) : null}
          {reset ? (
            <Button
              aria-description={reset.description}
              className="-my-1 shrink-0 cursor-pointer"
              disabled={reset.disabled}
              onClick={reset.onReset}
              size="xs"
              data-hint={reset.description}
              variant="ghost"
            >
              <RetryIcon aria-hidden="true" /> {reset.label}
            </Button>
          ) : null}
          {actions}
        </div>
      ) : null}
    </header>
  );
}

/** "What it can use": one row per kind, each opening its own view. */
export function AgentUseRows({
  values,
  onOpen,
}: {
  values: Record<AgentUseKind, AgentUseValue>;
  onOpen: (kind: AgentUseKind) => void;
}) {
  return (
    <section aria-labelledby="agent-what-it-can-use">
      <AgentTabSectionLabel id="agent-what-it-can-use">{t`What it can use`}</AgentTabSectionLabel>
      <KeyValueGrid
        aria-label={t`What it can use`}
        items={USE_ORDER.map((kind) => {
          const { text, changed } = values[kind];
          const label = AGENT_USE_LABELS[kind];
          const wrap = kind === 'skills' || kind === 'subagents';
          return {
            label,
            title: text,
            wrap,
            value: (
              <KeyValueRowButton
                aria-label={
                  changed
                    ? t`${label}: ${text}, changed for this conversation`
                    : t`${label}: ${text}`
                }
                changed={changed}
                changedLabel={CHANGED_FOR_CONVERSATION}
                chevron="right"
                data-agent-use={kind}
                onClick={() => onOpen(kind)}
                wrap={wrap}
              >
                {text}
              </KeyValueRowButton>
            ),
          };
        })}
        variant="rows"
      />
    </section>
  );
}

/** The closing text action: keep this agent as a setup to start from later. */
export function SaveAsSetupLink({
  label,
  disabled,
  disabledReason,
  onSave,
}: {
  label: string;
  disabled: boolean;
  disabledReason?: string;
  onSave: () => void;
}) {
  return (
    <div className="px-3.5 pt-3.5 pb-3">
      <button
        aria-description={disabled ? disabledReason : undefined}
        aria-disabled={disabled || undefined}
        className={cn(
          'max-w-full truncate rounded-[4px] text-meta outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
          disabled ? 'cursor-default text-muted-foreground' : 'cursor-pointer text-changed hover:underline',
        )}
        onClick={disabled ? undefined : onSave}
        data-hint={disabled ? disabledReason : undefined}
        type="button"
      >
        {label}
      </button>
    </div>
  );
}
