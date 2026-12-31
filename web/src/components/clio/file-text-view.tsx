import { lazy, Suspense, useContext, useMemo, useRef, useState, type Ref } from 'react';
import {
  BookOpenIcon,
  FileCode2Icon,
  FileDiffIcon,
  NotebookTextIcon,
  Table2Icon,
  WorkflowIcon,
  WrapTextIcon,
} from 'lucide-react';
import { MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { renderedFileText, textFileFormat, type TextFileFormat } from '@/lib/file-presentation';
import { fileFormatLabel } from '@/lib/media-types';
import { readNotebook } from '@/lib/notebook';
import { cn } from '@clio/view-kit/react/cn';
import {
  DOCUMENT_MARKDOWN_CLASS_NAME,
  READ_TYPE_SCALE,
  normalizeConvertedMarkdown,
} from '@clio/view-kit/a2ui/document-markdown';
import { TABLE_SCROLL_CUE_CLASS_NAME, useTableScrollCue } from '@/lib/use-table-scroll-cue';
import { CodeBlock } from '@clio/view-kit/react/code-block';
import { Tabs, TabsContent } from '@clio/view-kit/react/tabs';
import { ScrollArea } from '@clio/view-kit/react/scroll-area';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { FileSourceOptions, FileViewerInformationHost } from '@clio/view-kit/a2ui/file-viewer-context';
import { useFileViewerFacts } from '@clio/view-kit/a2ui/file-viewer-facts';
import { FileModeControls, type FileMode } from './file-mode-controls';
import { FrameContentsCopyButton } from './file-viewer-take';
import { FrameBar, FrameCrumbs } from '@clio/view-kit/react/frame-bar';
import { useRememberedView } from './remembered-view';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { ToolbarAction, ViewerToolbarContent } from '@clio/view-kit/react/viewer-toolbar';
import { TextFileCopyAction } from './text-file-copy-action';
import { FileSourceView } from './file-source-view';
import { ContentMarkdown } from './content-markdown';
import { FileDataGrid } from './file-data-grid';
import { readDenseGridText } from '@clio/view-kit/react/dense-grid-data';
import { tabularJsonDataset } from './json-resource-data';
import { ResourceLoading } from './resource-states';
import { DiffLines } from './diff-lines';
import { patchSummary } from './diff-rows';
import { StudyReportOutOfDateBar } from './study-report-banner';
import { parseStudyReportHeader } from '@/lib/study-report';
import { ph, plural, t } from '@lingui/core/macro';
import { formatNumber } from '@clio/view-kit/react/locale-format';

// Mermaid loads with the first diagram file opened.
const ClioMermaidDiagram = lazy(() =>
  import('@clio/view-kit/a2ui/mermaid-diagram').then((module) => ({ default: module.ClioMermaidDiagram })),
);

// The CSV table loads with the first CSV file opened, not with the app (#644).
const ClioCsvView = lazy(() =>
  import('./csv-view').then((module) => ({ default: module.ClioCsvView })),
);

// The notebook reader loads with the first notebook opened.
const NotebookView = lazy(() =>
  import('./notebook-view').then((module) => ({ default: module.NotebookView })),
);

/**
 * A plan's steps, the frame fact the spec gives a Markdown document ("4 steps"): its
 * top-level numbered and task-list items, outside code fences.
 */
function markdownSteps(content: string) {
  let fenced = false;
  let steps = 0;
  for (const line of content.split('\n')) {
    if (/^ {0,3}(?:```|~~~)/u.test(line)) fenced = !fenced;
    else if (!fenced && /^(?:\d{1,9}[.)]|[-*+] \[[ xX]\]) /u.test(line)) steps += 1;
  }
  return steps;
}

/** A file's content contributes representations and Copy to one owning toolbar. */
export function FileTextView({
  name,
  content,
  mediaType,
  format: explicitFormat,
  view,
  workspaceId,
}: {
  name: string;
  content: string;
  mediaType?: string;
  format?: TextFileFormat;
  view?: 'preview' | 'source';
  workspaceId?: string;
}) {
  const shared = useContext(FileViewerInformationHost) !== undefined;
  const inherited = useContext(FileSourceOptions);
  // Keep tabular logs and code aligned by default; the reader can toggle wrapping in the toolbar.
  const [wrap, setWrap] = useState(false);
  const localOptions = useMemo(() => ({ wrap, setWrap }), [wrap]);
  const options = inherited ?? localOptions;
  const format = explicitFormat ?? textFileFormat(name, mediaType);
  const report = useMemo(
    () => (format === 'markdown' ? parseStudyReportHeader(content) : undefined),
    [content, format],
  );
  const dataset = useMemo(
    () => (format === 'json' ? tabularJsonDataset(content, name) : undefined),
    [content, format, name],
  );
  const diagram =
    !explicitFormat &&
    (/\.(?:mmd|mermaid)$/i.test(name) ||
      mediaType?.split(';', 1)[0]?.trim() === 'text/vnd.mermaid');
  // A patch reads as its changed lines, like the workbench's diff view.
  const patch = !explicitFormat && /\.(?:patch|diff)$/i.test(name);
  const changes = useMemo(() => (patch ? patchSummary(content) : undefined), [content, patch]);
  const notebook = useMemo(
    () => (format === 'notebook' ? readNotebook(content) : undefined),
    [content, format],
  );
  const lines = useMemo(() => content.split('\n').length, [content]);
  const steps = useMemo(
    () => (format === 'markdown' && !report ? markdownSteps(content) : 0),
    [content, format, report],
  );
  const reportFacts = useMemo(() => {
    if (!report) return undefined;
    const facts: string[] = [];
    if (report.meta.version !== undefined) {
      facts.push(t`Version ${ph({ version: report.meta.version })}`);
    }
    if (report.meta.entriesAtWrite !== undefined) {
      facts.push(
        plural(report.meta.entriesAtWrite, {
          one: 'from # log entry',
          other: 'from # log entries',
        }),
      );
    }
    return facts.length ? facts : undefined;
  }, [report]);
  // A code file's one view is its source; the frame names its language (frame-bar 05).
  const formatLabel = fileFormatLabel(name, mediaType ?? '');
  const language =
    format === 'source' && !/^(?:File|Text)$/u.test(formatLabel) ? formatLabel : undefined;
  useFileViewerFacts(
    notebook?.ok
      ? [
          plural(notebook.notebook.cells.length, { one: '# cell', other: '# cells' }),
          ...(notebook.notebook.kernel ? [notebook.notebook.kernel] : []),
        ]
      : format === 'csv' || dataset
        ? undefined
        : changes
          ? [changes]
          : reportFacts
            ? reportFacts
            : language
              ? [language]
              : steps
                ? [plural(steps, { one: '# step', other: '# steps' })]
                : [plural(lines, { one: '# line', other: '# lines' })],
  );
  const modes: FileMode[] = [
    ...(notebook ? [{ value: 'notebook', label: t`Notebook`, icon: NotebookTextIcon }] : []),
    // The branch icon is Lineage's; a diagram renders as a flow.
    ...(diagram ? [{ value: 'diagram', label: t`Diagram`, icon: WorkflowIcon }] : []),
    ...(changes ? [{ value: 'changes', label: t`Changes`, icon: FileDiffIcon }] : []),
    ...(format === 'markdown'
      ? [{ value: 'read', label: t`Read document`, icon: BookOpenIcon }]
      : []),
    ...(format === 'csv' || dataset ? [{ value: 'data', label: t`Data`, icon: Table2Icon }] : []),
    { value: 'source', label: t`Source`, icon: FileCode2Icon, shortcut: 'render-source' },
  ];
  const [chosen, setChosen] = useRememberedView(`modes:${name}`, modes[0].value);
  const selected = view
    ? view === 'source'
      ? 'source'
      : modes[0].value
    : modes.some((mode) => mode.value === chosen)
      ? chosen
      : modes[0].value;
  const reading = useRef<HTMLDivElement>(null);
  const readText = () =>
    selected === 'source' || selected === 'diagram' || selected === 'changes'
      ? content
      : selected === 'data'
        ? (readDenseGridText(reading.current) ?? renderedFileText(reading.current, true))
        : renderedFileText(reading.current);
  const modeControls = !view ? (
    <FileModeControls modes={modes} value={selected} onChange={setChosen} />
  ) : null;
  return (
    <FileSourceOptions.Provider value={options}>
      <Tabs
        value={selected}
        onValueChange={setChosen}
        className="@container/viewer flex h-full min-h-0 min-w-0 flex-col gap-0"
        data-slot="file-text-view"
      >
        {shared ? (
          <ViewerToolbarContent>
            {modeControls}
            <TextFileCopyAction name={name} readText={readText} />
          </ViewerToolbarContent>
        ) : (
          <TooltipProvider>
            <FrameBar
              label={t`File`}
              where={<FrameCrumbs parts={[{ label: name }]} />}
              format={modeControls}
              actions={
                <>
                  <FrameContentsCopyButton read={readText} />
                  {selected === 'source' ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <ToolbarAction label={t`File actions`}>
                          <MoreIcon aria-hidden="true" />
                        </ToolbarAction>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuCheckboxItem
                          checked={options.wrap}
                          onSelect={() => options.setWrap(!options.wrap)}
                        >
                          <WrapTextIcon aria-hidden="true" />
                          {t`Wrap long lines`}
                        </DropdownMenuCheckboxItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </>
              }
            />
          </TooltipProvider>
        )}
        {notebook ? (
          <TabsContent value="notebook" className="m-0 min-h-0 min-w-0 flex-1 overflow-hidden">
            <Suspense fallback={<ResourceLoading label={t`Loading ${name}`} />}>
              <NotebookView
                name={name}
                onShowSource={view ? undefined : () => setChosen('source')}
                read={notebook}
                readingRef={reading}
              />
            </Suspense>
          </TabsContent>
        ) : null}
        {format === 'markdown' ? (
          <TabsContent
            value="read"
            className="m-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {report ? (
              <StudyReportOutOfDateBar meta={report.meta} workspaceId={workspaceId} />
            ) : null}
            <div className="min-h-0 min-w-0 flex-1">
              <FileReadView
                name={name}
                content={report ? report.body : content}
                format={format}
                readingRef={reading}
              />
            </div>
          </TabsContent>
        ) : null}
        {diagram ? (
          <TabsContent value="diagram" className="m-0 min-h-0 min-w-0 flex-1 overflow-hidden">
            <Suspense fallback={<ResourceLoading label={t`Loading ${name}`} />}>
              <ClioMermaidDiagram framed source={content} title={name} />
            </Suspense>
          </TabsContent>
        ) : null}
        {changes ? (
          <TabsContent
            value="changes"
            className="m-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <DiffLines className="flex-1" unified={content} />
          </TabsContent>
        ) : null}
        {format === 'csv' || dataset ? (
          <TabsContent value="data" className="m-0 min-h-0 min-w-0 flex-1 overflow-hidden">
            <div className="h-full min-h-0 min-w-0" ref={reading}>
              {format === 'csv' ? (
                <Suspense fallback={<ResourceLoading label={t`Loading ${name}`} />}>
                  <ClioCsvView content={content} title={name} />
                </Suspense>
              ) : dataset ? (
                <FileDataGrid
                  columns={dataset.columns}
                  fact={plural(dataset.totalRows, { one: '# record', other: '# records' })}
                  label={dataset.label}
                  rows={dataset.rows}
                  status={
                    dataset.rows.length < dataset.totalRows ? (
                      <span className="min-w-0 truncate">
                        {t`Showing ${ph({ shown: formatNumber(dataset.rows.length) })} of ${ph({ total: formatNumber(dataset.totalRows) })} records. Source retains the complete file.`}
                      </span>
                    ) : undefined
                  }
                />
              ) : null}
            </div>
          </TabsContent>
        ) : null}
        <TabsContent
          value="source"
          aria-label={t`Source`}
          aria-labelledby={undefined}
          className="m-0 min-h-0 min-w-0 flex-1 overflow-hidden"
        >
          <FileSourceView
            name={name}
            content={content}
            language={
              format === 'markdown'
                ? 'markdown'
                : format === 'html'
                  ? 'html'
                  : format === 'json' || format === 'notebook'
                    ? 'json'
                    : undefined
            }
          />
        </TabsContent>
      </Tabs>
    </FileSourceOptions.Provider>
  );
}

/** One readable renderer for workspace files, uploads, and registered documents. */
export function FileReadView({
  content,
  readingRef,
}: {
  name: string;
  content: string;
  format: 'markdown';
  readingRef?: Ref<HTMLDivElement>;
}) {
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(content);
  const body = frontmatter ? content.slice(frontmatter[0].length) : content;
  const tables = useRef<HTMLDivElement>(null);
  useTableScrollCue(tables);
  return (
    <ScrollArea
      className="h-full min-w-0"
      viewportProps={{ className: '[&>div]:!block [&>div]:min-w-0 [&>div]:w-full' }}
    >
      <article className="mx-auto min-w-0 w-full max-w-[80ch] px-5 py-4">
        {frontmatter ? (
          <details className="mb-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t`Document metadata`}</summary>
            <CodeBlock code={frontmatter[1]} language="yaml" />
          </details>
        ) : null}
        <div ref={readingRef}>
          <div ref={tables} className={TABLE_SCROLL_CUE_CLASS_NAME}>
            <ContentMarkdown className={cn(DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE)}>
              {normalizeConvertedMarkdown(body)}
            </ContentMarkdown>
          </div>
        </div>
      </article>
    </ScrollArea>
  );
}
