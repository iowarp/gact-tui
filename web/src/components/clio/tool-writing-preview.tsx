import type { ToolInvocation, ToolWriting, ToolWritingField } from '@clio/core/v3';
import { useReducedMotionConfig } from 'motion/react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GrammarState, ThemedToken } from 'shiki';
import { tokenizeLines, TokenSpan } from '@/components/ai-elements/code-block';
import { Button } from '@/components/ui/button';
import type { CodeLanguage } from '@/lib/code-language';
import { cn } from '@/lib/utils';
import { argumentLabel } from './tool-call-details-model';
import { argumentLanguage, indentPartialJson, isPlain, writtenField } from './tool-writing-model';
import { formatToolElapsed, useToolTiming } from './use-tool-duration';
import { operationInput } from './tool-operation-data';
import { plural, t } from '@lingui/core/macro';

/** Lines kept on the page; the ones before them are in the finished call. */
const SHOWN_LINES = 1_500;
/** With reduced motion the text moves once in this time instead of as it comes. Unit: ms. */
const CALM_MS = 1_000;

/** `value` as it comes, or at a calm interval; the last one is never left out. */
function useCalm<T>(value: T, calm: boolean): T {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  useEffect(() => {
    if (!calm) return;
    const timer = window.setInterval(() => setShown(latest.current), CALM_MS);
    return () => window.clearInterval(timer);
  }, [calm]);
  return calm ? shown : value;
}

/**
 * The tokens of the lines that are finished. Each line is read once, from the grammar state
 * after the one before it, so a long file costs no more at its end than at its start.
 */
function useLineTokens(lines: readonly string[], language: CodeLanguage): ThemedToken[][] {
  const [tokens, setTokens] = useState<ThemedToken[][]>([]);
  const read = useRef<{ lines: number; busy: boolean; state?: GrammarState }>({
    lines: 0,
    busy: false,
  });
  const [, setRound] = useState(0);
  const finished = Math.max(0, lines.length - 1);
  useEffect(() => {
    const progress = read.current;
    if (progress.busy || isPlain(language) || finished <= progress.lines) return;
    progress.busy = true;
    void tokenizeLines(
      lines.slice(0, finished),
      language,
      (chunks) => {
        progress.state = chunks.at(-1)?.state;
        progress.lines = finished;
        setTokens((known) => {
          const next = known.slice(0, chunks[0]!.start);
          for (const chunk of chunks) next.push(...chunk.tokens);
          return next;
        });
      },
      { cancelled: false },
      progress.lines,
      progress.state,
    ).finally(() => {
      progress.busy = false;
      setRound((round) => round + 1); // more lines may have been finished meanwhile
    });
  });
  return tokens;
}

const WrittenLine = memo(function WrittenLine({
  number,
  text,
  tokens,
  wrap,
}: {
  number: number;
  text: string;
  tokens?: ThemedToken[];
  wrap: boolean;
}) {
  return (
    <div className="flex">
      <span
        aria-hidden="true"
        className="mr-4 w-8 shrink-0 text-right text-muted-foreground/50 select-none"
      >
        {number}
      </span>
      <span
        className={wrap ? 'min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre'}
      >
        {tokens?.length
          ? // oxlint-disable-next-line react/no-array-index-key -- tokens are positional.
            tokens.map((token, index) => <TokenSpan key={index} token={token} />)
          : text || '\n'}
      </span>
    </div>
  );
});

/** The text as it grows. It follows the end until the reader scrolls up, and again at the end. */
function GrowingText({
  text,
  language,
  live,
  firstLine,
}: {
  text: string;
  language: CodeLanguage;
  live: boolean;
  firstLine: number;
}) {
  const lines = useMemo(() => text.split('\n'), [text]);
  const tokens = useLineTokens(lines, language);
  const viewport = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const wrap = isPlain(language) || language === 'json' || language === 'markdown';
  useLayoutEffect(() => {
    const node = viewport.current;
    if (node && following) node.scrollTop = node.scrollHeight;
  }, [text, following]);
  const from = Math.max(0, lines.length - SHOWN_LINES);
  return (
    <div className="relative">
      <div
        ref={viewport}
        role="region"
        aria-label={t`What the agent is writing`}
        // The reader scrolls it with the keyboard too.
        tabIndex={0}
        className="max-h-[12.5rem] overflow-auto overscroll-contain px-2.5 py-2 font-mono text-xs leading-5 outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        data-slot="tool-writing-text"
        data-following={following}
        onScroll={(event) => {
          const node = event.currentTarget;
          setFollowing(node.scrollHeight - node.scrollTop - node.clientHeight < 8);
        }}
      >
        {from > 0 ? (
          <p className="pb-1 font-sans text-muted-foreground">
            {plural(from, {
              one: '# earlier line is in the finished call',
              other: '# earlier lines are in the finished call',
            })}
          </p>
        ) : null}
        <div className={wrap ? undefined : 'w-max min-w-full'}>
          {lines.slice(from).map((line, index) => (
            <WrittenLine
              // oxlint-disable-next-line react/no-array-index-key -- a line keeps its place.
              key={from + index}
              number={firstLine + from + index}
              text={line}
              tokens={tokens[from + index]}
              wrap={wrap}
            />
          ))}
        </div>
      </div>
      {live && !following ? (
        <Button
          className="absolute right-2 bottom-2 h-6 px-2 text-xs"
          onClick={() => setFollowing(true)}
          size="sm"
          variant="secondary"
        >
          {t`Follow the end`}
        </Button>
      ) : null}
    </div>
  );
}

