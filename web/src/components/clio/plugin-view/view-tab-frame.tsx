import { useMemo, useState, type ReactNode } from 'react';
import { DropdownMenuCheckboxItem, DropdownMenuItem } from '@clio/view-kit/react/dropdown-menu';
import { cn } from '@clio/view-kit/react/cn';
import { FrameContentsCopyButton, FrameTalkTake, TakeMenuRows } from '../file-viewer-take';
import { attempt } from '../file-viewer-take-hooks';
import {
  FileViewerActionRegistry,
  FileViewerContentsRegistry,
  type FileViewerAction,
} from '@clio/view-kit/a2ui/file-viewer-action-context';
import {
  FileViewerFactsRegistry,
  FileViewerTitleRegistry,
  factText,
  isErrorFact,
  type FileViewerTitle,
} from '@clio/view-kit/a2ui/file-viewer-facts';
import { FrameBar, FrameCrumbs } from '@clio/view-kit/react/frame-bar';
import { MenuRow, assignJumpLetters } from '../primitives/menu-row';
import { sameActions, sameFacts, sameReader, useEntryRegistry } from '../use-entry-registry';
import { ViewerToolbarHost } from '@clio/view-kit/react/viewer-toolbar-context';
import { t } from '@lingui/core/macro';

/** An action of the page in the … menu: a toggle is a checked row. */
function ActionRow({ action, letter }: { action: FileViewerAction; letter?: string }) {
  const { icon: Icon, label, description, disabled, kind, selected } = action;
  const row = <MenuRow accelerator={letter} icon={<Icon />} label={label} />;
  const shared = {
    'data-accelerator': letter,
    'data-hint': description,
    disabled,
    onSelect: () => void attempt(async () => action.onSelect()),
  };
  return kind === 'view' ? (
    <DropdownMenuCheckboxItem {...shared} checked={selected}>
      {row}
    </DropdownMenuCheckboxItem>
  ) : (
    <DropdownMenuItem {...shared}>{row}</DropdownMenuItem>
  );
}

/**
 * The frame around a plugin's page that shows no file: its tab, or its page in the left bar. It
 * takes the same controls from the page as a file's frame (`FileViewerShell`) and puts them in
 * the same places. A generated view has no original to download, so its formats are rows of
 * the … menu.
 */
export function ViewTabFrame({
  label,
  pluginTitle,
  plugin,
  children,
}: {
  label: string;
  pluginTitle: string;
  plugin: string;
  children: ReactNode;
}) {
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const [actions, registerActions] = useEntryRegistry(sameActions);
  const [facts, registerFacts] = useEntryRegistry(sameFacts);
  const [readers, registerReader] = useEntryRegistry(sameReader);
  const [titled, setTitled] = useState<FileViewerTitle>();
  const crumbs = useMemo(
    () => [{ label: pluginTitle || plugin }, { label: titled?.title ?? label }],
    [label, plugin, pluginTitle, titled],
  );
  const all = [...actions.values()].flat();
  const rows = all.filter(({ kind }) => kind !== 'download');
  const exports = all.filter(({ kind }) => kind === 'download');
  const letters = assignJumpLetters(
    all.map((action) => action.label),
    'C',
  );
  const letterOf = (action: FileViewerAction) => letters[all.indexOf(action)] || undefined;
  const read = [...readers.values()].at(-1);
  return (
    <section
      aria-label={label}
      className="@container/viewer flex h-full min-h-0 flex-col bg-background"
      data-plugin={plugin}
      data-slot="plugin-tab"
    >
      <FrameBar
        actions={
          <>
            {read ? <FrameContentsCopyButton read={read} /> : null}
            <FrameTalkTake
              menu={
                <>
                  {rows.map((action) => (
                    <ActionRow action={action} key={action.label} letter={letterOf(action)} />
                  ))}
                  <TakeMenuRows
                    rows={exports.map((action, index) => ({
                      id: `export:${action.label}`,
                      label: t`Export to ${action.label}`,
                      icon: <action.icon />,
                      accelerator: letterOf(action),
                      separatorBefore: index === 0 && rows.length > 0,
                      onSelect: () => void attempt(async () => action.onSelect()),
                    }))}
                  />
                </>
              }
              menuLetters={letters.join('')}
            />
          </>
        }
        format={
          <div
            className="flex shrink-0 items-center gap-0.5 empty:hidden"
            data-slot="frame-format-host"
            ref={setToolbar}
          />
        }
        label={t`View`}
        what={[...facts.values()].flat().map((fact, index) => (
          <span
            className={cn('tabular-nums', isErrorFact(fact) && 'font-medium text-destructive')}
            data-frame-position={index === 0 ? '' : undefined}
            key={`${index}:${fact}`}
          >
            {factText(fact)}
          </span>
        ))}
        where={<FrameCrumbs parts={crumbs} />}
      />
      <div className="min-h-0 flex-1">
        <ViewerToolbarHost.Provider value={toolbar}>
          <FileViewerActionRegistry.Provider value={registerActions}>
            <FileViewerFactsRegistry.Provider value={registerFacts}>
              <FileViewerTitleRegistry.Provider value={setTitled}>
                <FileViewerContentsRegistry.Provider value={registerReader}>
                  {children}
                </FileViewerContentsRegistry.Provider>
              </FileViewerTitleRegistry.Provider>
            </FileViewerFactsRegistry.Provider>
          </FileViewerActionRegistry.Provider>
        </ViewerToolbarHost.Provider>
      </div>
    </section>
  );
}
