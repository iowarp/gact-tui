import {
  BookOpenIcon,
  BrainIcon,
  ChevronDownIcon,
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ExternalLink } from '@/components/ui/external-link';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { sourceKindFromHref, type GroundedSourceKind } from '@/lib/grounded-message-sources';
import { parseMarkdownContentReference } from '@/lib/markdown-content-reference';
import { cn } from '@/lib/utils';
import { ph, plural, t } from '@lingui/core/macro';

export type SourcesProps = ComponentProps<typeof Collapsible>;

export const Sources = ({ className, ...props }: SourcesProps) => (
  <Collapsible className={cn('not-prose text-xs', className)} {...props} />
);

export type SourcesTriggerProps = ComponentProps<typeof CollapsibleTrigger> & {
  count: number;
};

export const SourcesTrigger = ({ className, count, children, ...props }: SourcesTriggerProps) => (
  <CollapsibleTrigger
    className={cn(
      'group -mx-1.5 flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
      className,
    )}
    {...props}
  >
    {children ?? (
      <>
        <BookOpenIcon aria-hidden="true" className="size-3.5" />
        <span className="font-medium">
          {plural(count, { one: '# source', other: '# sources' })}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3.5 transition-transform group-data-[state=open]:rotate-180"
        />
      </>
    )}
  </CollapsibleTrigger>
);

export type SourcesContentProps = ComponentProps<typeof CollapsibleContent>;

export const SourcesContent = ({ className, children, ...props }: SourcesContentProps) => (
  <CollapsibleContent
    className={cn(
      'mt-1.5 flex w-full flex-col gap-1.5 outline-none',
      'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:animate-in data-[state=open]:slide-in-from-top-2',
      className,
    )}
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

function sourceKindLabel(kind: GroundedSourceKind): string {
  switch (kind) {
    case 'web':
      return t`Web page`;
    case 'file':
      return t`Workspace file`;
    case 'memory':
      return t`Memory`;
    case 'artifact':
      return t`Saved artifact`;
    case 'resource':
      return t`Workspace resource`;
    case 'session':
      return t`Conversation`;
    default:
      return t`Source`;
  }
}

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
        'group/source flex min-w-0 cursor-pointer items-start gap-2 rounded-md border bg-card px-2.5 py-2 text-foreground shadow-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-70 aria-disabled:hover:bg-card',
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

/** Retain the sourced source-card body when a product supplies its own link routing. */
export const SourceContent = ({
  href,
  kind,
  title,
  description,
  children,
}: Omit<SourceProps, 'asChild' | 'tooltip'>) => {
  const resolvedKind = kind ?? sourceKindFromHref(href);
  const KindIcon = SOURCE_KIND_ICONS[resolvedKind];
  const kindLabel = sourceKindLabel(resolvedKind);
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
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/source:text-foreground"
        />
        <span className="min-w-0 flex-1">
          <span className="block font-medium leading-5 [overflow-wrap:anywhere]">
            {title || href}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
            <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[11px] font-medium text-muted-foreground">
              {kindLabel}
            </span>
            {detail ? <span className="min-w-0 truncate">{detail}</span> : null}
          </span>
        </span>
        <DestinationIcon
          aria-hidden="true"
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/source:text-foreground"
        />
      </>
    )
  );
};
