import { FileDiffIcon, FileIcon, FileXIcon } from 'lucide-react';
import { lazy, Suspense, useContext, useMemo, useState, type ReactNode } from 'react';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { useIsMobile } from '@clio/view-kit/react/use-mobile';
import { firstPluginFile, type PluginCodeFile, type PluginFileMark } from '@/lib/plugin-code-files';
import { DiffLines } from './diff-lines';
import { FileViewerShell, type FileViewerTab } from './file-viewer-shell';
import { StateView } from '@clio/view-kit/react/state-view';
import { ResourceLoading } from './resource-states';
import { ScopedDocumentNavigation } from './scoped-document-navigation';
import { detectedMediaType } from './viewer-registry';
import { ViewerToolbarHost } from '@clio/view-kit/react/viewer-toolbar-context';
import { WorkbenchFileTree } from './workbench-file-tree';
import { buildFileTree } from './workbench-file-tree-model';
import { ph, t } from '@lingui/core/macro';

const FileReader = lazy(async () => ({ default: (await import('./file-text-view')).FileTextView }));

const CHANGES = 'changes';
const FILE = 'file';

function markLabel(mark: PluginFileMark): string {
  switch (mark) {
    case 'new':
      return t({ message: 'New', context: 'a file a version adds' });
    case 'changed':
      return t({ message: 'Changed', context: 'a file a version changes' });
    case 'gone':
      return t({ message: 'Gone', context: 'a file a version removes' });
  }
}

const bytesOf = (text: string) => new TextEncoder().encode(text);

/** Bytes that are not text, read as text. */
const isText = (text: string) => !/[\0\uFFFD]/u.test(text);

/**
 * The files of a plugin beside the one that is open, as in the Files tab: the same tree and the
 * same viewer, over the text a question about the plugin carries. On a phone the tree is a list
 * to pick from above the file.
 */
export function PluginCodeView({
  files,
  asked,
}: {
  files: readonly PluginCodeFile[];
  /** The file the person opened this from. */
  asked?: string;
}) {
  const [path, setPath] = useState(() => firstPluginFile(files, asked)?.path);
  const file = files.find((row) => row.path === path) ?? firstPluginFile(files, asked);
  const narrow = useIsMobile();
  const paths = useMemo(() => files.map((row) => row.path), [files]);
  const navigation = useMemo(
    () => ({ current: file?.path ?? '', files: paths, open: setPath }),
    [file?.path, paths],
  );
  const nodes = useMemo(
    () =>
      buildFileTree(
        files.map(({ path, text }) => ({
          path,
          type: 'file',
          internal: false,
          ...(text === undefined ? {} : { size: bytesOf(text).byteLength }),
        })),
      ),
    [files],
  );
  const marks = useMemo(
    () =>
      new Map(files.flatMap((row) => (row.mark ? [[row.path, markLabel(row.mark)] as const] : []))),
    [files],
  );
  const [opened] = useState(() => foldersOf(files, file?.path));
  if (!file) {
    return <p className="text-muted-foreground">{t`No code was included with this review.`}</p>;
  }
  const viewer = (
    <ScopedDocumentNavigation.Provider value={navigation}>
      <PluginFileView file={file} key={file.path} />
    </ScopedDocumentNavigation.Provider>
  );
  if (narrow)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2" data-slot="plugin-code">
        <Select onValueChange={setPath} value={file.path}>
          <SelectTrigger aria-label={t`File of the plugin`} className="w-full shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {files.map((row) => (
              <SelectItem className="break-all" key={row.path} value={row.path}>
                {row.mark ? `${row.path} (${markLabel(row.mark)})` : row.path}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
          {viewer}
        </div>
      </div>
    );
  return (
    <div
      className="min-h-0 flex-1 overflow-hidden rounded-md border border-border"
      data-slot="plugin-code"
    >
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize="26%" id="plugin-file-tree" minSize="160px">
          <div className="clio-scrollbar h-full overflow-auto p-1.5">
            <WorkbenchFileTree
              defaultExpanded={opened}
              label={t`Plugin files`}
              marks={marks}
              nodes={nodes}
              onSelect={setPath}
              selectedPath={file.path}
            />
          </div>
        </ResizablePanel>
        <ResizableHandle aria-label={t`Resize file tree`} withHandle />
        <ResizablePanel id="plugin-file" minSize="320px">
          {viewer}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

/** Open at the start: the folders of the author's own files, and of what changed. */
function foldersOf(files: readonly PluginCodeFile[], open = ''): string[] {
  const changed = files.some(({ mark }) => mark);
  const wanted = files.filter(
    ({ path, mark, made }) => path === open || (changed ? mark !== undefined : !made),
  );
  return [
    ...new Set(
      wanted.flatMap(({ path }) =>
        path
          .split('/')
          .slice(0, -1)
          .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
      ),
    ),
  ];
}

/** The file stays mounted behind its difference; what it puts in the toolbar does not apply there. */
function ToolsWhile({ shown, children }: { shown: boolean; children: ReactNode }) {
  const toolbar = useContext(ViewerToolbarHost);
  const [aside] = useState(() => document.createElement('div'));
  return (
    <ViewerToolbarHost.Provider value={shown ? toolbar : aside}>
      {children}
    </ViewerToolbarHost.Provider>
  );
}

/** One file in the viewer of the Files tab; one a version changes opens on its difference. */
function PluginFileView({ file: { path, text, diff, mark } }: { file: PluginCodeFile }) {
  const [view, setView] = useState(diff ? CHANGES : FILE);
  const readable = text !== undefined && isText(text);
  const tabs: FileViewerTab[] = [];
  if (readable || !diff)
    tabs.push({
      value: FILE,
      label: t`Source`,
      icon: FileIcon,
      content: readable ? (
        <ToolsWhile shown={view === FILE}>
          <Suspense fallback={<ResourceLoading label={t`Loading ${ph({ name: path })}`} />}>
            <FileReader content={text} mediaType={detectedMediaType(path)} name={path} />
          </Suspense>
        </ToolsWhile>
      ) : (
        <StateView
          icon={FileXIcon}
          kind="empty"
          size="viewer"
          title={
            mark === 'gone'
              ? t`This file is gone in this version.`
              : text === undefined
                ? t`The text of this file was not sent.`
                : t`This file is not text, so it is not shown here.`
          }
        />
      ),
    });
  if (diff)
    tabs.push({
      value: CHANGES,
      label: t`Changes`,
      icon: FileDiffIcon,
      content: <DiffLines className="h-full" unified={diff} />,
    });
  return (
    <FileViewerShell
      onValueChange={setView}
      source={{
        kind: 'provided',
        // With only its change at hand, that is what Download gives.
        name: text === undefined && diff ? `${path}.diff` : path,
        mediaType: text === undefined && diff ? 'text/plain' : detectedMediaType(path),
        ...(text === undefined ? {} : { size: bytesOf(text).byteLength }),
        origin: t`Plugin source`,
        readBytes: async () => bytesOf(text ?? diff ?? ''),
      }}
      tabs={tabs}
      value={view}
    />
  );
}
