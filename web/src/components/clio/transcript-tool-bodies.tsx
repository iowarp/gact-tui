import type { ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import { Terminal, TerminalContent } from '@/components/ai-elements/terminal';
import { PanelRightIcon, WrapTextIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { TokenSpan } from '@clio/view-kit/react/code-block';
import { languageForPath } from '@clio/view-kit/react/code-language';
import { cn } from '@clio/view-kit/react/cn';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { PresentationLink } from './presentation-link';
import { useHighlightedTokens } from './source-highlight';
import { CopyAction } from './tool-compact-row';
import { shellOutputText } from './tool-result-shared';
import { plural, ph, t } from '@lingui/core/macro';

const MONO = 'font-mono text-label leading-4.5';
const BAR =
  'flex h-[30px] min-w-0 items-center gap-2 border-b border-border pl-2.5 pr-1 text-label';

interface DiffLine {
  kind: 'context' | 'added' | 'removed' | 'hunk';
  number?: number;
  text: string;
}

/** Number a unified diff the way the file reads: new numbers, removed lines keep their old one. */
function numberedDiff(text: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  for (const raw of text.split('\n')) {
    if (raw.startsWith('--- ') || raw.startsWith('+++ ') || raw.startsWith('\\')) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(raw);
    if (hunk) {
      if (lines.length) lines.push({ kind: 'hunk', text: '⋯' });
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (raw.startsWith('+')) lines.push({ kind: 'added', number: newLine++, text: raw.slice(1) });
    else if (raw.startsWith('-'))
      lines.push({ kind: 'removed', number: oldLine++, text: raw.slice(1) });
    else if (raw || lines.length) {
      lines.push({
        kind: 'context',
        number: newLine++,
        text: raw.startsWith(' ') ? raw.slice(1) : raw,
      });
      oldLine++;
    }
  }
  while (lines.at(-1)?.kind === 'context' && !lines.at(-1)?.text) lines.pop();
  return lines;
}

/**
 * Syntax tokens for each diff line: the new side (context and additions) and the old side
 * (context and removals) are each tokenized whole, so strings and docstrings colour as in
 * the file.
 */
function useDiffTokens(lines: DiffLine[], path: string) {
  const language = languageForPath(path);
  const sides = useMemo(() => {
    const after: string[] = [];
    const before: string[] = [];
    const at = lines.map((line) => {
      if (line.kind === 'hunk') return undefined;
      const side = line.kind === 'removed' ? before : after;
      side.push(line.text);
      if (line.kind === 'context') before.push(line.text);
      return { removed: line.kind === 'removed', index: side.length - 1 };
    });
    return {
      at,
      after: after.join('\n'),
      // Only a change with removals needs its old side coloured.
      before: lines.some((line) => line.kind === 'removed') ? before.join('\n') : '',
    };
  }, [lines]);
  const after = useHighlightedTokens(sides.after, language);
  const before = useHighlightedTokens(sides.before, language);
  return (index: number) => {
    const place = sides.at[index];
    if (!place) return undefined;
    return (place.removed ? before : after)?.[place.index];
  };
}

/** A file change in the transcript: path breadcrumb, counts, then numbered lines. */
export function TranscriptDiffBody({
  block,
  subject,
  onOpen,
}: {
  block: ToolPresentationBlock;
  subject?: ToolPresentationBlock;
  /** Opens the changed file when no declared link names it. */
  onOpen?: () => void;
}) {
  const text = block.text ?? '';
  const lines = useMemo(() => numberedDiff(text), [text]);
  const path = block.path || subject?.uri || subject?.label || '';
  // An absolute path names only its folder and file, as a workspace-relative one would.
  const all = path.split(/[\\/]/u).filter(Boolean);
  const segments = /^(?:[a-z]:[\\/]|[\\/])/iu.test(path) ? all.slice(-2) : all;
  const added = lines.filter((line) => line.kind === 'added').length;
  const removed = lines.filter((line) => line.kind === 'removed').length;
  const tokensAt = useDiffTokens(lines, path);
  const [wrap, setWrap] = useState(true);
  return (
    <div data-slot="transcript-diff" className="min-w-0">
      <div className={cn(BAR, 'pl-3.5 text-xs')}>
        <span
          className="flex min-w-0 items-center gap-1 truncate text-muted-foreground"
          data-hint={path}
        >
          {segments.map((segment, index) => (
            <span key={`${segment}-${index}`} className="flex min-w-0 items-center gap-1">
              {index ? <span aria-hidden="true">›</span> : null}
              <span
                className={cn(
                  'truncate',
                  index === segments.length - 1 && 'font-medium text-foreground',
                )}
              >
                {segment}
              </span>
            </span>
          ))}
        </span>
        <span className="shrink-0 text-muted-foreground">
          <span className="sr-only">
            {t`${plural(added, { one: '# line added', other: '# lines added' })}, ${removed} removed`}
          </span>
          <span aria-hidden="true">{`+${added} −${removed}`}</span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <NamedTooltip label={wrap ? t`Stop wrapping long lines` : t`Wrap long lines`}>
            <Button
              aria-label={t`Wrap long lines`}
              aria-pressed={wrap}
              className={cn(
                'size-[22px] rounded-[5px] p-0 text-muted-foreground hover:bg-hover hover:text-foreground [&_svg]:size-[13px]',
                wrap && 'bg-hover text-foreground',
              )}
              onClick={() => setWrap((value) => !value)}
              variant="ghost"
            >
              <WrapTextIcon aria-hidden="true" className="size-[13px]" />
            </Button>
          </NamedTooltip>
          <CopyAction value={text} label={t`Copy diff`} />
          {subject?.type === 'link' && subject.target && subject.target !== 'url' ? (
            <span className="grid size-[22px] place-items-center">
              <PresentationLink block={subject} compact iconOnly />
            </span>
          ) : onOpen ? (
            <Button
              aria-label={t`Open ${ph({ name: segments.at(-1) ?? path })}`}
              className="size-[22px] text-muted-foreground hover:text-foreground"
              onClick={onOpen}
              size="icon-xs"
              data-hint={t`Open ${path}`}
              variant="ghost"
            >
              <PanelRightIcon aria-hidden="true" className="size-3.5" />
            </Button>
          ) : null}
        </span>
      </div>
      <div
        className={cn(
          // Positioned, or the words for a screen reader in its lines stretch the page.
          'relative max-h-80 overflow-y-auto py-1',
          wrap ? 'overflow-x-hidden' : 'overflow-x-auto',
          MONO,
        )}
        data-wrap={wrap ? 'true' : 'false'}
      >
        {/* Unwrapped, the lines take the longest line's width, so a changed line's fill runs
            under its text however far it scrolls. */}
        <div className={cn(!wrap && 'w-max min-w-full')} role="table" aria-label={t`Changes`}>
          {lines.map((line, index) => {
            const tokens = tokensAt(index);
            return (
              <div
                key={index}
                role="row"
                data-diff-line={line.kind}
                className={cn(
                  'grid',
                  wrap
                    ? 'grid-cols-[3rem_minmax(0,1fr)]'
                    : 'grid-cols-[3rem_minmax(max-content,1fr)]',
                  line.kind === 'added' && 'bg-success/12',
                  line.kind === 'removed' && 'bg-destructive/12',
                )}
              >
                <span role="cell" className="select-none pr-3 text-right text-muted-foreground/70">
                  {line.number ?? ''}
                </span>
                <span
                  role="cell"
                  className={cn(
                    'pr-3 text-foreground/90',
                    wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre',
                  )}
                >
                  {line.kind === 'added' ? (
                    <span className="sr-only">{t`Added:`} </span>
                  ) : line.kind === 'removed' ? (
                    <span className="sr-only">{t`Removed:`} </span>
                  ) : null}
                  {line.kind === 'hunk' ? (
                    <span className="text-muted-foreground">{line.text}</span>
                  ) : tokens ? (
                    tokens.map((token, position) => (
                      // oxlint-disable-next-line react/no-array-index-key -- tokens are positional.
                      <TokenSpan key={position} token={token} />
                    ))
                  ) : (
                    line.text
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function inputText(tool: ToolInvocation, key: string): string | undefined {
  const input = tool.input as Record<string, unknown> | undefined;
  const value = input?.[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** A command in the transcript: the command with where it ran, then its output. */
export function TranscriptTerminalBody({
  tool,
  block,
  live,
  hydrating = false,
  failure,
  failed = true,
  stopped = false,
}: {
  tool: ToolInvocation;
  block: ToolPresentationBlock;
  live: boolean;
  /** True while the full tool body is still being hydrated from the backend. */
  hydrating?: boolean;
  /** Why the command failed, when its output does not already say. */
  failure?: string;
  /** A stopped command's reason reads muted, not as a failure. */
  failed?: boolean;
  /** The command was stopped: its outcome reads like every other stopped call's. */
  stopped?: boolean;
}) {
  const command = block.command || inputText(tool, 'command') || '';
  const where = [inputText(tool, 'host'), inputText(tool, 'cwd')].filter(Boolean).join(' ');
  const output = block.text?.trim()
    ? block.text
    : (tool.output_stream ?? shellOutputText(tool.output)?.combined ?? '');
  return (
    <div data-slot="transcript-terminal" className="min-w-0">
      {command ? (
        <>
          <div className={BAR}>
            <span className="text-xs font-medium text-foreground">{t`Command`}</span>
            {where ? (
              <span
                className="ml-auto truncate font-mono text-muted-foreground"
                data-hint={t`Ran on`}
              >
                {where}
              </span>
            ) : null}
            <span className={cn('flex shrink-0 items-center', !where && 'ml-auto')}>
              <CopyAction value={command} label={t`Copy command`} />
            </span>
          </div>
          {/* Bounded like the output, so a long script never pushes its result out of view. */}
          <pre className={cn('max-h-60 overflow-auto border-b border-border px-3 py-1.5', MONO)}>
            <span aria-hidden="true" className="mr-2 text-muted-foreground">
              $
            </span>
            {command}
          </pre>
        </>
      ) : null}
      <div className={BAR}>
        <span className="text-xs font-medium text-foreground">{t`Output`}</span>
        {live ? <span className="text-muted-foreground">{t`live`}</span> : null}
      </div>
      {output ? (
        <Terminal
          output={output}
          autoScroll={live}
          isStreaming={live}
          className="rounded-none border-0 bg-transparent text-foreground/90"
        >
          <TerminalContent className={cn('max-h-60 border-0 bg-transparent px-3 py-1.5', MONO)} />
        </Terminal>
      ) : (
        <p className="px-3 py-1.5 text-label text-muted-foreground">
          {hydrating ? t`Loading output…` : live ? t`Waiting for output` : t`No output`}
        </p>
      )}
      {failure && !failed && stopped ? (
        <div className="border-t border-border px-3 py-1.5 text-label [overflow-wrap:anywhere]">
          <p className="text-xs font-medium text-muted-foreground">{t`Stopped`}</p>
          <p className="whitespace-pre-wrap text-foreground">
            {failure.length > 1200 ? `${failure.slice(0, 1200)}…` : failure}
          </p>
        </div>
      ) : failure ? (
        <p
          role={failed ? 'alert' : undefined}
          className={cn(
            'whitespace-pre-wrap border-t border-border px-3 py-1.5 text-label [overflow-wrap:anywhere]',
            failed ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {failure.length > 1200 ? `${failure.slice(0, 1200)}…` : failure}
        </p>
      ) : null}
    </div>
  );
}
