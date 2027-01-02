import { useQuery } from '@tanstack/react-query';
import { TransportError } from '@clio/core/v3';
import { useMemo, useState } from 'react';
import { WorkspaceFileComments } from './comments/file-comments';
import { DocumentPlaceContext } from './document-place';
import { FileTextView } from './file-text-view';
import { HtmlFileInBrowser } from './html-in-browser';
import { useWorkspacePdfExport } from './use-workspace-pdf-export';
import { LatexFileWorkspace } from './latex-workspace';
import { StateView } from '@clio/view-kit/react/state-view';
import { ResourceLoading, ViewerReadError } from './resource-states';
import { useRepository } from '@/hooks/use-repository';
import {
  firstCsvRecord,
  sliceLastCsvRecords,
  useWorkspaceTextWindow,
} from '@/hooks/use-workspace-text-window';
import { textFileFormat } from '@/lib/file-presentation';
import { connectionScope } from '@/lib/connection-scope';
import { formatBytes } from '@clio/view-kit/react/format';
import { queryKeys } from '@/lib/query-keys';
import {
  INLINE_PREVIEW_MAX_BYTES,
  PREVIEW_ROW_LIMIT,
  TEXT_FULL_READ_MAX_BYTES,
  TEXT_WINDOW_CHUNK_BYTES,
  VIEWER_BYTES_GC_TIME_MS,
} from '@/lib/runtime-limits';
import { SourceWindowContext } from '@/lib/source-window';
import { useConnectionSettings } from '@/providers/connection-provider';
import { FileWindowNoticeShown } from './file-window-context';
import { ph, t } from '@lingui/core/macro';
import { formatNumber } from '@clio/view-kit/react/locale-format';

function fileName(path: string): string {
  return (
    path
      .split(/[\\/]+/)
      .filter(Boolean)
      .at(-1) ?? path
  );
}

/**
 * The server refuses a whole-file read past its read cap, and a suffix read of
 * such a file with it; the cap is server policy, so it is learned from the refusal.
 */
function serverCapSentence(error: Error | null, size?: number): string | undefined {
  if (!(error instanceof TransportError)) return undefined;
  if (
    error.status !== 413 &&
    error.code !== 'file_too_large' &&
    !/exceeds policy cap/iu.test(error.message)
  )
    return undefined;
  const [, reported, cap] = /\((\d+) > (\d+) bytes\)/u.exec(error.message) ?? [];
  const bytes = size ?? (reported ? Number(reported) : undefined);
  const limit = cap ? wholeBytes(Number(cap)) : '';
  if (bytes === undefined) {
    return cap
      ? t`The file server reads up to ${limit}, so the end of this file can't be shown.`
      : t`The file server can't read the end of this file.`;
  }
  const fileSize = wholeBytes(bytes);
  return cap
    ? t`The file server reads up to ${limit}, so the end of this ${fileSize} file can't be shown.`
    : t`The file server can't read the end of this ${fileSize} file.`;
}

/** "1 GB", not "1.0 GB", for a round limit in a sentence. */
function wholeBytes(bytes: number): string {
  return formatBytes(bytes).replace(/\.0 /u, ' ');
}

/** A workspace file's text, which may name pictures beside it. */
export function WorkspaceTextView(props: WorkspaceTextViewProps) {
  const { path, workspaceId } = props;
  const place = useMemo(() => ({ workspaceId, path }), [path, workspaceId]);
  useWorkspacePdfExport(workspaceId, path);
  return (
    <DocumentPlaceContext.Provider value={place}>
      <WorkspaceText {...props} />
    </DocumentPlaceContext.Provider>
  );
}

interface WorkspaceTextViewProps {
  workspaceId: string;
  path: string;
  size?: number;
  mediaType?: string;
  /** An HTML file: shown as its source, and opened in the shared browser. */
  html?: { openOnShow: boolean };
  /** Its text as it is, whatever the format has a view of its own for. */
  plain?: boolean;
  /** A large file opens on its last window (the too-large state's Show the last). */
  startAtEnd?: boolean;
}

