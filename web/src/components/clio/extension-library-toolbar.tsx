import {
  BoxIcon,
  LayersIcon,
  MessageSquareIcon,
  PlugIcon,
  SearchIcon,
  SparklesIcon,
  UserIcon,
} from 'lucide-react';
import { startTransition, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Input } from '@clio/view-kit/react/input';
import {
  defaultAdd,
  EXTENSION_TYPE_LABELS,
  type ExtensionType,
} from '@/lib/extension-library-entries';
import { AddIcon, CloseIcon, MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { tourAnchor } from '@/lib/school/anchors';
import { cn } from '@clio/view-kit/react/cn';
import type { ExtensionAdd } from './extension-add-dialog';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import { SplitButton } from './primitives/split-button';
import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

export type ExtensionView = 'yours' | 'discover';

const TYPE_ICONS: Record<ExtensionType, ReactNode> = {
  plugins: <LayersIcon />,
  mine: <UserIcon />,
  marketplaces: <BoxIcon />,
  mcp: <PlugIcon />,
  skills: <SparklesIcon />,
};

const TYPES = (Object.keys(EXTENSION_TYPE_LABELS) as ExtensionType[]).map((value) => ({
  value,
  label: EXTENSION_TYPE_LABELS[value],
  icon: TYPE_ICONS[value],
}));

const ADD_CHOICES: { kind: ExtensionAdd['kind']; label: string }[] = [
  // The raw connection form, for a server with no connector entry (CN12).
  { kind: 'remote', label: t`Add by URL or command` },
  { kind: 'import', label: t`Repository or host folder` },
  { kind: 'upload', label: t`Upload ZIP` },
  { kind: 'skill', label: t`Create a skill` },
  { kind: 'plugin', label: t`Compose a plugin` },
];

/**
 * Type tabs, Yours | Discover, the search field and Add (DC-D9). Where the list is wide
 * they share one line, the field taking the room between the tabs and Add; narrower (a
 * phone, or beside an open pane) the field has its own full-width line under them.
 */
export function ExtensionToolbar({
  type,
  onTypeChange,
  view,
  onViewChange,
  search,
  onSearchChange,
  onSearchSubmit,
  supported,
  compact = false,
  onAdd,
  onAddMarketplace,
  onAskPlugin,
  onStartPlugin,
}: {
  type: ExtensionType;
  onTypeChange: (type: ExtensionType) => void;
  view: ExtensionView;
  onViewChange: (view: ExtensionView) => void;
  search: string;
  onSearchChange: (search: string) => void;
  /** Enter in the field: in Discover, also search the MCP Registry for it. */
  onSearchSubmit: (search: string) => void;
  supported: boolean | undefined;
  compact?: boolean;
  onAdd: (choice: ExtensionAdd) => void;
  onAddMarketplace: () => void;
  /** A plugin of the person's own: ask the agent for it, or start from an example. */
  onAskPlugin: () => void;
  onStartPlugin: () => void;
}) {
  const mine = type === 'mine';
  return (
    <div
      className="flex min-h-[2.125rem] min-w-0 flex-wrap items-center gap-x-2 gap-y-2"
      role="toolbar"
      aria-label={t`Extensions`}
    >
      <div
        className={cn(
          'flex max-w-full min-w-0 flex-wrap items-center gap-2',
          compact && 'contents',
        )}
        {...tourAnchor('extensions-show')}
      >
        <TypeTabs onValueChange={onTypeChange} value={type} />
        <div className={cn('inline-flex', compact && 'order-2 basis-full', mine && 'hidden')}>
          <SegmentedControl
            label={t`Show`}
            onValueChange={onViewChange}
            options={[
              { value: 'yours', label: t`Installed` },
              { value: 'discover', label: t`Discover` },
            ]}
            value={view}
            wrap
          />
        </div>
      </div>
      <ExtensionSearchField
        className="order-last basis-full @[62rem]/ext:order-none @[62rem]/ext:min-w-64 @[62rem]/ext:flex-1 @[62rem]/ext:basis-auto"
        onSearchChange={onSearchChange}
        onSearchSubmit={onSearchSubmit}
        search={search}
      />
      <span
        className={cn('ml-auto inline-flex shrink-0 items-center gap-2', compact && 'order-1')}
        {...tourAnchor('extensions-add')}
      >
        {supported === false ? (
          <InfoTip label={t`Why Add is unavailable`}>
            {t`Adding or composing extensions needs a newer agent service. Existing sources can still be inspected.`}
          </InfoTip>
        ) : null}
        <SplitButton
          disabled={supported !== true}
          icon={<AddIcon aria-hidden="true" />}
          label={t`Add`}
          menuLabel={t`Add options`}
          onClick={() =>
            type === 'marketplaces'
              ? onAddMarketplace()
              : mine
                ? onStartPlugin()
                : onAdd(defaultAdd(type))
          }
          // Disabled keeps readable words; the ⓘ beside it says why.
          className="[&_button:disabled]:text-muted-foreground [&_button:disabled]:opacity-100!"
          showLabel={!compact}
          variant="outline"
        >
          {mine ? (
            <>
              <DropdownMenuItem onSelect={onAskPlugin}>
                <MessageSquareIcon aria-hidden="true" />
                {t`Ask ${ph({ agent: vocab.agent })} for a plugin`}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onStartPlugin}>
                <LayersIcon aria-hidden="true" />
                {t`Start from an example…`}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem onSelect={onAddMarketplace}>
            <BoxIcon aria-hidden="true" />
            {t`Marketplace…`}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {ADD_CHOICES.map((choice) => (
            <DropdownMenuItem
              key={choice.kind}
              onSelect={() =>
                onAdd({
                  kind: choice.kind,
                  category: type === 'marketplaces' ? undefined : mine ? 'plugins' : type,
                })
              }
            >
              {choice.label}…
            </DropdownMenuItem>
          ))}
        </SplitButton>
      </span>
    </div>
  );
}

/**
 * The search field, always shown. It keeps what is typed and hands it to the list as a
 * transition, so each key repaints the field at once and the list follows. Its clear
 * button appears only while there is text; Esc clears it too, and an empty field lets
 * Esc through to the window.
 */
function ExtensionSearchField({
  search,
  onSearchChange,
  onSearchSubmit,
  className,
}: {
  search: string;
  onSearchChange: (search: string) => void;
  onSearchSubmit: (search: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(search);
  const input = useRef<HTMLInputElement>(null);
  const change = (next: string) => {
    setDraft(next);
    startTransition(() => onSearchChange(next));
  };
  return (
    <form
      className={cn('relative flex min-w-0 items-center', className)}
      data-escape-scope=""
      data-slot="extension-search"
      onSubmit={(event) => {
        event.preventDefault();
        onSearchSubmit(draft);
      }}
      role="search"
    >
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
      />
      <Input
        aria-label={t`Search extensions`}
        className="h-7 min-w-0 pr-8 pl-7 text-xs"
        data-extension-search=""
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !draft) return;
          event.stopPropagation();
          change('');
        }}
        placeholder={t`Search plugins, connectors and skills`}
        ref={input}
        value={draft}
      />
      {draft ? (
        <IconButton
          className="absolute right-0.5 size-6"
          icon={<CloseIcon />}
          label={t`Clear search`}
          onClick={() => {
            change('');
            input.current?.focus();
          }}
          size="sm"
          type="button"
        />
      ) : null}
    </form>
  );
}

/**
 * The type tabs fold with the list's width: names, then icons named on hover,
 * then the current type and ⋯ for the rest. ← → still move through all five.
 */
function TypeTabs({
  value,
  onValueChange,
}: {
  value: ExtensionType;
  onValueChange: (value: ExtensionType) => void;
}) {
  const current = TYPES.find((row) => row.value === value) ?? TYPES[0]!;
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = TYPES.indexOf(current);
    const next =
      TYPES[(index + (event.key === 'ArrowRight' ? 1 : TYPES.length - 1)) % TYPES.length];
    if (next) onValueChange(next.value);
  };
  return (
    <>
      <div className="hidden min-w-0 @[32rem]/ext:flex" data-fold="full">
        <SegmentedControl
          label={t`Extension type`}
          onValueChange={onValueChange}
          options={TYPES}
          value={value}
        />
      </div>
      <div className="hidden min-w-0 @[22rem]/ext:flex @[32rem]/ext:hidden" data-fold="icons">
        <SegmentedControl
          iconOnly="others"
          label={t`Extension type`}
          onValueChange={onValueChange}
          options={TYPES}
          value={value}
        />
      </div>
      <div
        className="flex min-w-0 items-center gap-px @[22rem]/ext:hidden"
        data-fold="current"
        onKeyDown={step}
      >
        <SegmentedControl
          label={t`Extension type`}
          onValueChange={onValueChange}
          options={[current]}
          value={value}
        />
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton icon={<MoreIcon />} label={t`More types`} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-44">
            <DropdownMenuRadioGroup
              onValueChange={(next) => onValueChange(next as ExtensionType)}
              value={value}
            >
              {TYPES.map((row) => (
                <DropdownMenuRadioItem key={row.value} value={row.value}>
                  {row.icon}
                  {row.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
