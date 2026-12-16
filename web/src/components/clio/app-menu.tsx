import { brand } from '@brand';
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  ArrowRightIcon,
  BookOpenIcon,
  ChartNoAxesGanttIcon,
  CircleArrowDownIcon,
  ClipboardPasteIcon,
  CompassIcon,
  CopyIcon,
  CpuIcon,
  ExpandIcon,
  EyeIcon,
  FileIcon,
  FolderPlusIcon,
  KeyboardIcon,
  LayersIcon,
  LifeBuoyIcon,
  Maximize2Icon,
  MenuIcon,
  MinusIcon,
  MonitorIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PlugIcon,
  Redo2Icon,
  ScanIcon,
  ScissorsIcon,
  SearchIcon,
  TextCursorInputIcon,
  TextSelectIcon,
  Undo2Icon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HeaderIconButton, NamedTooltip } from '@/components/clio/primitives/icon-button';
import { ShortcutKeys } from '@/components/clio/primitives/key-chip';
import { ExternalLink } from '@/components/ui/external-link';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDesktopZoom } from '@/hooks/use-desktop-zoom';
import {
  CloseIcon,
  HelpIcon,
  InfoIcon,
  NewConversationIcon,
  RefreshIcon,
  SettingsIcon,
} from '@/lib/icon-vocabulary';
import { useLiveLocation } from '@/lib/live-location';
import { displayReleaseVersion } from '@/lib/release-version';
import { routeChunkForPath } from '@/lib/route-chunks';
import { useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { inTauri } from '@/lib/transport/tauri-runtime';
import menuSpec from '@/tauri/menu-actions.json';
import { dispatchMenuAction, useMenuActionAvailable, type MenuAction } from '@/tauri/menu-actions';
import {
  drawsWindowControls,
  requestClosePrompt,
  runWindowAction,
  useAppMenuRequests,
} from '@/tauri/window-chrome';
import { ph, t } from '@lingui/core/macro';

/*
 * The ☰ menu of the frameless window on Windows and Linux. Its submenus and
 * their order come from menu-actions.json, which Rust checks against the
 * native macOS menu bar (menu_spec.rs), so both platforms offer the same menus.
 */

type MenuTitle = (typeof menuSpec.menus)[number]['title'];
type EditItem =
  | 'edit-undo'
  | 'edit-redo'
  | 'edit-cut'
  | 'edit-copy'
  | 'edit-paste'
  | 'edit-select-all';
type WindowItem = 'window-close' | 'window-fullscreen' | 'window-minimize' | 'window-maximize';

const menuIcons: Record<MenuTitle, ReactNode> = {
  File: <FileIcon aria-hidden="true" />,
  Edit: <TextCursorInputIcon aria-hidden="true" />,
  View: <EyeIcon aria-hidden="true" />,
  Go: <CompassIcon aria-hidden="true" />,
  Machine: <MonitorIcon aria-hidden="true" />,
  Window: <AppWindowIcon aria-hidden="true" />,
  Help: <HelpIcon aria-hidden="true" />,
};

function menuTitle(title: MenuTitle): string {
  switch (title) {
    case 'File':
      return t`File`;
    case 'Edit':
      return t`Edit`;
    case 'View':
      return t`View`;
    case 'Go':
      return t`Go`;
    case 'Machine':
      return t`Machine`;
    case 'Window':
      return t`Window`;
    case 'Help':
      return t`Help`;
    default:
      return title;
  }
}

interface ItemPresentation {
  label: string;
  icon: ReactNode;
  /** Shortcut catalog id whose keys the row shows. */
  shortcut?: string;
}

function itemPresentation(
  id: string,
  zoomPercent: number,
  inCode: boolean,
): ItemPresentation | undefined {
  switch (id) {
    case 'new-session':
      return {
        label: inCode ? t`New code thread` : t`New conversation`,
        icon: <NewConversationIcon />,
        shortcut: 'new-conversation',
      };
    case 'new-workspace':
      return { label: t`New workspace…`, icon: <FolderPlusIcon /> };
    case 'open-settings':
      return { label: t`Settings`, icon: <SettingsIcon />, shortcut: 'settings' };
    case 'window-close':
      return { label: t`Close window`, icon: <CloseIcon />, shortcut: 'close-window' };
    case 'edit-undo':
      return { label: t`Undo`, icon: <Undo2Icon /> };
    case 'edit-redo':
      return { label: t`Redo`, icon: <Redo2Icon /> };
    case 'edit-cut':
      return { label: t`Cut`, icon: <ScissorsIcon /> };
    case 'edit-copy':
      return { label: t`Copy`, icon: <CopyIcon /> };
    case 'edit-paste':
      return { label: t`Paste`, icon: <ClipboardPasteIcon /> };
    case 'edit-select-all':
      return { label: t`Select all`, icon: <TextSelectIcon /> };
    case 'toggle-left-bar':
      return {
        label: inCode ? t`Threads` : t`Toggle left bar`,
        icon: <PanelLeftIcon />,
        shortcut: 'left-pocket',
      };
    case 'toggle-workbench':
      return { label: t`Toggle workbench`, icon: <PanelRightIcon />, shortcut: 'right-pocket' };
    case 'toggle-rail':
      return {
        label: t`Conversation rail`,
        icon: <ChartNoAxesGanttIcon />,
        shortcut: 'conversation-runs',
      };
    case 'reload':
      return { label: t`Reload`, icon: <RefreshIcon />, shortcut: 'reload' };
    case 'zoom-reset':
      return {
        label: t`Actual size (${ph({ percent: zoomPercent })}%)`,
        icon: <ScanIcon />,
        shortcut: 'zoom-reset',
      };
    case 'zoom-in':
      return { label: t`Zoom in`, icon: <ZoomInIcon />, shortcut: 'zoom-in' };
    case 'zoom-out':
      return { label: t`Zoom out`, icon: <ZoomOutIcon />, shortcut: 'zoom-out' };
    case 'window-fullscreen':
      return { label: t`Full screen`, icon: <ExpandIcon />, shortcut: 'fullscreen' };
    case 'go-back':
      return { label: t`Back`, icon: <ArrowLeftIcon />, shortcut: 'go-back' };
    case 'go-forward':
      return { label: t`Forward`, icon: <ArrowRightIcon />, shortcut: 'go-forward' };
    case 'search':
      return { label: t`Search…`, icon: <SearchIcon />, shortcut: 'search' };
    case 'open-compute':
      return { label: t`Compute`, icon: <CpuIcon /> };
    case 'switch-machine':
      return { label: t`Switch machine…`, icon: <ArrowLeftRightIcon />, shortcut: 'app-menu' };
    case 'connect-machine':
      return { label: t`Connect a machine…`, icon: <PlugIcon /> };
    case 'open-infrastructure':
      return { label: t`Infrastructure`, icon: <LayersIcon />, shortcut: 'infrastructure' };
    case 'window-minimize':
      return { label: t`Minimize`, icon: <MinusIcon /> };
    case 'window-maximize':
      return { label: t`Maximize`, icon: <Maximize2Icon /> };
    case 'help-docs':
      return { label: t`Documentation`, icon: <BookOpenIcon /> };
    case 'keyboard-shortcuts':
      return { label: t`Keyboard shortcuts`, icon: <KeyboardIcon />, shortcut: 'shortcuts' };
    case 'report-problem':
      return { label: t`Report a problem…`, icon: <LifeBuoyIcon /> };
    case 'check-updates':
      return { label: t`Check for updates`, icon: <CircleArrowDownIcon /> };
    case 'about':
      return {
        label: t`About ${ph({ wordmark: brand.wordmark })}`,
        icon: <InfoIcon />,
      };
    default:
      return undefined;
  }
}

const knownActions = new Set<string>(menuSpec.actions);

function runWindowItem(id: WindowItem): void {
  if (id === 'window-close') requestClosePrompt();
  else if (id === 'window-fullscreen') void runWindowAction('toggleFullscreen');
  else if (id === 'window-minimize') void runWindowAction('minimize');
  else void runWindowAction('toggleMaximize');
}

/** Runs an Edit item on the field that had focus before the menu opened. */
function runEditItem(id: EditItem, target: HTMLElement | null): void {
  target?.focus();
  if (id === 'edit-paste') {
    void navigator.clipboard
      .readText()
      .then((text) => document.execCommand('insertText', false, text))
      .catch(() => document.execCommand('paste'));
    return;
  }
  const command = {
    'edit-undo': 'undo',
    'edit-redo': 'redo',
    'edit-cut': 'cut',
    'edit-copy': 'copy',
    'edit-select-all': 'selectAll',
  }[id];
  document.execCommand(command);
}

function MenuRow({
  id,
  inCode,
  onPick,
  zoomPercent,
}: {
  id: string;
  inCode: boolean;
  onPick: (id: string, event: Event) => void;
  zoomPercent: number;
}) {
  const action = knownActions.has(id) ? (id as MenuAction) : undefined;
  const available = useMenuActionAvailable(action ?? 'about');
  const presentation = itemPresentation(id, zoomPercent, inCode);
  const keys = useShortcutPresentation(presentation?.shortcut);
  if (!presentation) return null;
  return (
    <DropdownMenuItem
      aria-keyshortcuts={keys?.aria}
      disabled={action ? !available : false}
      onSelect={(event) => onPick(id, event)}
    >
      {presentation.icon}
      {presentation.label}
      {presentation.shortcut ? (
        <DropdownMenuShortcut>
          <ShortcutKeys id={presentation.shortcut} variant="menu" />
        </DropdownMenuShortcut>
      ) : null}
    </DropdownMenuItem>
  );
}

function useDesktopVersion(): string | undefined {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    if (!inTauri()) return;
    let current = true;
    void import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then(
        (raw) => current && setVersion(displayReleaseVersion(raw)),
        () => undefined,
      );
    return () => {
      current = false;
    };
  }, []);
  return version;
}

