import { memo, useEffect, useState, type Ref } from 'react';
import type { CodeLanguage } from '@clio/view-kit/react/code-language';
import { FileCode2Icon, NotebookTextIcon } from 'lucide-react';
import { CodeBlock } from '@clio/view-kit/react/code-block';
import { ScrollArea } from '@clio/view-kit/react/scroll-area';
import { DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE } from '@clio/view-kit/a2ui/document-markdown';
import type { NotebookCell, NotebookOutput, NotebookRead } from '@/lib/notebook';
import { cn } from '@clio/view-kit/react/cn';
import { ContentMarkdown } from './content-markdown';
import { StateView, type StateAction } from '@clio/view-kit/react/state-view';
import { t, ph } from '@lingui/core/macro';

/** The code viewer's type: 11.5 px mono at 1.65. */
const MONO = 'font-mono text-label leading-[1.65]';

/** Long terminal output scrolls inside its block, as Jupyter's does. */
const TEXT_BLOCK = cn(
  MONO,
  'm-0 max-h-96 overflow-auto px-3 py-1.5 whitespace-pre-wrap [overflow-wrap:anywhere]',
);

/**
 * A notebook read as cells: Markdown rendered, code highlighted under its run count,
 * and each cell's outputs beneath it. Read-only; Source keeps the file's JSON.
 */
export function NotebookView({
  read,
  name,
  readingRef,
  onShowSource,
}: {
  read: NotebookRead;
  name: string;
  readingRef?: Ref<HTMLDivElement>;
  /** The states' way out: switches the frame to Source, which the narrow bar folds into ⋯. */
  onShowSource?: () => void;
}) {
  const showSource = onShowSource
    ? { label: t`Show source`, icon: <FileCode2Icon />, onClick: onShowSource }
    : undefined;
  if (!read.ok)
    return (
      <StateView
        action={showSource}
        detail={read.reason}
        kind="error"
        size="viewer"
        title={t`Couldn't read it`}
      />
    );
  return (
    <NotebookCells
      cells={read.notebook.cells}
      language={read.notebook.language}
      name={name}
      readingRef={readingRef}
      showSource={showSource}
    />
  );
}

/** Cells mounted in the first commit; the rest follow in idle-time chunks of this size. */
const CELL_CHUNK = 40;

