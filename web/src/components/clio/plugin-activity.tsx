import type { BehaviorAct } from '@clio/core/v3';
import {
  BanIcon,
  CircleAlertIcon,
  EyeIcon,
  MessageCircleQuestionIcon,
  PencilLineIcon,
  WandSparklesIcon,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useBehaviorModes, usePluginActivity } from '@/hooks/use-behaviors';
import { usePluginNames } from '@/hooks/use-plugin-names';
import {
  actAnswer,
  actSentences,
  changedValues,
  failureText,
  fieldText,
} from '@/lib/behavior-activity';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatClockTime, formatDateTime, formatNumber } from '@clio/view-kit/react/locale-format';
import { behaviorSource } from '@/lib/plugin-card-text';
import { cn } from '@clio/view-kit/react/cn';
import { useLiveStore } from '@/store/live-store';
import { BehaviorModeList } from './behavior-modes';
import { PluginWindow } from './plugin-window';
import { StateView } from '@clio/view-kit/react/state-view';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { plural, t } from '@lingui/core/macro';

/** Rows shown at first, and with each "Show more". */
const PAGE = 40;

/** The window of a conversation's plugin activity: what may act, and what it did. */
export function PluginActivityWindow({
  sessionId,
  open,
  onOpenChange,
}: {
  sessionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <PluginWindow
      description={t`What plugins do by themselves in this conversation and its subagents, and what they did.`}
      onOpenChange={onOpenChange}
      open={open}
      title={t`Plugin activity`}
    >
      {open ? <PluginActivity key={sessionId} sessionId={sessionId} /> : null}
    </PluginWindow>
  );
}

export function PluginActivity({ sessionId }: { sessionId: string }) {
  const control = useBehaviorModes(sessionId);
  const activity = usePluginActivity(sessionId);
  const [shown, setShown] = useState(PAGE);
  const rows = activity.data?.rows ?? [];
  const total = activity.data?.total ?? 0;
  return (
    <div className="grid min-w-0 gap-5 text-menu" data-slot="plugin-activity">
      <section aria-labelledby="behaviors-heading" className="grid min-w-0 gap-2">
        <h2 className="font-medium text-foreground" id="behaviors-heading">
          {t`What may act`}
        </h2>
        <BehaviorModeList control={control} runs={activity.data?.runs ?? {}} />
      </section>
      <section aria-labelledby="activity-heading" className="grid min-w-0 gap-2">
        <h2 className="font-medium text-foreground" id="activity-heading">
          {total ? t`What they did (${formatNumber(total)})` : t`What they did`}
        </h2>
        {activity.isPending ? (
          <StateView kind="loading" size="row" title={t`Reading what they did…`} />
        ) : null}
        {activity.isError && !activity.data ? (
          <StateView
            action={{ label: t`Try again`, onClick: () => void activity.refetch() }}
            detail={activity.error.message}
            kind="error"
            title={t`What they did could not be read`}
          />
        ) : null}
        {activity.data && !rows.length ? (
          <p className="text-muted-foreground">
            {t`Nothing yet. What one asks, changes, stops or adds is listed here.`}
          </p>
        ) : null}
        {rows.length ? (
          <ol className="grid min-w-0 divide-y divide-border border-y border-border">
            {rows.slice(0, shown).map((act, index) => (
              <Act act={act} key={act.id || index} sessionId={sessionId} />
            ))}
          </ol>
        ) : null}
        {rows.length > shown ? (
          <Button
            className="justify-self-start"
            onClick={() => setShown((count) => count + PAGE)}
            size="sm"
            type="button"
            variant="outline"
          >
            {t`Show earlier ones`}
          </Button>
        ) : total > rows.length ? (
          <p className="text-xs text-muted-foreground">
            {plural(total - rows.length, {
              one: '# earlier one is in the exported conversation.',
              other: '# earlier ones are in the exported conversation.',
            })}
          </p>
        ) : null}
      </section>
    </div>
  );
}

const ICONS = {
  watched: EyeIcon,
  stopped: BanIcon,
  asked: MessageCircleQuestionIcon,
  changed: PencilLineIcon,
  other: WandSparklesIcon,
  failed: CircleAlertIcon,
} satisfies Record<string, LucideIcon>;

