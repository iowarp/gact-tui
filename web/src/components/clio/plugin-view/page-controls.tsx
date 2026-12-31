import { createElement, useContext, useEffect, useId, useMemo, useRef } from 'react';
import { FileDownIcon, PuzzleIcon, TextSelectIcon } from 'lucide-react';
import type { ViewControls, ViewOpening } from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { SelectionActionsContext } from '@/lib/selection-actions-context';
import type { DataSurfaceZoneSelection } from '@/lib/selection-actions';
import {
  useFileViewerActions,
  useFileViewerContentsRegistry,
  type FileViewerAction,
} from '@clio/view-kit/a2ui/file-viewer-action-context';
import {
  errorFact,
  useFileViewerFacts,
  useFileViewerPlace,
  useFileViewerTitle,
} from '@clio/view-kit/a2ui/file-viewer-facts';
import { useFrameModes } from '@clio/view-kit/react/frame-modes';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';
import { ToolbarAction, ViewerToolbarContent } from '@clio/view-kit/react/viewer-toolbar';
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
    ...(session.saved
      ? []
      : [{ label: t`Plugin's page`, icon: PuzzleIcon, onSelect: session.pluginPage }]),
  ];
}

/** One button of the page, with its name: an icon alone did not say what it does. */
function ViewButton({
  button: { id, label, icon, pressed, disabled },
  onUse,
}: {
  button: ViewControls['buttons'][number];
  onUse: PageSession['control'];
}) {
  return (
    <Button
      aria-pressed={pressed}
      className="text-muted-foreground aria-pressed:bg-menu-highlight aria-pressed:text-foreground"
      disabled={disabled}
      onClick={() => onUse(id)}
      size="xs"
      type="button"
      variant="ghost"
    >
      {createElement(viewIcon(icon), { 'aria-hidden': true })}
      {label}
    </Button>
  );
}

/**
 * The page's own buttons, each with its name, in a row above the page: they are the view's
 * controls, not CLIO's. A page with one button has no row: that button is one of the toolbar's
 * icons, named on hover, and folds into More before Copy and Download when the bar is narrow.
 */
export function PageButtons({
  buttons,
  onUse,
}: {
  buttons: ViewControls['buttons'];
  onUse: PageSession['control'];
}) {
  if (buttons.length < 2) return null;
  return (
    <div
      aria-label={t`Controls of this view`}
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-1.5"
      data-slot="view-buttons"
      role="toolbar"
    >
      {buttons.map((button) => (
        <ViewButton button={button} key={button.id} onUse={onUse} />
      ))}
    </div>
  );
}

/**
 * What the page wants in CLIO's frame, in the places every viewer has: its modes in the
 * toolbar, its buttons in a row of their own (one button alone: in the toolbar), its actions and Reload under More, its formats
 * beside the download, its facts and title in the bar, its text under Copy. The page only says
 * what; CLIO draws it.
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
  useFileViewerFacts([
    ...(controls.unsaved ? [t`Not saved`] : []),
    ...controls.facts.map(({ text, error }) => (error ? errorFact(text) : text)),
  ]);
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

  const lone = controls.buttons.length === 1 ? controls.buttons[0] : undefined;

  if (!controls.modes.length && !lone && !selection) return null;
  return (
    <ViewerToolbarContent>
      <TooltipProvider>
        {controls.modes.map((group) => (
          <ModeGroup group={group} key={group.id} onUse={session.control} />
        ))}
        {lone ? (
          <ToolbarAction
            aria-pressed={lone.pressed}
            disabled={lone.disabled}
            label={lone.label}
            ofView
            onClick={() => session.control(lone.id)}
          >
            {createElement(viewIcon(lone.icon), { 'aria-hidden': true })}
          </ToolbarAction>
        ) : null}
        {selection && !named ? <SelectionButton opening={opening} selection={selection} /> : null}
      </TooltipProvider>
    </ViewerToolbarContent>
  );
}