function NotebookCells({
  cells,
  language,
  name,
  readingRef,
  showSource,
}: {
  cells: NotebookCell[];
  language: CodeLanguage;
  name: string;
  readingRef?: Ref<HTMLDivElement>;
  showSource?: StateAction;
}) {
  // A long notebook mounts in chunks, so opening it paints the first screen without
  // one long task for every highlighted cell; all cells are mounted moments later.
  const [mounted, setMounted] = useState({ cells, count: CELL_CHUNK });
  const count = mounted.cells === cells ? mounted.count : CELL_CHUNK;
  if (mounted.cells !== cells) setMounted({ cells, count: CELL_CHUNK });
  useEffect(() => {
    if (count >= cells.length) return;
    const next = () => setMounted({ cells, count: count + CELL_CHUNK });
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(next, { timeout: 200 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(next, 16);
    return () => window.clearTimeout(id);
  }, [cells, count]);
  if (!cells.length)
    return (
      <StateView
        action={showSource}
        icon={NotebookTextIcon}
        kind="empty"
        size="viewer"
        title={t`This notebook has no cells`}
      />
    );
  return (
    <ScrollArea
      className="h-full min-w-0"
      viewportProps={{ className: '[&>div]:!block [&>div]:min-w-0 [&>div]:w-full' }}
    >
      <div className="contents" ref={readingRef}>
        <ol
          aria-label={t`Cells of ${name}`}
          className="mx-auto flex w-full max-w-[110ch] min-w-0 list-none flex-col gap-3 px-4 py-4 @max-[36rem]/viewer:px-3"
        >
          {cells.slice(0, count).map((cell, index) => (
            <NotebookCellView
              cell={cell}
              // Cells have no stable identity before nbformat 4.5; their order is the file's.
              key={index}
              language={language}
              number={index + 1}
            />
          ))}
        </ol>
      </div>
    </ScrollArea>
  );
}

const NotebookCellView = memo(function NotebookCellView({
  cell,
  number,
  language,
}: {
  cell: NotebookCell;
  number: number;
  language: CodeLanguage;
}) {
  const code = cell.kind === 'code';
  const runCount = cell.kind === 'code' ? cell.count : null;
  const label = !code
    ? cell.kind === 'markdown'
      ? t`Cell ${number}, text`
      : t`Cell ${number}, raw`
    : runCount === null
      ? t`Cell ${number}, code, not run`
      : t`Cell ${number}, code, run ${runCount}`;
  return (
    <li
      aria-label={label}
      className="grid min-w-0 grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2 [content-visibility:auto] [contain-intrinsic-size:auto_6rem] @max-[36rem]/viewer:grid-cols-1"
      data-cell-kind={cell.kind}
    >
      {/* Jupyter's prompt column: the run count, faint and right-aligned. */}
      <span
        aria-hidden="true"
        className={cn(
          MONO,
          'pt-[7px] text-right text-faint tabular-nums select-none @max-[36rem]/viewer:pt-0 @max-[36rem]/viewer:pb-0.5 @max-[36rem]/viewer:text-left',
          !code && '@max-[36rem]/viewer:hidden',
        )}
      >
        {code ? `[${cell.count ?? ' '}]` : ''}
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        {cell.kind === 'markdown' ? (
          <ContentMarkdown className={cn(DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE)}>
            {cell.source}
          </ContentMarkdown>
        ) : cell.kind === 'raw' ? (
          cell.source ? (
            <pre className={cn(TEXT_BLOCK, 'rounded-md border text-muted-foreground')}>
              {cell.source}
            </pre>
          ) : null
        ) : (
          <>
            <CodeBlock
              aria-label={t`Code of cell ${number}`}
              code={cell.source || ' '}
              language={language}
              className={cn(
                'bg-muted/40 [&_pre]:!bg-transparent [&_pre]:px-3 [&_pre]:py-1.5 [&_pre]:w-max [&_pre]:min-w-full [&_pre]:whitespace-pre [&_pre]:[overflow-wrap:normal]',
                '[&_:is(pre,code)]:!text-label [&_pre]:leading-[1.65]',
              )}
            />
            {cell.outputs.map((output, index) => (
              <NotebookOutputView key={index} output={output} />
            ))}
          </>
        )}
      </div>
    </li>
  );
});

function NotebookOutputView({ output }: { output: NotebookOutput }) {
  switch (output.kind) {
    case 'stream':
      return output.stream === 'stderr' ? (
        <div
          aria-label={t`Standard error`}
          className="relative rounded-md bg-[color:color-mix(in_oklab,var(--warning)_9%,transparent)]"
          role="group"
        >
          <span className="absolute top-1 right-2 text-[0.65625rem] text-muted-foreground">
            {/* i18n-ignore: the output stream's name */}
            stderr
          </span>
          <pre className={cn(TEXT_BLOCK, 'pr-14')}>{output.text}</pre>
        </div>
      ) : (
        <pre className={TEXT_BLOCK}>{output.text}</pre>
      );
    case 'text':
      // A result's repr is laid out in columns (a DataFrame); it scrolls rather than wraps.
      return (
        <pre className={cn(MONO, 'm-0 max-h-96 overflow-auto px-3 py-1.5 whitespace-pre')}>
          {output.text}
        </pre>
      );
    case 'html':
      return (
        <div
          className={cn(
            // The cell's gap stops here: the result table sits flush under its code cell.
            '-mt-1.5 min-w-0 overflow-x-auto pb-1 [&_table]:text-meta [&_table]:tabular-nums',
            // One hairline around the result table, flush with the code cell above it.
            '[&_[data-streamdown=table-wrapper]]:!my-0 [&_[data-streamdown=table-wrapper]]:!rounded-none [&_[data-streamdown=table-wrapper]]:!border-0 [&_[data-streamdown=table-wrapper]]:!bg-transparent [&_[data-streamdown=table-wrapper]]:!p-0',
          )}
        >
          {/* Streamdown sanitizes raw HTML: scripts, styles and handlers are dropped. The
              frame bar owns copy and download, so an output table has no toolbar of its own. */}
          <ContentMarkdown
            className={cn(DOCUMENT_MARKDOWN_CLASS_NAME, 'text-menu')}
            controls={{ table: false }}
          >
            {htmlBlock(output.html)}
          </ContentMarkdown>
        </div>
      );
    case 'markdown':
      return (
        <div className="min-w-0 px-3 py-1">
          <ContentMarkdown
            className={cn(DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE)}
            controls={{ table: false }}
          >
            {output.markdown}
          </ContentMarkdown>
        </div>
      );
    case 'image':
      return (
        <div className="min-w-0 px-3 py-1">
          <img alt={output.alt} className="h-auto max-w-full" decoding="async" src={output.src} />
        </div>
      );
    case 'error':
      return (
        <div
          aria-label={t`Error: ${ph({ name: output.name })}`}
          className="min-w-0 rounded-md border border-destructive/35 bg-destructive/5"
          role="group"
        >
          <p className={cn(MONO, 'px-3 pt-1.5 [overflow-wrap:anywhere]')}>
            <span className="font-semibold text-destructive">{output.name}</span>
            {output.value ? <span className="text-foreground">: {output.value}</span> : null}
          </p>
          {output.traceback ? (
            <pre className={cn(TEXT_BLOCK, 'text-muted-foreground')}>{output.traceback}</pre>
          ) : (
            <div className="h-1.5" />
          )}
        </div>
      );
  }
}

/**
 * HTML output as one Markdown HTML block: indentation would otherwise turn nested
 * lines into code, and a blank line would end the block early.
 */
function htmlBlock(html: string): string {
  if (/<pre\b/iu.test(html)) return html.replace(/\n\s*\n/gu, '\n');
  return html
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}
