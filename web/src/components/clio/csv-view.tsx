import { LogsIcon, MessageSquareTextIcon } from 'lucide-react';
import { useContext, useMemo, type ReactNode } from 'react';
import { cn } from '@clio/view-kit/react/cn';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import { PREVIEW_ROW_LIMIT } from '@/lib/runtime-limits';
import { parseCsvPreview } from './csv-preview';
import { FileDataGrid } from './file-data-grid';
import { FileWindowNoticeShown } from './file-window-context';
import { ph, plural, t } from '@lingui/core/macro';
import { formatNumber } from '@clio/view-kit/react/locale-format';

/** Parses a bounded CSV sample and renders it in the dense file grid. */
export function ClioCsvView({ content, title }: { content: string; title: string }) {
  const preview = useMemo(() => parseCsvPreview(content), [content]);
  const windowed = useContext(FileWindowNoticeShown);
  const fact = preview.truncated
    ? plural(preview.rows.length, { one: '#+ row', other: '#+ rows' })
    : plural(preview.rows.length, { one: '# row', other: '# rows' });
  const limited = preview.truncated && !windowed;
  return (
    <FileDataGrid
      columns={preview.columns}
      fact={fact}
      label={title}
      rows={preview.rows}
      status={
        limited || preview.errors.length || preview.comments.length ? (
          <>
            {preview.comments.length ? <CsvComments lines={preview.comments} /> : null}
            {limited ? (
              <span className="min-w-0 truncate">
                {t`Preview limited to the first ${ph({ rows: formatNumber(PREVIEW_ROW_LIMIT) })} rows.`}
              </span>
            ) : null}
            {preview.errors.length ? <CsvParseLog errors={preview.errors} /> : null}
          </>
        ) : undefined
      }
    />
  );
}

/** A button of the status line that opens lines of the file, or about it, to read. */
function StatusLines({
  children,
  className,
  icon,
  label,
}: {
  children: ReactNode;
  className?: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(
            'flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-3.5',
            className,
          )}
          type="button"
        >
          {icon}
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        className="w-96 max-w-[calc(100vw-2rem)] text-xs"
      >
        <p className="font-medium">{label}</p>
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** What the file says before its table: not rows, and often how to read and cite them. */
function CsvComments({ lines }: { lines: readonly string[] }) {
  return (
    <StatusLines
      className="-ml-1.5"
      icon={<MessageSquareTextIcon aria-hidden="true" />}
      label={plural(lines.length, {
        one: '# comment line before the table',
        other: '# comment lines before the table',
      })}
    >
      <pre
        className="clio-scrollbar mt-2 max-h-[min(24rem,50dvh)] overflow-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]"
        tabIndex={0}
      >
        {lines.join('\n')}
      </pre>
    </StatusLines>
  );
}

function CsvParseLog({ errors }: { errors: readonly string[] }) {
  return (
    <StatusLines
      className="ml-auto"
      icon={<LogsIcon aria-hidden="true" />}
      label={t`CSV parse log (${ph({ count: formatNumber(errors.length) })})`}
    >
      <ol className="mt-2 grid max-h-28 gap-1 overflow-y-auto font-mono whitespace-pre-wrap">
        {errors.map((error, index) => (
          <li key={`${index}:${error}`}>{error}</li>
        ))}
      </ol>
      <p className="mt-2 text-muted-foreground">
        {t`Generated locally while parsing the bounded browser preview. These diagnostics do not modify the source file or hide successfully parsed rows.`}
      </p>
    </StatusLines>
  );
}
