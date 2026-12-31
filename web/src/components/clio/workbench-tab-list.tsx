import { PanelRightCloseIcon, PanelRightOpenIcon } from 'lucide-react';
import { Fragment, useContext, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ToolbarAction } from '@clio/view-kit/react/viewer-toolbar';
import type { WorkbenchListKind } from './workbench-list-width';
import { WorkbenchTabListSlot, type TabListSlot } from './workbench-tab-list-context';
import { t, ph } from '@lingui/core/macro';

export function WorkbenchTabListProvider({
  slot,
  children,
}: {
  slot: TabListSlot;
  children: ReactNode;
}) {
  return <WorkbenchTabListSlot.Provider value={slot}>{children}</WorkbenchTabListSlot.Provider>;
}

/**
 * A tab's own list, shown beside the tabs (`title` names it: "Study",
 * "Vault", "Outline"). Outside the workbench, or while the column is hidden,
 * it renders nothing: the tab must stay usable without it.
 */
export function WorkbenchTabList({
  title,
  actions,
  defaultOpen = true,
  kind = 'list',
  children,
}: {
  title: string;
  /** Icon buttons for the column header, beside the title (a search toggle). */
  actions?: ReactNode;
  /** Whether the column opens by default on wide panes; defaults to true. */
  defaultOpen?: boolean;
  /** Width profile for the column ('list' default 36%, 'outline' compact 216px). */
  kind?: WorkbenchListKind;
  children: ReactNode;
}) {
  const slot = useContext(WorkbenchTabListSlot);
  const claim = slot?.claim;
  useLayoutEffect(() => claim?.(title, { defaultOpen, kind }), [claim, defaultOpen, kind, title]);
  if (!slot?.host) return null;
  return (
    <Fragment>
      {createPortal(children, slot.host)}
      {actions && slot.actionsHost ? createPortal(actions, slot.actionsHost) : null}
    </Fragment>
  );
}

/** For a frame bar: toggles the tab's list column open or closed. */
export function WorkbenchTabListToggle({
  icon,
}: {
  /** Custom icon for the toggle; defaults to the panel open/close icons. */
  icon?: ReactNode;
} = {}) {
  const slot = useContext(WorkbenchTabListSlot);
  if (!slot?.title) return null;
  const label = slot.shown
    ? t`Hide ${ph({ title: slot.title })}`
    : t`Show ${ph({ title: slot.title })}`;
  const glyph =
    icon ??
    (slot.shown ? (
      <PanelRightCloseIcon aria-hidden="true" />
    ) : (
      <PanelRightOpenIcon aria-hidden="true" />
    ));
  return (
    <ToolbarAction
      aria-expanded={slot.shown}
      aria-pressed={slot.shown}
      data-slot="workbench-tab-list-toggle"
      label={label}
      onClick={() => slot.setShown(!slot.shown)}
    >
      {glyph}
    </ToolbarAction>
  );
}
