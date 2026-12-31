import type { TurnTimelineCall, TurnTimelineTurn } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatNumber } from '@clio/view-kit/react/locale-format';
import { useConnectionSettings } from '@/providers/connection-provider';
import { PluginWindow } from './plugin-window';
import { StateView } from '@clio/view-kit/react/state-view';
import { plural, t } from '@lingui/core/macro';

/** Steps shown at first, and with each "Show more". */
const PAGE = 40;

const time = (seconds: number): string => formatDuration(seconds * 1000, 'short');
const percent = (part: number, whole: number): string =>
  whole > 0 ? `${formatNumber((part / whole) * 100, 0)}%` : '';
const at = (seconds: number): string => {
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
};

/** Where the time of one finished turn went, in a window. */
export function TurnTimelineWindow({
  sessionId,
  messageId,
  open,
  onOpenChange,
}: {
  sessionId: string;
  /** The answer the turn ended with. */
  messageId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <PluginWindow
      description={t`From your message to the end of the answer.`}
      onOpenChange={onOpenChange}
      open={open}
      title={t`Where the time went`}
    >
      {open ? <TurnTimeline messageId={messageId} sessionId={sessionId} /> : null}
    </PluginWindow>
  );
}

export function TurnTimeline({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const read = useQuery({
    queryKey: ['turn-timeline', connectionScope(settings), sessionId, messageId],
    queryFn: ({ signal }) => repository.sessionTimeline(sessionId, signal),
  });
  if (read.isPending) return <StateView kind="loading" size="row" title={t`Adding it up…`} />;
  if (read.isError) {
    return (
      <StateView
        action={{ label: t`Try again`, onClick: () => void read.refetch() }}
        detail={read.error.message}
        kind="error"
        title={t`The times could not be read`}
      />
    );
  }
  const turn = read.data.turns.find(({ message_id: id }) => id === messageId);
  return turn ? (
    <Turn turn={turn} />
  ) : (
    <StateView kind="empty" title={t`No times were recorded for this answer`} />
  );
}

const CELL = 'px-2 py-1.5 align-top first:pl-0 last:pr-0';
const NUMBER = `${CELL} text-right whitespace-nowrap tabular-nums`;

function Turn({ turn }: { turn: TurnTimelineTurn }) {
  const [shown, setShown] = useState(PAGE);
  const { summary, steps } = turn;
  const whole = summary.elapsed_s;
  const parts = [
    { name: t`The model`, seconds: summary.model_s },
    { name: t`Tools`, seconds: summary.tools_s },
    { name: t`Other agents`, seconds: summary.agents_s },
    { name: t`Waiting for you`, seconds: summary.person_s },
    { name: t`Everything else`, seconds: summary.other_s },
  ].filter(({ seconds }) => seconds > 0);
  const { repeated_arguments: repeated, called_again: again } = summary;
  return (
    <div className="grid min-w-0 gap-5 text-menu" data-slot="turn-timeline">
      <section aria-label={t`In all`} className="grid min-w-0 gap-1.5">
        <table className="w-full max-w-md border-collapse">
          <thead className="sr-only">
            <tr>
              <th>{t`What`}</th>
              <th>{t`Time`}</th>
              <th>{t`Share`}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {parts.map(({ name, seconds }) => (
              <tr key={name}>
                <th className={`${CELL} text-left font-normal`} scope="row">
                  {name}
                </th>
                <td className={NUMBER}>{time(seconds)}</td>
                <td className={`${NUMBER} text-muted-foreground`}>{percent(seconds, whole)}</td>
              </tr>
            ))}
            <tr className="font-medium">
              <th className={`${CELL} text-left`} scope="row">
                {t`In all`}
              </th>
              <td className={NUMBER}>{time(whole)}</td>
              <td />
            </tr>
          </tbody>
        </table>
        <p className="text-muted-foreground">
          {[
            plural(summary.steps, { one: '# step', other: '# steps' }),
            plural(summary.tool_calls, { one: '# tool call', other: '# tool calls' }),
            ...(summary.output_tokens
              ? [t`${formatNumber(summary.output_tokens)} tokens written`]
              : []),
          ].join(', ')}
        </p>
        {summary.model_time === 'recorded' ? null : (
          <p className="text-muted-foreground">
            {t`The model's time is what was left between the steps: ${vocab.agent} did not record it for each.`}
          </p>
        )}
      </section>

      {repeated.length || again.length ? (
        <section aria-labelledby="written-twice" className="grid min-w-0 gap-1.5">
          <h2 className="font-medium text-foreground" id="written-twice">
            {t`Done twice`}
          </h2>
          <ul className="grid gap-1.5">
            {repeated.map((row) => (
              <li className="break-words" key={`w:${row.call_id}`}>
                {t`At ${at(row.at_s)} the model wrote ${formatNumber(row.chars)} characters for ${row.tool}, ${formatNumber(row.share * 100, 0)}% of them the same as at ${at(row.repeats_at_s)}. That step took ${time(row.step_model_s)}.`}
              </li>
            ))}
            {again.map((row) => (
              <li className="break-words" key={`a:${row.call_id}`}>
                {t`At ${at(row.at_s)} it called ${row.tool} again with almost the same input, ${time(row.after_s)} after the first.`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {steps.length ? (
        <section aria-labelledby="timeline-steps" className="grid min-w-0 gap-1.5">
          <h2 className="font-medium text-foreground" id="timeline-steps">
            {t`Step by step`}
          </h2>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className={`${CELL} font-normal`}>{t`At`}</th>
                <th className={`${NUMBER} font-normal`}>{t`Model`}</th>
                <th className={`${NUMBER} font-normal max-sm:hidden`}>{t`Characters written`}</th>
                <th className={`${CELL} w-full font-normal`}>{t`Then`}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {steps.slice(0, shown).map((step, index) => (
                <tr key={index}>
                  <td className={`${CELL} whitespace-nowrap tabular-nums`}>{at(step.at_s)}</td>
                  <td className={NUMBER}>{time(step.model_s)}</td>
                  <td className={`${NUMBER} max-sm:hidden`}>{formatNumber(step.output_chars)}</td>
                  <td className={`${CELL} min-w-0`}>
                    {step.calls.length ? (
                      <ul className="grid gap-1">
                        {step.calls.map((call) => (
                          <Call call={call} key={call.call_id} />
                        ))}
                      </ul>
                    ) : (
                      <span className="text-muted-foreground">{t`Wrote text`}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {steps.length > shown ? (
            <Button
              className="justify-self-start"
              onClick={() => setShown((count) => count + PAGE)}
              size="sm"
              type="button"
              variant="outline"
            >
              {plural(steps.length - shown, {
                one: 'Show # more step',
                other: 'Show # more steps',
              })}
            </Button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function Call({ call }: { call: TurnTimelineCall }) {
  return (
    <li className={call.parent_call_id ? 'min-w-0 pl-4' : 'min-w-0'}>
      <span className="font-mono text-xs [overflow-wrap:anywhere]">{call.tool}</span>{' '}
      {call.label ? (
        <span className="[overflow-wrap:anywhere] text-muted-foreground">{call.label}</span>
      ) : null}{' '}
      <span className="whitespace-nowrap tabular-nums">{time(call.run_s)}</span>
      {call.waited_s > 0 ? (
        <span className="block text-xs text-muted-foreground">
          {t`Waited ${time(call.waited_s)} for you`}
        </span>
      ) : null}
      {call.state === 'failed' ? (
        <span className="block text-xs text-destructive">{t`Failed`}</span>
      ) : call.state === 'running' ? (
        <span className="block text-xs text-muted-foreground">{t`Still running`}</span>
      ) : null}
    </li>
  );
}
