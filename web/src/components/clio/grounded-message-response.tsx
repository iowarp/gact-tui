import { ph, t } from '@lingui/core/macro';
import type { MessageResponseProps } from '@/components/ai-elements/message';
import {
  Source,
  SourceContent,
  Sources,
  SourcesContent,
  SourcesTrigger,
} from '@/components/ai-elements/sources';
import {
  groundedMessageSegments,
  type GroundedMessageSegment,
  type GroundedMessageSource,
} from '@/lib/grounded-message-sources';
import { cn } from '@clio/view-kit/react/cn';
import { ContentMarkdown } from './content-markdown';
import { MarkdownContentLink } from './markdown-content-link';

function renderSourceRow(source: GroundedMessageSource) {
  return (
    <Source
      asChild
      description={source.description}
      href={source.href}
      key={source.href}
      kind={source.kind}
      title={source.title}
      tooltip={source.tooltip}
    >
      <MarkdownContentLink href={source.href} presentation="source">
        <SourceContent
          description={source.description}
          href={source.href}
          kind={source.kind}
          title={source.title}
        />
      </MarkdownContentLink>
    </Source>
  );
}

export function GroundedSourcesList({
  sources,
  className,
  defaultOpen = false,
}: {
  sources: readonly GroundedMessageSource[];
  className?: string;
  defaultOpen?: boolean;
}) {
  if (!sources.length) return null;
  const regularSources = sources.filter((source) => source.kind !== 'memory');
  const memorySources = sources.filter((source) => source.kind === 'memory');
  return (
    <Sources className={cn('mb-0', className)} defaultOpen={defaultOpen}>
      <SourcesTrigger count={regularSources.length} memoryCount={memorySources.length} />
      <SourcesContent>
        {regularSources.map(renderSourceRow)}
        {memorySources.length > 0 ? (
          <div
            className={cn(
              'flex flex-col gap-0.5',
              regularSources.length > 0 && 'mt-1.5 border-t border-border/60 pt-1.5',
            )}
            data-slot="reply-sources-memories"
          >
            {regularSources.length > 0 ? (
              <div className="px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {t`Memories (${ph({ count: memorySources.length })})`}
              </div>
            ) : null}
            {memorySources.map(renderSourceRow)}
          </div>
        ) : null}
      </SourcesContent>
    </Sources>
  );
}

function mergeAdditionalSources(
  segments: GroundedMessageSegment[],
  additionalSources: readonly GroundedMessageSource[] | undefined,
): GroundedMessageSegment[] {
  if (!additionalSources?.length) return segments;
  const seen = new Set<string>();
  for (const segment of segments) {
    if (segment.kind === 'sources') {
      for (const source of segment.sources) seen.add(source.href);
    }
  }
  const extra = additionalSources.filter((source) => !seen.has(source.href));
  if (!extra.length) return segments;

  const lastSourcesIndex = segments.findLastIndex((segment) => segment.kind === 'sources');
  if (lastSourcesIndex >= 0) {
    return segments.map((segment, index) =>
      index === lastSourcesIndex && segment.kind === 'sources'
        ? { kind: 'sources', sources: [...segment.sources, ...extra] }
        : segment,
    );
  }
  return [...segments, { kind: 'sources', sources: extra }];
}

export type GroundedMessageResponseProps = MessageResponseProps & {
  additionalSources?: readonly GroundedMessageSource[];
  /** Omit a trailing standalone Sources segment when rendered in the shared reply footer. */
  omitTrailingSources?: boolean;
};

/** Render explicit source entries as AI Elements source objects in transcript order. */
export function GroundedMessageResponse({
  additionalSources,
  omitTrailingSources = false,
  children,
  className,
  ...options
}: GroundedMessageResponseProps) {
  if (typeof children !== 'string') {
    return (
      <div className={cn('flex w-full min-w-0 flex-col gap-3', className)}>
        <ContentMarkdown {...options}>{children}</ContentMarkdown>
        {additionalSources?.length ? <GroundedSourcesList sources={additionalSources} /> : null}
      </div>
    );
  }

  const parsedSegments = groundedMessageSegments(children);
  const trimmedSegments =
    omitTrailingSources && parsedSegments[parsedSegments.length - 1]?.kind === 'sources'
      ? parsedSegments.slice(0, -1)
      : parsedSegments;
  const segments = mergeAdditionalSources(trimmedSegments, additionalSources);
  if (!segments.some((segment) => segment.kind === 'sources')) {
    const markdownText =
      trimmedSegments.length === parsedSegments.length
        ? children
        : trimmedSegments
            .filter((segment): segment is Extract<GroundedMessageSegment, { kind: 'markdown' }> =>
              segment.kind === 'markdown',
            )
            .map((segment) => segment.text)
            .join('\n\n');
    return (
      <ContentMarkdown className={className} {...options}>
        {markdownText}
      </ContentMarkdown>
    );
  }

  return (
    <div className={cn('flex w-full min-w-0 flex-col gap-3', className)}>
      {segments.map((segment, index) =>
        segment.kind === 'markdown' ? (
          <ContentMarkdown key={`markdown:${index}`} {...options}>
            {segment.text}
          </ContentMarkdown>
        ) : (
          <GroundedSourcesList key={`sources:${index}`} sources={segment.sources} />
        ),
      )}
    </div>
  );
}