function extent(field: ToolWritingField, lines: number): string {
  return lines > 1
    ? plural(lines, { one: '# line', other: '# lines' })
    : plural(field.length, { one: '# character', other: '# characters' });
}

/** How far the writing is, in words, for a row whose preview is closed. */
export function writingExtent(tool: ToolInvocation): string | undefined {
  const field = writtenField(tool);
  return field && field.length > 0 ? extent(field, field.lines) : undefined;
}

function stateText(writing: ToolWriting, live: boolean): string {
  if (writing.state === 'written' && live) return t`Written, not started yet`;
  if (live) return t({ message: 'Writing', context: 'the agent types what it gives a tool' });
  if (writing.reason === 'output_limit') return t`Cut off at the model’s output limit; not run`;
  if (writing.reason === 'failed') return t`The reply failed; not run`;
  return t`Stopped; not run`;
}

/**
 * What the agent is giving a tool, while it writes it: the main content of the request in the
 * frame the finished one has, with what it is, how long it is and where the writing stands.
 */
export function ToolWritingPreview({ tool, live }: { tool: ToolInvocation; live: boolean }) {
  const reduced = Boolean(useReducedMotionConfig());
  const writing = tool.writing!;
  const field = useCalm(writtenField(tool), reduced && live);
  const timing = useToolTiming(tool);
  const elapsed = formatToolElapsed(timing, live);
  const text = field?.text ?? '';
  const json = field?.form === 'json';
  const shown = useMemo(() => (json ? indentPartialJson(text) : text), [json, text]);
  if (!field) return null;
  const member = field.path.length > 1;
  const before = member
    ? writing.fields.filter(
        (row) =>
          row.done &&
          row.path.length > 1 &&
          row.path[0] === field.path[0] &&
          row.path[1] !== field.path[1],
      )
    : [];
  const input = operationInput(tool);
  const language = json ? ('json' as CodeLanguage) : argumentLanguage(tool, field.path, input);
  const lines = json ? shown.split('\n').length : field.lines;
  return (
    <div className="min-w-0" data-slot="tool-writing">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 border-b border-border/60 px-2.5 py-1 text-label text-muted-foreground">
        <span className={cn('min-w-0 truncate text-foreground', member && 'font-mono')}>
          {member ? field.path.at(-1) : argumentLabel(field.path[0]!)}
        </span>
        <span className="shrink-0 tabular-nums" data-slot="tool-writing-extent">
          {extent(field, lines)}
        </span>
        <span className="ml-auto shrink-0" data-slot="tool-writing-state">
          {stateText(writing, live)}
          {/* The row has the time; a narrow one leaves it out. */}
          {elapsed ? <span className="ml-2 tabular-nums sm:hidden">{elapsed}</span> : null}
        </span>
        {before.length ? (
          <span className="w-full truncate" data-slot="tool-writing-before">
            {before.map((row) => `${row.path.at(-1)} (${extent(row, row.lines)})`).join(', ')}
          </span>
        ) : null}
      </div>
      {field.start > 0 ? (
        <p className="px-2.5 pt-2 text-label text-muted-foreground">
          {t`The start was written before this page was connected.`}
        </p>
      ) : null}
      <GrowingText
        // Another file is another text.
        key={field.path.join('\n')}
        text={shown}
        language={language}
        live={live}
        firstLine={Math.max(1, lines - shown.split('\n').length + (shown.endsWith('\n') ? 2 : 1))}
      />
    </div>
  );
}
