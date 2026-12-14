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
import { cn } from '@/lib/utils';
import { ContentMarkdown } from './content-markdown';
import { MarkdownContentLink } from './markdown-content-link';

export function GroundedSourcesList({
  sources,
  className,
}: {
  sources: readonly GroundedMessageSource[];
  className?: string;
}) {
  if (!sources.length) return null;
  return (
    <Sources className={cn('mb-0', className)} defaultOpen>
      <SourcesTrigger count={sources.length} />
      <SourcesContent>
        {sources.map((source) => (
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
        ))}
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
};

/** Render explicit source entries as AI Elements source objects in transcript order. */
export function GroundedMessageResponse({
  additionalSources,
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

  const segments = mergeAdditionalSources(groundedMessageSegments(children), additionalSources);
  if (!segments.some((segment) => segment.kind === 'sources')) {
    return (
      <ContentMarkdown className={className} {...options}>
        {children}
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
