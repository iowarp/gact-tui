import {
  BookOpenIcon,
  BrainIcon,
  ChevronRightIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  MessageSquareIcon,
  PackageIcon,
  PanelRightIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentProps } from 'react';
import { Slot } from 'radix-ui';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { sourceKindFromHref, type GroundedSourceKind } from '@/lib/grounded-message-sources';
import { parseMarkdownContentReference } from '@/lib/markdown-content-reference';
import { cn } from '@clio/view-kit/react/cn';
import { ph, plural, t } from '@lingui/core/macro';

export type SourcesProps = ComponentProps<typeof Collapsible>;

export const Sources = ({ className, ...props }: SourcesProps) => (
  <Collapsible className={cn('not-prose font-sans text-xs', className)} {...props} />
);

export type SourcesTriggerProps = ComponentProps<typeof CollapsibleTrigger> & {
  count: number;
  memoryCount?: number;
};

function formatSourcesSummary(sourceCount: number, memoryCount: number): string {
  if (sourceCount > 0 && memoryCount > 0) {
    const sourcesPart = plural(sourceCount, { one: '# source', other: '# sources' });
    const memoriesPart = plural(memoryCount, { one: '# memory', other: '# memories' });
    return t`Used ${ph({ sources: sourcesPart })}, ${ph({ memories: memoriesPart })}`;
  }
  if (memoryCount > 0) {
    return plural(memoryCount, { one: 'Used # memory', other: 'Used # memories' });
  }
  return plural(sourceCount, { one: 'Used # source', other: 'Used # sources' });
}

export const SourcesTrigger = ({
  className,
  count,
  memoryCount = 0,
  children,
  ...props
}: SourcesTriggerProps) => (
  <CollapsibleTrigger
    className={cn(
      'group -mx-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[state=open]:text-foreground',
      className,
    )}
    data-slot="reply-sources-trigger"
    {...props}
  >
    {children ?? (
      <>
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90"
        />
        <span className="font-medium leading-[1.35]">
          {formatSourcesSummary(count, memoryCount)}
        </span>
      </>
    )}
  </CollapsibleTrigger>
);

export type SourcesContentProps = ComponentProps<typeof CollapsibleContent>;

export const SourcesContent = ({ className, children, ...props }: SourcesContentProps) => (
  <CollapsibleContent
    className={cn(
      'mt-1 flex w-full flex-col gap-0.5 pl-4 outline-none',
      'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0',
      className,
    )}
    data-slot="reply-sources-content"
    {...props}
  >
    <TooltipProvider delayDuration={350}>{children}</TooltipProvider>
  </CollapsibleContent>
);

export type SourceProps = Omit<ComponentProps<typeof ExternalLink>, 'title'> & {
  title?: string;
  description?: string;
  kind?: GroundedSourceKind;
  tooltip?: string;
  asChild?: boolean;
};

const SOURCE_KIND_ICONS: Record<GroundedSourceKind, LucideIcon> = {
  web: GlobeIcon,
  file: FileTextIcon,
  memory: BrainIcon,
  artifact: PackageIcon,
  resource: DatabaseIcon,
  session: MessageSquareIcon,
  other: BookOpenIcon,
};

function sourceHost(href: string | undefined): string | undefined {
  if (!href || !/^https?:\/\//iu.test(href)) return undefined;
  try {
    return new URL(href).hostname.replace(/^www\./u, '');
  } catch {
    return undefined;
  }
}

function sourceFilePath(href: string | undefined): string | undefined {
  if (!href || !/^workspace-file:/iu.test(href)) return undefined;
  const parsed = parseMarkdownContentReference(href);
  if (parsed?.kind !== 'file') return undefined;
  return parsed.locator ? `${parsed.path} › ${parsed.locator}` : parsed.path;
}

function defaultSourceTooltip(kind: GroundedSourceKind, href: string | undefined): string | undefined {
  switch (kind) {
    case 'web':
      return href ? t`Open web page: ${ph({ url: href })}` : t`Open web page`;
    case 'file': {
      const path = sourceFilePath(href);
      return path ? t`Open file in side panel: ${ph({ path })}` : t`Open file in side panel`;
    }
    case 'memory':
      return t`Open in memory`;
    case 'artifact':
      return t`Open saved artifact`;
    case 'resource':
      return t`Open workspace resource`;
    case 'session':
      return t`Open conversation`;
    default:
      return href;
  }
}

export const Source = ({
  className,
  description,
  href,
  kind,
  title,
  tooltip,
  children,
  asChild = false,
  ...props
}: SourceProps) => {
  const Component = asChild ? Slot.Root : ExternalLink;
  const resolvedKind = kind ?? sourceKindFromHref(href);
  const hint = tooltip ?? defaultSourceTooltip(resolvedKind, href);
  const card = (
    <Component
      className={cn(
        'group/source flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-foreground outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-70 aria-disabled:hover:bg-transparent',
        className,
      )}
      data-source-kind={resolvedKind}
      href={href}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <SourceContent description={description} href={href} kind={resolvedKind} title={title}>
          {children}
        </SourceContent>
      )}
    </Component>
  );
  if (!hint) return card;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{card}</TooltipTrigger>
      <TooltipContent className="max-w-sm">
        <span className="min-w-0 [overflow-wrap:anywhere]">{hint}</span>
      </TooltipContent>
    </Tooltip>
  );
};

/** Retain the sourced source-row body when a product supplies its own link routing. */
export const SourceContent = ({
  href,
  kind,
  title,
  description,
  children,
}: Omit<SourceProps, 'asChild' | 'tooltip'>) => {
  const resolvedKind = kind ?? sourceKindFromHref(href);
  const KindIcon = SOURCE_KIND_ICONS[resolvedKind];
  const detail =
    description ||
    (resolvedKind === 'web' ? sourceHost(href) : undefined) ||
    (resolvedKind === 'file' ? sourceFilePath(href) : undefined);
  const DestinationIcon = resolvedKind === 'web' ? ExternalLinkIcon : PanelRightIcon;
  return (
    children ?? (
      <>
        <KindIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/source:text-foreground"
        />
        <span className="min-w-0 flex-1 truncate font-medium leading-[1.35] text-foreground">
          {title || href}
        </span>
        {detail ? (
          <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{detail}</span>
        ) : null}
        <DestinationIcon
          aria-hidden="true"
          className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/source:opacity-100 group-focus-visible/source:opacity-100"
        />
      </>
    )
  );
};
