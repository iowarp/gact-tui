import type { Artifact } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useContext, type ComponentProps } from 'react';
import type { ExtraProps } from 'streamdown';
import { documentPictureAddress } from '@clio/view-kit/markdown/document-addresses';
import { useObjectUrl } from '@clio/view-kit/react/use-object-url';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import { INLINE_PREVIEW_MAX_BYTES } from '@/lib/runtime-limits';
import { IMMUTABLE_QUERY } from '@clio/view-kit/a2ui/limits';
import { PresentationNavigation } from './presentation-navigation';
import { PluginAssetMarkdownImage } from './plugin-asset-markdown-image';
import { besideDocument, DocumentPlaceContext } from './document-place';
import { imageMediaType } from './resource-media-types';
import { useWorkspaceFileIntegrity } from './use-workspace-file-integrity';
import { ARTIFACT_IMAGE_PATH } from '@/lib/remark-artifact-images';
import { t, ph } from '@lingui/core/macro';

/** Only registered image artifacts can reach CLIO's authenticated byte transport. */
export function ArtifactMarkdownImage({
  src,
  alt,
  node: _node,
  ...props
}: ComponentProps<'img'> & ExtraProps) {
  const navigation = useContext(PresentationNavigation);
  const beside = documentPictureAddress(src);
  if (beside !== undefined) return <DocumentPicture {...props} address={beside} alt={alt} />;
  if (typeof src !== 'string' || !src.startsWith(ARTIFACT_IMAGE_PATH)) {
    return <img {...props} src={src} alt={alt} />;
  }
  let uri: string;
  try {
    uri = decodeURIComponent(src.slice(ARTIFACT_IMAGE_PATH.length));
  } catch {
    return <span>{t`Saved image reference unavailable: ${ph({ alt: alt ?? '' })}`}</span>;
  }
  if (uri.startsWith('plugin-asset://')) return <PluginAssetMarkdownImage alt={alt} uri={uri} />;
  const artifact = Object.values(navigation?.artifacts ?? {}).find(
    (candidate) => candidate.uri === uri || `artifact://${candidate.id}` === uri,
  );
  if (!artifact || !artifact.media_type.startsWith('image/')) {
    return <span>{t`Saved image reference unavailable: ${ph({ alt: alt ?? '' })}`}</span>;
  }
  return <RegisteredImage artifact={artifact} alt={alt || artifact.name} />;
}

/** A picture a document has beside it in the workspace, or in itself (`data:`). */
function DocumentPicture({
  address,
  alt,
  ...props
}: Omit<ComponentProps<'img'>, 'src'> & { address: string }) {
  const place = useContext(DocumentPlaceContext);
  const inline = address.startsWith('data:image/');
  const path = place && !inline ? besideDocument(place.path, address) : undefined;
  const { status, bytes } = useWorkspaceFileIntegrity({
    workspaceId: place?.workspaceId ?? '',
    path: path ?? '',
  });
  const url = useObjectUrl(bytes, path ? imageMediaType(path) : '');
  const src = inline ? address : url;
  if (src) return <img {...props} alt={alt} src={src} />;
  return (
    <span className="text-xs text-muted-foreground" role="note">
      {path && status === 'loading'
        ? t`Loading picture…`
        : t`Picture unavailable: ${ph({ alt: alt || address })}`}
    </span>
  );
}

function RegisteredImage({ artifact, alt }: { artifact: Artifact; alt: string }) {
  const navigation = useContext(PresentationNavigation);
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const withinBudget = artifact.size !== undefined && artifact.size <= INLINE_PREVIEW_MAX_BYTES;
  const href = navigation?.artifactHref?.(artifact);
  const bytes = useQuery({
    queryKey: queryKeys.key(
      'artifact-card-image',
      scope,
      artifact.id,
      artifact.fetch_path,
    ),
    queryFn: ({ signal }) => repository.readArtifactBytesFor(artifact, signal),
    enabled: withinBudget && !href,
    ...IMMUTABLE_QUERY,
  });
  const objectUrl = useObjectUrl(bytes.data, artifact.media_type);
  const url = href ?? objectUrl;
  return (
    <span className="block" data-slot="artifact-markdown-image">
      <button
        aria-label={t`Open ${ph({ name: artifact.name })}`}
        className="block w-full rounded-md border bg-muted/20 p-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
        disabled={!navigation?.onOpenArtifact}
        onClick={() => navigation?.onOpenArtifact?.(artifact)}
        type="button"
      >
        {url ? (
          <img alt={alt} className="max-h-80 w-full object-contain" src={url} />
        ) : (
          <span>
            {bytes.isError
              ? t`Saved image preview unavailable`
              : withinBudget
                ? t`Loading image preview…`
                : t`Open ${ph({ name: artifact.name })} to view the full image`}
          </span>
        )}
      </button>
    </span>
  );
}
