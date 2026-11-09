import type { Artifact } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useContext, useEffect, useRef } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { PresentationNavigation } from './presentation-navigation';
import { StateView } from './primitives/state-view';

/**
 * A small inline preview of an image artifact a tool produced (a browser screenshot),
 * read through the artifact's own fetch path. Opening it is the link beside it.
 */
export function ArtifactImagePreview({
  artifact,
  mediaType,
  label,
  onOpen,
}: {
  artifact: Artifact;
  mediaType: string;
  label: string;
  onOpen?: () => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const image = useRef<HTMLImageElement>(null);
  const href = useContext(PresentationNavigation)?.artifactHref?.(artifact);
  const bytes = useQuery({
    queryKey: ['artifact-image-preview', settings.endpoint, artifact.id],
    queryFn: ({ signal }) => repository.readArtifactBytesFor(artifact, signal),
    staleTime: Infinity,
    enabled: !href,
  });

  useEffect(() => {
    if (!bytes.data || !image.current) return;
    const url = URL.createObjectURL(new Blob([bytes.data as BlobPart], { type: mediaType }));
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [bytes.data, mediaType]);

  if (href)
    return (
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        aria-label={`Open ${label}`}
        className="block max-w-full overflow-hidden rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring"
      >
        <img src={href} alt={label} className="max-h-48 max-w-full object-contain" />
      </button>
    );
  if (bytes.isError)
    return (
      <StateView className="px-0" kind="error" size="row" title="The image could not be loaded." />
    );
  if (!bytes.data)
    return <StateView className="px-0" kind="loading" size="row" title="Loading the image…" />;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      aria-label={`Open ${label}`}
      className="block max-w-full overflow-hidden rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring"
    >
      <img ref={image} alt={label} className="max-h-48 max-w-full object-contain" />
    </button>
  );
}
