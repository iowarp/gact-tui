import { useState } from 'react';
import Ansi from 'ansi-to-react';
import { FileTextIcon } from 'lucide-react';
import { resolveAnsiComponent } from '@/components/ai-elements/terminal';
import { Button } from '@clio/view-kit/react/button';
import { Dialog, DialogTrigger } from '@clio/view-kit/react/dialog';
import { cn } from '@clio/view-kit/react/cn';
import { asRecord } from './tool-result-shared';
import { PresentationLink } from './presentation-link';
import { ResultDialogContent } from './result-dialog-content';
import { CopyAction } from './tool-compact-row';
import { plural, t, ph } from '@lingui/core/macro';

const AnsiRenderer = resolveAnsiComponent(Ansi);
const STREAM_OUTPUT_KEYS = new Set(['stdout', 'stderr', 'output', 'content', 'file_content']);
const EXIT_CODE_KEYS = new Set(['exit_code', 'exitCode', 'return_code', 'returncode']);
const OUTPUT_FOLD_THRESHOLD = 10;
const OUTPUT_HEAD_LINES = 5;
const OUTPUT_TAIL_LINES = 3;
const ANSI_CSI = `${String.fromCharCode(27)}[`;

function renderMonospaceText(text: string) {
  return text.includes(ANSI_CSI) ? <AnsiRenderer>{text}</AnsiRenderer> : text;
}