/** The menu's foot: the product, its version and the brand's line, a link to its site. */
function AppMenuFoot() {
  const version = useDesktopVersion();
  const product = version
    ? t`${ph({ wordmark: brand.wordmark })} ${ph({ version })},`
    : t`${ph({ wordmark: brand.wordmark })},`;
  return (
    <p className="px-2 pt-1.5 pb-1 text-meta text-muted-foreground">
      {product}{' '}
      {brand.homeUrl ? (
        <ExternalLink
          className="underline underline-offset-2 hover:text-foreground"
          href={brand.homeUrl}
        >
          {brand.tagline}
        </ExternalLink>
      ) : (
        brand.tagline
      )}
    </p>
  );
}

/**
 * The ☰ button and its menu: File, Edit, View, Go, Machine, Window and Help,
 * each opening to the right. A bare Alt press opens it too.
 */
export function AppMenu() {
  const [open, setOpen] = useState(false);
  const inCode = routeChunkForPath(useLiveLocation().pathname) === 'code';
  const desktopZoom = useDesktopZoom();
  // Edit items act on the field that had focus before the menu took it.
  const editTarget = useRef<HTMLElement | null>(null);
  const pendingEdit = useRef<EditItem | null>(null);
  useAppMenuRequests(() => setOpen(true));
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && !target.closest('[data-slot=app-menu], [data-app-menu-trigger]')) {
        editTarget.current = target;
      }
    };
    window.addEventListener('focusin', remember);
    return () => window.removeEventListener('focusin', remember);
  }, []);
  if (!drawsWindowControls()) return null;

  const pick = (id: string) => {
    if (id.startsWith('edit-')) pendingEdit.current = id as EditItem;
    else if (id.startsWith('window-')) runWindowItem(id as WindowItem);
    else if (knownActions.has(id)) dispatchMenuAction(id as MenuAction);
  };
  const zoomPercent = Math.round(desktopZoom.zoom * 100);
  return (
    <DropdownMenu modal={false} onOpenChange={setOpen} open={open}>
      <NamedTooltip label={t`Menu`}>
        <DropdownMenuTrigger asChild>
          <HeaderIconButton
            data-app-menu-trigger=""
            icon={<MenuIcon />}
            label={t`Menu`}
            tooltip={false}
          />
        </DropdownMenuTrigger>
      </NamedTooltip>
      <DropdownMenuContent
        align="start"
        className="w-[190px]"
        data-slot="app-menu"
        onCloseAutoFocus={(event) => {
          const edit = pendingEdit.current;
          if (!edit) return;
          pendingEdit.current = null;
          event.preventDefault();
          runEditItem(edit, editTarget.current);
        }}
      >
        {menuSpec.menus.map((menu) => (
          <DropdownMenuSub key={menu.title}>
            <DropdownMenuSubTrigger>
              {menuIcons[menu.title]}
              {menuTitle(menu.title)}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-60">
              {menu.items.map((id, index) =>
                id === '-' ? (
                  <DropdownMenuSeparator key={`separator-${index}`} />
                ) : (
                  <MenuRow
                    id={id}
                    inCode={inCode}
                    key={id}
                    onPick={(item, event) => {
                      if (item.startsWith('zoom-')) event.preventDefault();
                      pick(item);
                    }}
                    zoomPercent={zoomPercent}
                  />
                ),
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
        <DropdownMenuSeparator />
        <AppMenuFoot />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