function WorkspaceText({
  workspaceId,
  path,
  size,
  mediaType,
  html,
  plain = false,
  startAtEnd = false,
}: WorkspaceTextViewProps) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  // Unsized and large files are read in ranged windows, never whole. A notebook is one
  // JSON document a window can't parse, so it's read whole up to the inline cap.
  const wholeReadMax =
    textFileFormat(path, mediaType) === 'notebook'
      ? INLINE_PREVIEW_MAX_BYTES
      : TEXT_FULL_READ_MAX_BYTES;
  const windowed = size === undefined || size > wholeReadMax;
  const content = useQuery({
    queryKey: queryKeys.workspaceFile(scope, workspaceId, path),
    queryFn: ({ signal }) => repository.readWorkspaceFile(workspaceId, path, signal),
    enabled: !windowed,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
  if (windowed)
    return (
      <WorkspaceTextWindowView
        key={`${scope}\u0000${workspaceId}\u0000${path}\u0000${startAtEnd ? 'end' : 'head'}`}
        html={html}
        mediaType={mediaType}
        path={path}
        plain={plain}
        size={size}
        startAtEnd={startAtEnd}
        workspaceId={workspaceId}
      />
    );
  return (
    <WorkspaceTextContent
      content={content.data}
      error={content.error?.message}
      html={html}
      mediaType={mediaType}
      onRetry={() => void content.refetch()}
      path={path}
      plain={plain}
      workspaceId={workspaceId}
    />
  );
}

/** A file's text once read whole: HTML opens in the browser, papers in the LaTeX workspace. */
function WorkspaceTextContent({
  workspaceId,
  path,
  mediaType,
  html,
  plain,
  content,
  error,
  onRetry,
}: {
  workspaceId: string;
  path: string;
  mediaType?: string;
  html?: { openOnShow: boolean };
  plain: boolean;
  content?: string;
  error?: string;
  onRetry?: () => void;
}) {
  if (html && content !== undefined)
    return (
      <HtmlFileInBrowser
        content={content}
        name={fileName(path)}
        openOnShow={html.openOnShow}
        path={path}
      />
    );
  const view = (
    <TextResourceView
      content={content}
      error={error}
      mediaType={mediaType}
      onRetry={onRetry}
      path={path}
      plain={plain}
    />
  );
  if (plain) return view;
  // Documents take text comments in the file view too (ledger FB22): Markdown and LaTeX.
  const format = textFileFormat(path, mediaType);
  if (format !== 'markdown' && !path.toLowerCase().endsWith('.tex')) return view;
  // A paper's entry file (it has \documentclass) opens as the LaTeX workspace.
  if (path.toLowerCase().endsWith('.tex') && /^[^%\n]*\\documentclass/mu.test(content ?? ''))
    return (
      <WorkspaceFileComments modes={['text', 'region']} path={path} workspaceId={workspaceId}>
        <LatexFileWorkspace fallback={view} path={path} workspaceId={workspaceId} />
      </WorkspaceFileComments>
    );
  return (
    <WorkspaceFileComments modes={['text']} path={path} workspaceId={workspaceId}>
      {view}
    </WorkspaceFileComments>
  );
}

/**
 * A large or unsized text file: its head window first, more as the source
 * scrolls, and its end on request. A file that fits in the first window is
 * shown whole, like any other.
 */
function WorkspaceTextWindowView({
  workspaceId,
  path,
  size,
  mediaType,
  html,
  plain,
  startAtEnd,
}: {
  workspaceId: string;
  path: string;
  size?: number;
  mediaType?: string;
  html?: { openOnShow: boolean };
  plain: boolean;
  startAtEnd: boolean;
}) {
  const [showEnd, setShowEnd] = useState(startAtEnd);
  // A table's end keeps the file's header and shows its last rows, not the end's first ones.
  const table = !plain && textFileFormat(path, mediaType) === 'csv';
  const format = plain ? ('source' as const) : undefined;
  // The end alone reads one window: the head only when a table needs its header.
  const textWindow = useWorkspaceTextWindow(workspaceId, path, {
    tail: showEnd,
    head: !showEnd || table,
    wholeLines: table,
  });
  const sourceWindow = useMemo(
    () => ({ onEndReached: textWindow.loadMore }),
    [textWindow.loadMore],
  );
  const head = textWindow.head;
  const tail = useMemo(() => {
    if (textWindow.tail === undefined || !table) return textWindow.tail;
    if (!head && !textWindow.headError) return undefined;
    const rows = sliceLastCsvRecords(textWindow.tail, PREVIEW_ROW_LIMIT);
    const header = head?.text ? firstCsvRecord(head.text) : undefined;
    return header === undefined ? rows : `${header}\n${rows}`;
  }, [head, table, textWindow.headError, textWindow.tail]);
  // The end opens without waiting on the head; a file whose head is all of it shows whole.
  if (head?.complete || (!showEnd && !head))
    return (
      <WorkspaceTextContent
        content={head?.text}
        error={textWindow.headError?.message}
        html={html}
        mediaType={mediaType}
        path={path}
        plain={plain}
        workspaceId={workspaceId}
      />
    );
  const name = fileName(path);
  const total = size === undefined ? undefined : formatBytes(size);
  const rows = formatNumber(PREVIEW_ROW_LIMIT);
  const chunk = formatBytes(TEXT_WINDOW_CHUNK_BYTES);
  const loaded = head ? formatBytes(head.loadedBytes) : '';
  const capRefusal = (showEnd || !head) && serverCapSentence(textWindow.tailError, size);
  if (capRefusal)
    return (
      <StateView
        action={{ label: t`Show beginning`, onClick: () => setShowEnd(false) }}
        kind="too-large"
        size="viewer"
        title={capRefusal}
      />
    );
  const status =
    showEnd || !head
      ? textWindow.tailError
        ? t`The end of ${name} couldn't be read.`
        : table
          ? total
            ? t`Showing the last ${rows} rows of ${total}.`
            : t`Showing the last ${rows} rows.`
          : total
            ? t`Showing the last ${chunk} of ${total}.`
            : t`Showing the last ${chunk}.`
      : head.capped
        ? total
          ? t`Showing the first ${loaded} of ${total}. The rest is too large to show here.`
          : t`Showing the first ${loaded}. The rest is too large to show here.`
        : total
          ? t`Showing the first ${loaded} of ${total}.`
          : t`Showing the first ${loaded}.`;
  // A phone-width pane keeps the status whole in its short form beside the button; the
  // frame bar's fact already gives the file's size.
  const shortStatus =
    showEnd || !head
      ? textWindow.tailError
        ? t`The end couldn't be read`
        : table
          ? t`Last ${rows} rows`
          : t`Last ${chunk}`
      : t`First ${loaded}`;
  return (
    <div
      className="@container/text-window flex h-full min-h-0 min-w-0 flex-col"
      data-slot="text-file-window"
    >
      <div className="min-h-0 flex-1">
        <FileWindowNoticeShown.Provider value>
          {showEnd || !head ? (
            textWindow.tailError ? (
              <ViewerReadError error={textWindow.tailError.message} where={path} />
            ) : tail === undefined ? (
              <ResourceLoading className="p-4" label={t`Loading the end of ${name}`} />
            ) : (
              <FileTextView content={tail} format={format} mediaType={mediaType} name={name} />
            )
          ) : (
            <SourceWindowContext.Provider value={sourceWindow}>
              <FileTextView content={head.text} format={format} mediaType={mediaType} name={name} />
            </SourceWindowContext.Provider>
          )}
        </FileWindowNoticeShown.Provider>
      </div>
      <StateView
        action={{
          label: showEnd ? t`Show beginning` : t`Show the last ${chunk}`,
          onClick: () => setShowEnd(!showEnd),
        }}
        className="shrink-0 border-t px-3"
        kind={!showEnd && textWindow.loadingMore ? 'loading' : 'too-large'}
        secondaryAction={
          !showEnd && textWindow.loadMore
            ? { label: t`Load more`, onClick: textWindow.loadMore }
            : undefined
        }
        size="row"
        title={
          <>
            <span className="@max-[420px]/text-window:hidden">{status}</span>
            <span className="hidden @max-[420px]/text-window:inline" data-hint={status}>
              {shortStatus}
            </span>
          </>
        }
      />
    </div>
  );
}

export function TextResourceView({
  path,
  content,
  error,
  mediaType,
  onRetry,
  plain = false,
}: {
  path: string;
  content?: string;
  error?: string;
  mediaType?: string;
  onRetry?: () => void;
  /** Its text as it is, whatever the format has a view of its own for. */
  plain?: boolean;
}) {
  if (content === undefined && !error)
    return <ResourceLoading className="p-4" label={t`Loading ${ph({ name: fileName(path) })}`} />;
  if (error) return <ViewerReadError error={error} onRetry={onRetry} where={path} />;
  return (
    <FileTextView
      name={fileName(path)}
      content={content ?? ''}
      format={plain ? 'source' : undefined}
      mediaType={mediaType}
    />
  );
}