/** Framed monospace stream output (stdout/stderr/output) matching the input code section. */
function StreamOutputFrame({
  streamKey,
  text,
  isError,
}: {
  streamKey: string;
  text: string;
  isError: boolean;
}) {
  const [open, setOpen] = useState(false);
  const normalized = text.replace(/\r\n?/gu, '\n').replace(/\n$/u, '');
  const lines = normalized.split('\n');
  const folded = lines.length > OUTPUT_FOLD_THRESHOLD;
  const omitted = folded ? lines.length - OUTPUT_HEAD_LINES - OUTPUT_TAIL_LINES : 0;
  const head = folded ? lines.slice(0, OUTPUT_HEAD_LINES).join('\n') : normalized;
  const tail = folded ? lines.slice(-OUTPUT_TAIL_LINES).join('\n') : '';
  const streamCaption =
    streamKey === 'stdout' || streamKey === 'stderr' ? streamKey : undefined;

  return (
    <div
      className="min-w-0 space-y-1.5"
      data-slot={isError ? 'tool-output-stderr' : 'tool-output-stream'}
    >
      <div className="flex items-center justify-between gap-2">
        <p
          className={cn(
            'text-xs font-medium',
            isError ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {isError ? t`Error output` : t`Output`}
        </p>
        {streamCaption ? (
          <span
            className={cn(
              'font-mono text-[11px]',
              isError ? 'text-destructive/80' : 'text-muted-foreground',
            )}
            data-slot="tool-output-stream-name"
          >
            {streamCaption}
          </span>
        ) : null}
      </div>
      <div
        className={cn(
          'relative min-w-0 overflow-hidden rounded-md border text-foreground',
          isError ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-background',
        )}
      >
        <div
          className={cn(
            'absolute top-1.5 right-1.5 z-10 rounded-[5px] backdrop-blur-[2px]',
            isError ? 'bg-background/75' : 'bg-background/85',
          )}
        >
          <CopyAction value={text} label={t`Copy output`} />
        </div>
        {folded ? (
          <div className="min-w-0">
            <pre className="m-0 overflow-x-auto whitespace-pre p-2.5 pr-9 pb-1.5 font-mono text-xs leading-5 text-foreground/90">
              {renderMonospaceText(head)}
            </pre>
            <div
              className="flex items-center justify-between gap-2 border-y border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground"
              data-slot="tool-output-fold-bar"
            >
              <span className="font-mono">
                {plural(omitted, { one: '# more line', other: '# more lines' })}
              </span>
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-5 px-1.5 text-[11px] font-medium text-primary hover:text-primary/80"
                  >
                    {t`Show more`}
                  </Button>
                </DialogTrigger>
                <ResultDialogContent
                  icon={<FileTextIcon />}
                  title={isError ? t`Error output` : t`Output`}
                >
                  <pre className="m-0 overflow-x-auto whitespace-pre font-mono text-xs leading-5 text-foreground/90">
                    {renderMonospaceText(normalized)}
                  </pre>
                </ResultDialogContent>
              </Dialog>
            </div>
            <pre className="m-0 overflow-x-auto whitespace-pre p-2.5 pt-1.5 font-mono text-xs leading-5 text-foreground/90">
              {renderMonospaceText(tail)}
            </pre>
          </div>
        ) : (
          <pre className="m-0 overflow-x-auto whitespace-pre p-2.5 pr-9 font-mono text-xs leading-5 text-foreground/90">
            {renderMonospaceText(normalized)}
          </pre>
        )}
      </div>
    </div>
  );
}

function FieldsDisclosure({ value, depth }: { value: unknown; depth: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm">{t`All fields`}</summary>
      {open ? <ToolOperationValue value={value} depth={depth} /> : null}
    </details>
  );
}

/** Bounded literal data reader shared by provider, connection, search and unknown results. */
export function ToolOperationValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  const [page, setPage] = useState(0);
  const [all, setAll] = useState(false);
  const size = 12;
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') {
    const text = value === null ? 'null' : value === '' ? t`Empty text` : String(value);
    return (
      <div className="min-w-0">
        <p className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">
          {all || text.length <= 1600 ? text : `${text.slice(0, 1600)}…`}
        </p>
        {text.length > 1600 ? (
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => setAll(!all)}
            aria-expanded={all}
          >
            {all ? t`Show less` : t`Show more`}
          </Button>
        ) : null}
      </div>
    );
  }
  if (depth >= 2)
    return (
      <details onToggle={(event) => setAll(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm">
          {Array.isArray(value)
            ? plural(value.length, { one: '# item', other: '# items' })
            : plural(Object.keys(value).length, { one: '# field', other: '# fields' })}
        </summary>
        {all ? <ToolOperationValue value={value} /> : null}
      </details>
    );
  if (Array.isArray(value)) {
    const rows = value.slice(page * size, (page + 1) * size);
    const records = rows.map(asRecord);
    const keys = [...new Set(records.flatMap((row) => Object.keys(row ?? {})))].slice(0, 6);
    const hasExtraFields = records.some((row) =>
      Object.keys(row ?? {}).some((key) => !keys.includes(key)),
    );
    const tabular = records.every(Boolean) && keys.length > 0;
    return (
      <div className="min-w-0 space-y-2" data-slot="operation-data">
        {!value.length ? (
          <p className="text-sm text-muted-foreground">{t`No matches`}</p>
        ) : tabular ? (
          <div className="max-w-full overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {keys.map((key) => (
                    <th className="border-b px-2 py-2 font-medium text-muted-foreground" key={key}>
                      {key.replaceAll('_', ' ')}
                    </th>
                  ))}
                  {hasExtraFields ? (
                    <th className="border-b px-2 py-2 font-medium text-muted-foreground">
                      {t`Details`}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {records.map((row, index) => (
                  <tr key={index}>
                    {keys.map((key) => (
                      <td
                        key={key}
                        className="max-w-80 border-b px-2 py-2 align-top [overflow-wrap:anywhere]"
                      >
                        <ToolOperationValue value={row?.[key]} depth={depth + 1} />
                      </td>
                    ))}
                    {hasExtraFields ? (
                      <td className="border-b px-2 py-2 align-top">
                        <FieldsDisclosure value={row} depth={depth + 1} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="divide-y">
            {rows.map((item, index) => (
              <li className="py-2" key={index}>
                <ToolOperationValue value={item} depth={depth + 1} />
              </li>
            ))}
          </ul>
        )}
        {value.length > size ? (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span className="mr-auto">
              {t`${ph({ first: page * size + 1 })}–${ph({ last: Math.min((page + 1) * size, value.length) })} of ${ph({ total: value.length })}`}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              {t`Previous`}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={(page + 1) * size >= value.length}
              onClick={() => setPage(page + 1)}
            >
              {t`Next`}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  const row = asRecord(value)!;
  const url =
    typeof row.url === 'string' ? row.url : typeof row.uri === 'string' ? row.uri : undefined;
  const fields = Object.entries(row);
  const streamFields =
    depth === 0
      ? fields
          .filter(
            ([key, item]) =>
              STREAM_OUTPUT_KEYS.has(key) && typeof item === 'string' && item.trim().length > 0,
          )
          .sort(([a], [b]) => {
            const order = ['stdout', 'output', 'content', 'file_content', 'stderr'];
            return order.indexOf(a) - order.indexOf(b);
          })
      : [];
  const otherFields =
    depth === 0
      ? fields.filter(([key, item]) => {
          if (url && ['url', 'uri'].includes(key)) return false;
          if (STREAM_OUTPUT_KEYS.has(key) && typeof item === 'string') return false;
          // Success is already shown by the row tick; nonzero exit codes live in the failure line.
          if (EXIT_CODE_KEYS.has(key) && typeof item === 'number') return false;
          return true;
        })
      : fields.filter(([key]) => !url || !['url', 'uri'].includes(key));
  const visible = all ? otherFields : otherFields.slice(0, 12);
  return (
    <div className="min-w-0 space-y-2.5">
      {url && /^https?:\/\//iu.test(url) ? (
        <PresentationLink
          block={{
            id: 'result-url',
            type: 'link',
            target: 'url',
            uri: url,
            label:
              typeof row.title === 'string'
                ? row.title
                : typeof row.name === 'string'
                  ? row.name
                  : url,
          }}
        />
      ) : null}
      {streamFields.map(([key, item]) => (
        <StreamOutputFrame
          key={key}
          streamKey={key}
          text={String(item)}
          isError={key === 'stderr'}
        />
      ))}
      {visible.length > 0 ? (
        <div className="min-w-0 space-y-1.5">
          {depth === 0 && streamFields.length === 0 ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted-foreground">{t`Output`}</p>
            </div>
          ) : null}
          <dl className="min-w-0 space-y-2">
            {visible.map(([key, item]) => (
              <div
                className="grid min-w-0 gap-1 sm:grid-cols-[minmax(6rem,25%)_1fr] sm:gap-4"
                key={key}
              >
                <dt className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {key.replaceAll('_', ' ')}
                </dt>
                <dd className="min-w-0">
                  <ToolOperationValue value={item} depth={depth + 1} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {otherFields.length > 12 ? (
        <Button
          variant="link"
          className="h-auto p-0"
          onClick={() => setAll(!all)}
          aria-expanded={all}
        >
          {all
            ? t`Show less`
            : plural(otherFields.length, { one: 'Show all # field', other: 'Show all # fields' })}
        </Button>
      ) : null}
    </div>
  );
}
