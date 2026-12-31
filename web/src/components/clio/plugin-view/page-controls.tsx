import { useContext, useEffect, useId, useMemo, useRef } from 'react';
import { FileDownIcon, TextSelectIcon } from 'lucide-react';
import type { ViewControls, ViewOpening } from '@clio/core/v3';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RefreshIcon } from '@/lib/icon-vocabulary';
import { SelectionActionsContext } from '@/lib/selection-actions-context';
import type { DataSurfaceZoneSelection } from '@/lib/selection-actions';
import {
  useFileViewerActions,
  useFileViewerContentsRegistry,
  type FileViewerAction,
} from '../file-viewer-action-context';
import {
  errorFact,
  useFileViewerFacts,
  useFileViewerPlace,
  useFileViewerTitle,
} from '../file-viewer-facts';
import { useFrameModes } from '../primitives/frame-modes';
import { NamedTooltip } from '../primitives/icon-button';
import { downloadBytes } from '../surface-export';
import { ToolbarAction, ViewerToolbarContent } from '../viewer-toolbar';
import type { PageSession, PageState, ViewSelection } from './page-session';
import { viewIcon } from './view-icons';
import { ph, t } from '@lingui/core/macro';

// The segmented look of a file's own modes; the frame lists them in its … menu when narrow.
const MODES_CLASS =
  'inline-flex h-7 shrink-0 gap-px rounded-[7px] border border-input bg-transparent p-[2px] [[data-fold-modes-menu]:has([data-frame-modes-menu])_&]:hidden';
const MODE_CLASS =
  'inline-flex h-[22px] w-[26px] items-center justify-center rounded-[5px] text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-menu-highlight aria-pressed:text-foreground [&_svg]:size-3.5';

function ModeGroup({
  group,
  onUse,
}: {
  group: ViewControls['modes'][number];
  onUse: PageSession['control'];
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const modes = useMemo(
    () => group.options.map(({ id, label, icon }) => ({ value: id, label, icon: viewIcon(icon) })),
    [group.options],
  );
  useFrameModes(anchor, {
    label: group.label,
    modes,
    value: group.value,
    onChange: (value) => onUse(group.id, value),
  });
  return (
    <div
      aria-label={group.label}
      className={MODES_CLASS}
      data-slot="viewer-modes"
      ref={anchor}
      role="group"
    >
      {modes.map(({ value, label, icon: Icon }) => (
        <NamedTooltip key={value} label={label}>
          <button
            aria-label={label}
            aria-pressed={group.value === value}
            className={MODE_CLASS}
            onClick={() => onUse(group.id, value)}
            type="button"
          >
            <Icon aria-hidden="true" />
          </button>
        </NamedTooltip>
      ))}
    </div>
  );
}

/** Puts what the person selected in the page into their message, named as the plugin's words. */
function SelectionButton({
  opening,
  selection,
}: {
  opening: ViewOpening;
  selection: ViewSelection;
}) {
  const registry = useContext(SelectionActionsContext);
  const { label, text, locator } = selection;
  const target = useMemo<DataSurfaceZoneSelection>(() => {
    const where = [opening.file?.name ?? opening.title, locator].filter(Boolean).join(' ');
    return {
      kind: 'data-surface-zone',
      // i18n-ignore: the reference travels with the message to the agent
      title: `${where} (selected in the ${opening.title} view of the ${opening.plugin_title} plugin)`,
      summary: label,
      markdown: text,
    };
  }, [label, locator, opening, text]);
  if (!registry) return null;
  return (
    <ToolbarAction
      label={t`Add selection to message: ${ph({ selection: label })}`}
      onClick={() => {
        for (const action of registry.actionsFor(target)) action.run(target);
      }}
    >
      <TextSelectIcon aria-hidden="true" />
    </ToolbarAction>
  );
}

/** The rows of More and of Export to…: the page's own, then Reload. */
function frameActions(controls: ViewControls, session: PageSession): FileViewerAction[] {
  return [
    ...controls.menu.map(({ id, label, icon, checked, disabled }) => ({
      label,
      icon: viewIcon(icon),
      disabled,
      ...(checked === undefined ? {} : { kind: 'view' as const, selected: checked }),
      onSelect: () => session.control(id),
    })),
    ...controls.exports.map(({ id, label, description }) => ({
      kind: 'download' as const,
      label,
      description,
      icon: FileDownIcon,
      onSelect: async () => {
        const file = await session.export(id);
        downloadBytes(new Uint8Array(file.bytes), file.mimeType, file.name);
      },
    })),
    { label: t`Reload view`, icon: RefreshIcon, onSelect: session.reload },
  ];
}

/**
 * What the page wants in CLIO's frame, in the places every viewer has: its modes and buttons in
 * the toolbar, its actions and Reload under More, its formats beside the download, its facts
 * and title in the bar, its text under Copy. The page only says what; CLIO draws it.
 */
export function PageControls({
  opening,
  page: { controls, selection },
  session,
}: {
  opening: ViewOpening;
  page: PageState;
  session: PageSession;
}) {
  const actions = useMemo(() => frameActions(controls, session), [controls, session]);
  useFileViewerActions(actions);
  useFileViewerFacts(controls.facts.map(({ text, error }) => (error ? errorFact(text) : text)));
  useFileViewerTitle(controls.title, opening.plugin_title || opening.title);

  const registerContents = useFileViewerContentsRegistry();
  const contentsId = useId();
  const hasContents = controls.contents;
  useEffect(() => {
    if (!hasContents) return;
    registerContents?.(contentsId, session.contents);
    return () => registerContents?.(contentsId);
  }, [contentsId, hasContents, registerContents, session]);

  const named = useFileViewerPlace(selection?.locator);

  if (!controls.modes.length && !controls.buttons.length && !selection) return null;
  return (
    <ViewerToolbarContent>
      <TooltipProvider>
        {controls.modes.map((group) => (
          <ModeGroup group={group} key={group.id} onUse={session.control} />
        ))}
        {controls.buttons.map(({ id, label, icon, pressed, disabled }) => {
          const Icon = viewIcon(icon);
          return (
            <ToolbarAction
              aria-pressed={pressed}
              disabled={disabled}
              key={id}
              label={label}
              onClick={() => session.control(id)}
            >
              <Icon aria-hidden="true" />
            </ToolbarAction>
          );
        })}
        {selection && !named ? <SelectionButton opening={opening} selection={selection} /> : null}
      </TooltipProvider>
    </ViewerToolbarContent>
  );
}
