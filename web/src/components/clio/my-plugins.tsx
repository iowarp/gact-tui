import type { MyPlugins, PluginFile, Workspace } from '@clio/core/v3';
import { FolderOpenIcon, LayersIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { vocab } from '@/lib/brand-vocabulary';
import {
  findingPlace,
  pluginFileDescription,
  pluginFileErrors,
  pluginFileShortStatus,
  pluginFileTitle,
  pluginFileUse,
} from '@/lib/my-plugins';
import { workspaceName } from '@/lib/workspace-labels';
import { ExtensionRow } from './extension-parts';
import { ItemList } from './primitives/item-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { SettingsGroupLabel } from './settings-row';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/** What a search of the list looks through. */
const textOf = (file: PluginFile): string =>
  [pluginFileTitle(file), file.plugin, pluginFileDescription(file), file.path]
    .join(' ')
    .toLocaleLowerCase();

/**
 * The person's plugin files and the ones of a project, each with what became of it. A plugin
 * file is what they or the agent write; what is installed from a marketplace is on Plugins.
 */
export function MyPluginList({
  data,
  error,
  onRetry,
  projects,
  project,
  onProject,
  term,
  selected,
  compact,
  onOpen,
  onOpenFolder,
  onAsk,
  onExample,
}: {
  data: MyPlugins | undefined;
  error: Error | null;
  onRetry: () => void;
  /** The projects on the computer the service runs on. */
  projects: readonly Workspace[];
  project: string;
  onProject: (workspaceId: string) => void;
  term: string;
  /** The reference of the open one. */
  selected: string;
  compact: boolean;
  onOpen: (file: PluginFile) => void;
  /** Show a folder in the computer's file manager; only where the app runs beside it. */
  onOpenFolder?: (path: string) => void;
  onAsk: () => void;
  onExample: () => void;
}) {
  if (error && !data) {
    return (
      <StateView
        action={{ label: t`Try again`, onClick: onRetry }}
        detail={error.message}
        kind="error"
        title={t`Your plugins could not be read`}
      />
    );
  }
  if (!data) return <StateView kind="loading" size="row" title={t`Reading your plugins…`} />;
  const query = term.trim().toLocaleLowerCase();
  const matching = data.plugins.filter((file) => !query || textOf(file).includes(query));
  const own = matching.filter(({ place }) => place !== 'project');
  const its = matching.filter(({ place }) => place === 'project');
  const folder = (place: string) => data.folders[place] ?? '';
  const row = (file: PluginFile) => {
    const title = pluginFileTitle(file);
    const [problem] = pluginFileErrors(file);
    return (
      <ExtensionRow
        aligned
        compact={compact}
        description={pluginFileDescription(file)}
        icon={<LayersIcon />}
        key={file.ref}
        meta={[
          ...(file.running?.version && file.running.version !== '0.0.0'
            ? [t`Version ${file.running.version}`]
            : []),
          ...(file.running ? [pluginFileUse(file)] : []),
          { text: file.path.replace(/^.*[\\/]/u, ''), mono: true },
        ]}
        name={title}
        needs={
          problem ? [findingPlace(problem), problem.message].filter(Boolean).join(': ') : undefined
        }
        onExplore={() => onOpen(file)}
        selected={file.ref === selected}
        status={pluginFileShortStatus(file)}
      />
    );
  };
  return (
    <div className="grid min-w-0 gap-1" data-slot="my-plugins">
      {!data.plugins.length && !query ? (
        <div className="grid min-w-0 gap-3 py-6 text-center">
          <div className="grid gap-1">
            <h2 className="text-ui font-medium">{t`You have no plugins of your own yet`}</h2>
            <p className="mx-auto max-w-prose text-menu text-muted-foreground">
              {t`A plugin gives ${agent} a tool, a tab, a viewer for a type of file, or a rule it keeps by itself. Ask ${agent} for one, or start from an example and change it.`}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={onAsk} size="sm" type="button">
              {t`Ask ${agent} for one`}
            </Button>
            <Button onClick={onExample} size="sm" type="button" variant="outline">
              {t`Start from an example…`}
            </Button>
          </div>
        </div>
      ) : null}
      {matching.length || !query ? null : (
        <StateView kind="empty" size="row" title={t`None of your plugins match.`} />
      )}
      {own.length ? (
        <>
          <PlaceLabel
            onOpenFolder={folder('personal') ? onOpenFolder : undefined}
            path={compact ? '' : folder('personal')}
          >
            {t`Yours`}
          </PlaceLabel>
          <ItemList label={t`Your plugins`}>{own.map(row)}</ItemList>
        </>
      ) : null}
      {projects.length ? (
        <>
          <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2 text-label text-muted-foreground">
            <h2 className="font-normal">{t`Of a project`}</h2>
            <Select onValueChange={onProject} value={project}>
              <SelectTrigger aria-label={t`Project`} className="max-w-full" size="sm">
                <SelectValue placeholder={t`Choose a project`} />
              </SelectTrigger>
              <SelectContent>
                {projects.map((workspace) => (
                  <SelectItem key={workspace.id} value={workspace.id}>
                    {workspaceName(workspace)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {its.length ? (
            <ItemList label={t`The project’s plugins`}>{its.map(row)}</ItemList>
          ) : project && !query ? (
            <p className="py-2 text-menu text-muted-foreground">
              {t`This project has no plugins. One saved in its folder is there for everyone who works in it.`}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function PlaceLabel({
  children,
  path,
  onOpenFolder,
}: {
  children: string;
  path: string;
  onOpenFolder?: (path: string) => void;
}) {
  return (
    <SettingsGroupLabel
      actions={
        path ? (
          onOpenFolder ? (
            <Button
              data-hint={path}
              onClick={() => onOpenFolder(path)}
              size="xs"
              type="button"
              variant="ghost"
            >
              <FolderOpenIcon aria-hidden="true" />
              {t`Open the folder`}
            </Button>
          ) : (
            <span className="min-w-0 truncate font-mono text-xs" data-hint={path}>
              {path}
            </span>
          )
        ) : undefined
      }
    >
      {children}
    </SettingsGroupLabel>
  );
}