function iconOf(act: BehaviorAct): keyof typeof ICONS {
  if (act.mode === 'watch') return 'watched';
  if (act.did.includes('deny')) return 'stopped';
  if (act.did.includes('ask') || act.did.includes('defer')) return 'asked';
  if (act.did.includes('change')) return 'changed';
  return act.did.length ? 'other' : 'failed';
}

const sameDay = (at: string) => new Date(at).toDateString() === new Date().toDateString();

function Act({ act, sessionId }: { act: BehaviorAct; sessionId: string }) {
  const { nameOf } = usePluginNames();
  const elsewhere = useLiveStore((state) =>
    act.session_id && act.session_id !== sessionId
      ? state.entities.sessions[act.session_id]?.title || t`a subagent`
      : '',
  );
  const Icon = ICONS[iconOf(act)];
  const failed = Boolean(act.failure);
  const values = changedValues(act);
  const answer = actAnswer(act);
  const at = act.started_at;
  return (
    <li className="flex min-w-0 items-start gap-2.5 py-2.5" data-slot="behavior-act">
      <Icon
        aria-hidden="true"
        className={cn('mt-0.5 size-4 shrink-0', failed ? 'text-warning' : 'text-muted-foreground')}
      />
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 font-medium break-words">
            {behaviorSource({ hook: act.hook_id, title: act.title, plugin: act.plugin }, nameOf)}
          </span>
          {at ? (
            <time
              className="shrink-0 text-xs text-muted-foreground tabular-nums"
              data-hint={formatDateTime(at)}
              dateTime={at}
            >
              {sameDay(at) ? formatClockTime(at) : formatDateTime(at)}
            </time>
          ) : null}
        </div>
        {actSentences(act).map((sentence) => (
          <p className="break-words" key={sentence}>
            {sentence}
          </p>
        ))}
        {failed ? <p className="break-words text-warning">{failureText(act.failure)}</p> : null}
        {!failed && act.message ? (
          <blockquote className="line-clamp-6 border-l-2 border-border pl-2.5 break-words whitespace-pre-wrap text-muted-foreground">
            {act.message}
          </blockquote>
        ) : null}
        {answer ? <p className="break-words">{answer}</p> : null}
        {elsewhere ? (
          <p className="text-xs break-words text-muted-foreground">{t`In ${elsewhere}`}</p>
        ) : null}
        {values.length ? (
          <TechnicalDetails title={t`Before and after`}>
            <Values values={values} watched={act.mode === 'watch'} />
          </TechnicalDetails>
        ) : null}
        <TechnicalDetails className="text-xs" title={t`Technical details`}>
          <p className="break-words text-muted-foreground">
            {[
              act.hook_id,
              act.point,
              act.failure,
              act.failure ? act.message : '',
              formatDuration(act.duration_ms),
            ]
              .filter(Boolean)
              .join(', ')}
          </p>
        </TechnicalDetails>
      </div>
    </li>
  );
}

/** What each value was and became, one under the other: a value can be a whole file. */
function Values({
  values,
  watched,
}: {
  values: ReturnType<typeof changedValues>;
  watched: boolean;
}) {
  return (
    <dl className="grid min-w-0 gap-3">
      {values.map((value) => (
        <div className="grid min-w-0 gap-1" key={`${value.field}:${value.name}`}>
          <dt className="font-medium break-words">
            {value.name ? <span className="font-mono text-xs">{value.name}</span> : null}
            {value.name ? null : fieldText(value.field)}
          </dt>
          {value.before === undefined ? null : (
            <Value label={t`Before`} text={value.before} tone="border-destructive/50" />
          )}
          {value.after === undefined ? null : (
            <Value
              label={watched ? t`It would have been` : t`After`}
              text={value.after}
              tone="border-success/60"
            />
          )}
        </div>
      ))}
    </dl>
  );
}

function Value({ label, text, tone }: { label: string; text: string; tone: string }) {
  return (
    <dd className={cn('min-w-0 border-l-2 pl-2.5', tone)}>
      <span className="block text-xs text-muted-foreground">{label}</span>
      <pre className="max-h-64 min-w-0 overflow-auto font-mono text-xs break-words whitespace-pre-wrap">
        {text}
      </pre>
    </dd>
  );
}
