import type { PendingInteraction } from '@clio/core/v3';
import { ArrowUpRightIcon, ChevronDownIcon, MessageCircleQuestionIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { followTranscriptLink } from '@/lib/inline-question';
import { useQuestionAnswer } from './question-answer-context';
import { ph, t } from '@lingui/core/macro';

/** One compact row per question; preview, source and full-text disclosure stay separate. */
export function OpenQuestionList({
  questions,
  onNavigate,
}: {
  questions: readonly PendingInteraction[];
  onNavigate?: () => void;
}) {
  const answer = useQuestionAnswer();
  const id = useId();
  const [expanded, setExpanded] = useState<string[]>([]);
  return (
    <ul aria-label={t`Questions awaiting your answer`} className="min-w-0 space-y-1">
      {questions.map((row, index) => {
        const link = answer?.questionLink?.(row);
        const canGoTo = Boolean(
          link ||
            (answer?.goToQuestion &&
              (row.source.invocation_id || row.source.surface_id)),
        );
        const open = expanded.includes(row.id);
        const text = row.prompt ?? row.title;
        return (
          <Collapsible
            key={row.id}
            open={open}
            onOpenChange={(next) =>
              setExpanded(next ? [...expanded, row.id] : expanded.filter((key) => key !== row.id))
            }
            asChild
          >
            <li className="min-w-0 rounded-md border border-border/60">
              <div className="flex min-w-0 items-center gap-1 px-1 py-0.5">
                <Button
                  variant="ghost"
                  className="h-8 min-w-0 flex-1 justify-start gap-2 px-1.5 text-left text-xs font-normal"
                  aria-label={t`Read and answer question ${ph({ number: index + 1 })}`}
                  onClick={() => {
                    onNavigate?.();
                    answer?.openQuestion?.(row);
                  }}
                >
                  <MessageCircleQuestionIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{text}</span>
                </Button>
                {canGoTo ? (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t`Go to question ${ph({ number: index + 1 })}`}
                    data-hint={t`Go to question`}
                    onClick={() => {
                      onNavigate?.();
                      if (answer?.goToQuestion) answer.goToQuestion(row);
                      else if (link) followTranscriptLink(link);
                    }}
                  >
                    <ArrowUpRightIcon className="size-3.5" />
                  </Button>
                ) : null}
                <CollapsibleTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={
                      open
                        ? t`Collapse question ${ph({ number: index + 1 })}`
                        : t`Expand question ${ph({ number: index + 1 })}`
                    }
                    aria-controls={`${id}-${index}`}
                    data-hint={open ? t`Show less` : t`Show full question`}
                    className="group"
                  >
                    <ChevronDownIcon className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
                  </Button>
                </CollapsibleTrigger>
              </div>
              <CollapsibleContent id={`${id}-${index}`} className="px-3 pb-3">
                <p className="mb-1 text-xs text-muted-foreground">
                  {row.payload?.response_mode === 'async'
                    ? t`Answer when ready`
                    : t`Answer needed to continue`}
                </p>
                <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
                  {text}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-2 h-7 text-xs"
                  onClick={() => {
                    onNavigate?.();
                    answer?.openQuestion?.(row);
                  }}
                >
                  {t`Read and answer`}
                </Button>
              </CollapsibleContent>
            </li>
          </Collapsible>
        );
      })}
    </ul>
  );
}
