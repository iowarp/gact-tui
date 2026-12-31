import type { ReactNode } from 'react';
import { ArtifactComments } from './comments/file-comments';
import { imageRegionAnchor } from './comments/region-anchors';
import { queryKeys } from '@/lib/query-keys';
import type { Artifact, CommentTarget, WorkspaceFileEntry } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { CodeIcon, EyeIcon } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { connectionScope } from '@/lib/connection-scope';
import { artifactDetailVersionEntity } from '@/lib/session-artifacts';

import { FileTextView } from './file-text-view';
import { cadFormatOf } from './cad-file-format';
import {
  fileName,
  imageMediaType,
  isDocumentArtifact,
  isImageArtifact,
  isMarkdownArtifact,
  isSvg,
  isTextArtifact,
} from './resource-media-types';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { INLINE_PREVIEW_MAX_BYTES, VIEWER_BYTES_GC_TIME_MS } from '@/lib/runtime-limits';
import { ArtifactLineageView, type LineageActivity } from './artifact-lineage-view';
import {
  ArtifactRecoveryError,
  isMissingArtifactPayload,
  uniqueWorkspaceArtifactFile,
  verifyArtifactRecovery,
} from './artifact-custody';
import { ClioDocumentWorkspace } from './document-workspace';
import { HtmlFileInBrowser } from './html-in-browser';
import { isHtmlFile } from '@/lib/html-in-browser';
import { FileSourceView } from './file-source-view';
import {
  ResourceLoading,
  ViewerNoPreview,
  ViewerReadError,
  ViewerTooLarge,
} from './resource-states';
import { FileViewerShell } from './file-viewer-shell';
import type { FileViewerSource } from './file-viewer-source';
import { ImageResourceView } from './image-resource-view';
import { PluginFileView } from './plugin-view/plugin-file-view';
import { PluginViewerMissing } from './plugin-viewer-missing';
import { clioViewerOf, detectedMediaType, useFileViewers } from './viewer-registry';
import { StreamArtifactView } from './stream-artifact-view';
import { isStreamArtifact } from './stream-artifact';
import { DashboardResourceView } from './dashboard-view';
import { useArtifactTextProbe } from './use-text-sniff-probe';
import { ph, t } from '@lingui/core/macro';

export { WorkspaceFileView } from './workspace-file-view';
export { ImageResourceView } from './image-resource-view';
export { TextResourceView } from './workspace-text-view';

const CadFileView = lazy(() =>
  import('./cad-file-view').then((module) => ({ default: module.CadFileView })),
);

type ArtifactViewProps = {
  artifact: Artifact;
  workspaceId: string;
  files: readonly WorkspaceFileEntry[];
  onOpenArtifact?: (artifact: Artifact) => void;
  onOpenWorkspaceFile?: (path: string) => void;
  /** Opens a lineage action's row in Activity. */
  onOpenActivity?: (activity: LineageActivity) => void;
  /** The open conversation: it holds a stream's watch lease, and a plugin's viewer is in it. */
  sessionId?: string;
  /** Whatever frames the viewer already names the file. */
  showIdentity?: boolean;
};

/** An artifact in the side panel: a stream reads from clio-core, anything else is a file. */
export function ArtifactView({ sessionId, ...props }: ArtifactViewProps) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return isStreamArtifact(props.artifact) ? (
    <StreamArtifactView artifact={props.artifact} sessionId={sessionId} />
  ) : (
    <ArtifactFileView
      key={`${scope}\u0000${props.workspaceId}\u0000${props.artifact.id}`}
      scope={scope}
      sessionId={sessionId}
      {...props}
    />
  );
}

function ArtifactFileView({
  scope,
  artifact,
  workspaceId,
  files,
  onOpenArtifact,
  onOpenWorkspaceFile,
  onOpenActivity,
  sessionId,
  showIdentity,
}: ArtifactViewProps & { scope: string }) {
  const repository = useRepository();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [asText, setAsText] = useState(false);
  // This view shows one fixed version; marking again on a newer one opens that version.
  const openVersion = useMemo(
    () =>
      onOpenArtifact
        ? (target: CommentTarget) =>
            void repository
              .artifactDetail(target.artifact_id)
              .then((detail) => {
                if (!mountedRef.current) return;
                onOpenArtifact(
                  artifactDetailVersionEntity(detail, target.artifact_id, artifact.session_id),
                );
              })
              .catch((cause: unknown) => {
                if (!mountedRef.current) return;
                toast.error(cause instanceof Error ? cause.message : String(cause));
              })
        : undefined,
    [artifact.session_id, onOpenArtifact, repository],
  );
  // What the app has for the file, by its name and type, as for a workspace file.
  const isImage = isImageArtifact(artifact.media_type, artifact.name);
  const detected = detectedMediaType(artifact.name, artifact.media_type);
  const imageType = detected.startsWith('image/') ? detected : imageMediaType(artifact.name);
  // A dashboard's frame draws Render, Definition (its JSON) and Lineage.
  const dashboard =
    artifact.producer?.['designation'] === 'dashboard-report' ||
    artifact.name.endsWith('.dashboard.json');
  const clioViewer = dashboard
    ? 'dashboard'
    : !isImage && detected.startsWith('image/')
      ? undefined
      : clioViewerOf(artifact.name, isImage ? imageType : detected);
  const { id: artifactId, version } = artifact;
  const pluginFile = useMemo(
    () => (version ? { kind: 'artifact' as const, id: artifactId, version } : undefined),
    [artifactId, version],
  );
  const viewers = useFileViewers({
    workspaceId,
    name: fileName(artifact.name),
    file: pluginFile,
    clioViewer,
    sessionId,
  });
  const { missing, plugin, plainText } = viewers;
  // What CLIO shows the file with: its own viewer, unless plain text or a plugin's was picked.
  const shown = plugin || plainText ? undefined : clioViewer;
  const byPlugin = viewers.pending || plugin !== undefined || missing !== undefined;
  const cad = shown === 'cad' ? cadFormatOf(artifact.name) : undefined;
  const isDashboard = shown === 'dashboard';
  // Images with XML syntax (SVG) open rendered by default; Source is offered one click away.
  const canPreviewImage = shown === 'image';
  const isSvgArtifact = canPreviewImage && isSvg(imageType);
  const isKnownText =
    !byPlugin &&
    (plainText || (!cad && !canPreviewImage && isTextArtifact(artifact.media_type, artifact.name)));
  const isDocument =
    !byPlugin && !plainText && isDocumentArtifact(artifact.media_type, artifact.name);
  // Images and models are read whole, from the same bytes query.
  const readsBytes = !byPlugin && (canPreviewImage || cad !== undefined);
  const fallbackFile = useMemo(
    () => uniqueWorkspaceArtifactFile(artifact, workspaceId, files),
    [artifact, files, workspaceId],
  );
  const fallbackPath = fallbackFile?.path;
  const previewSize = artifact.size ?? fallbackFile?.size;
  const [previewAnyway, setPreviewAnyway] = useState(false);
  const canLoadInline =
    previewAnyway || (previewSize !== undefined && previewSize <= INLINE_PREVIEW_MAX_BYTES);
  const unknownArtifactFormat =
    !byPlugin && !cad && !asText && !isKnownText && !canPreviewImage && !isDocument;
  const canProbeArtifact = unknownArtifactFormat && (canLoadInline || Boolean(fallbackPath));
  const artifactProbe = useArtifactTextProbe({
    artifact,
    workspaceId,
    fallbackPath,
    previewSize,
    canLoadInline,
    enabled: canProbeArtifact,
  });
  const sniffedText = unknownArtifactFormat && artifactProbe.data?.isText === true;
  const canPreviewText = !byPlugin && !cad && (asText || isKnownText || sniffedText);
  const resolvedMediaType = asText || sniffedText ? 'text/plain' : artifact.media_type;
  const effectiveArtifact =
    resolvedMediaType === artifact.media_type
      ? artifact
      : { ...artifact, media_type: resolvedMediaType };
  const text = useQuery({
    queryKey: queryKeys.key('artifact-text', scope, artifact.id, fallbackPath),
    queryFn: async ({ signal }) => {
      try {
        return {
          content: await repository.readArtifactTextFor(artifact, signal),
          recovered: false,
        };
      } catch (error) {
        if (!isMissingArtifactPayload(error)) throw error;
        const recoveredPath =
          fallbackPath ??
          uniqueWorkspaceArtifactFile(
            artifact,
            workspaceId,
            (await repository.workspaceFiles(workspaceId, signal, { excludeServiceStorage: true }))
              .entries,
          )?.path;
        if (!recoveredPath) throw error;
        const bytes = await repository.readWorkspaceFileBytes(workspaceId, recoveredPath, signal);
        await verifyArtifactRecovery(artifact, bytes, recoveredPath);
        return {
          content: new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes),
          recovered: true,
          recoveredPath,
        };
      }
    },
    enabled: canPreviewText && canLoadInline && artifactProbe.data?.content === undefined,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
  const textData =
    text.data ??
    (artifactProbe.data?.isText && artifactProbe.data.content !== undefined
      ? {
          content: artifactProbe.data.content,
          recovered: Boolean(artifactProbe.data.recovered),
          recoveredPath: artifactProbe.data.recoveredPath,
        }
      : undefined);
  const image = useQuery({
    queryKey: queryKeys.key('artifact-image', scope, artifact.id, fallbackPath),
    queryFn: async ({ signal }) => {
      try {
        return { bytes: await repository.readArtifactBytesFor(artifact, signal), recovered: false };
      } catch (error) {
        if (!isMissingArtifactPayload(error)) throw error;
        const recoveredPath =
          fallbackPath ??
          uniqueWorkspaceArtifactFile(
            artifact,
            workspaceId,
            (await repository.workspaceFiles(workspaceId, signal, { excludeServiceStorage: true }))
              .entries,
          )?.path;
        if (!recoveredPath) throw error;
        const bytes = await repository.readWorkspaceFileBytes(workspaceId, recoveredPath, signal);
        await verifyArtifactRecovery(artifact, bytes, recoveredPath);
        return {
          bytes,
          recovered: true,
          recoveredPath,
        };
      }
    },
    enabled: readsBytes && canLoadInline,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
  const payloadError = text.error ?? image.error ?? artifactProbe.error;
  const currentFile =
    payloadError instanceof ArtifactRecoveryError ? payloadError.workspacePath : fallbackPath;
  const currentFileAction =
    payloadError && currentFile && onOpenWorkspaceFile ? (
      <Button
        className="m-4 w-fit"
        variant="outline"
        onClick={() => onOpenWorkspaceFile(currentFile)}
      >
        {t`Open current workspace file`}
      </Button>
    ) : null;
  const source: FileViewerSource = {
    kind: 'artifact',
    artifact: effectiveArtifact,
    workspaceId,
    verifiedWorkspacePath: textData?.recovered
      ? textData.recoveredPath
      : image.data?.recovered
        ? image.data.recoveredPath
        : artifactProbe.data?.recovered
          ? artifactProbe.data.recoveredPath
          : undefined,
    unavailable:
      payloadError instanceof ArtifactRecoveryError || isMissingArtifactPayload(payloadError),
  };
  const preview = viewers.pending ? (
    <ResourceLoading label={t`Loading ${ph({ name: artifact.name })}`} />
  ) : missing ? (
    <PluginViewerMissing plugin={missing} source={source} />
  ) : plugin && pluginFile ? (
    <PluginFileView
      file={pluginFile}
      onDecline={viewers.decline}
      sessionId={viewers.sessionId}
      viewer={plugin}
      workspaceId={workspaceId}
    />
  ) : canProbeArtifact && artifactProbe.isPending ? (
    <ResourceLoading label={t`Loading ${ph({ name: artifact.name })}`} />
  ) : canProbeArtifact && artifactProbe.error ? (
    <ViewerReadError
      error={
        artifactProbe.error instanceof ArtifactRecoveryError
          ? artifactProbe.error.message
          : t`The service remembers this result, but its saved content is no longer available. Lineage still shows where it came from.`
      }
      onRetry={() => void artifactProbe.refetch()}
    />
  ) : canPreviewText ? (
    !canLoadInline ? (
      <ViewerTooLarge onPreview={() => setPreviewAnyway(true)} size={previewSize} source={source} />
    ) : textData ? (
      isDashboard ? (
        <DashboardResourceView content={textData.content} artifactId={artifact.id} />
      ) : plainText ? (
        <ArtifactVersionComments artifact={effectiveArtifact} onOpenVersion={openVersion} text>
          <FileTextView
            name={artifact.name}
            content={textData.content}
            format="source"
            mediaType={resolvedMediaType}
          />
        </ArtifactVersionComments>
      ) : isHtmlFile(artifact.name, resolvedMediaType) ? (
        <HtmlFileInBrowser
          artifactId={artifact.id}
          content={textData.content}
          name={artifact.name}
          openOnShow
        />
      ) : isMarkdownArtifact(resolvedMediaType, artifact.name) ? (
        <FileTextView
          name={artifact.name}
          content={textData.content}
          mediaType={resolvedMediaType}
          format="markdown"
        />
      ) : (
        <ArtifactVersionComments artifact={effectiveArtifact} onOpenVersion={openVersion} text>
          <FileTextView
            name={artifact.name}
            content={textData.content}
            mediaType={resolvedMediaType}
          />
        </ArtifactVersionComments>
      )
    ) : text.error ? (
      <ViewerReadError
        error={
          text.error instanceof ArtifactRecoveryError
            ? text.error.message
            : t`The service remembers this result, but its saved content is no longer available. Lineage still shows where it came from.`
        }
        onRetry={() => void text.refetch()}
      />
    ) : (
      <ResourceLoading label={t`Loading ${ph({ name: artifact.name })}`} />
    )
  ) : cad ? (
    canLoadInline ? (
      <Suspense fallback={<ResourceLoading label={t`Loading ${ph({ name: artifact.name })}`} />}>
        <CadFileView
          bytes={image.data?.bytes}
          error={image.error?.message}
          format={cad}
          name={fileName(artifact.name)}
          onRetry={() => void image.refetch()}
          source={source}
        />
      </Suspense>
    ) : (
      <ViewerTooLarge onPreview={() => setPreviewAnyway(true)} size={previewSize} source={source} />
    )
  ) : canPreviewImage ? (
    canLoadInline ? (
      <ArtifactVersionComments
        artifact={artifact}
        onOpenVersion={openVersion}
        svg={isSvg(imageType) ? image.data?.bytes : undefined}
      >
        <ImageResourceView
          bytes={image.data?.bytes}
          error={image.error?.message}
          mediaType={imageType}
          name={artifact.name}
        />
      </ArtifactVersionComments>
    ) : (
      <ViewerTooLarge onPreview={() => setPreviewAnyway(true)} size={previewSize} source={source} />
    )
  ) : (
    <ViewerNoPreview onShowText={() => setAsText(true)} source={source} />
  );
  return (
    <FileViewerShell
      source={source}
      showIdentity={showIdentity}
      hasDocumentActions={!canPreviewImage && isDocument}
      label={t`Artifact views`}
      openWith={viewers.openWith}
      tabs={[
        {
          value: 'preview',
          label: isDashboard ? t`Render` : t`Preview`,
          icon: EyeIcon,
          content: (
            <>
              {currentFileAction}
              {plugin ? (
                preview
              ) : readsBytes ? (
                <div className="flex h-full min-h-0 flex-col gap-2">
                  <div className="min-h-0 flex-1">{preview}</div>
                  {image.data?.recovered ? (
                    <p className="shrink-0 text-xs text-muted-foreground">
                      {t`Recovered from the matching workspace file.`}
                    </p>
                  ) : null}
                </div>
              ) : isDocument ? (
                <ClioDocumentWorkspace
                  artifact={effectiveArtifact}
                  fallbackPreview={preview}
                  fallbackSource={textData?.content}
                  key={`${scope}\u0000${artifact.id}`}
                  onOpenVersion={openVersion}
                />
              ) : (
                <div className="flex h-full min-h-0 min-w-0 flex-col">
                  {/* A preview taller than the panel (a dashboard) scrolls here. */}
                  <div className="min-h-0 flex-1 overflow-auto">{preview}</div>
                  {textData?.recovered ? (
                    <p className="mt-3 text-xs text-muted-foreground">
                      {t`Recovered from the matching workspace file.`}
                    </p>
                  ) : null}
                </div>
              )}
            </>
          ),
        },
        ...(isDashboard && textData
          ? [
              {
                value: 'source',
                label: t`Definition`,
                icon: CodeIcon,
                content: <FileSourceView name={artifact.name} content={textData.content} />,
              },
            ]
          : []),
        ...(isSvgArtifact && image.data?.bytes
          ? [
              {
                value: 'source',
                label: t`Source`,
                icon: CodeIcon,
                content: (
                  <FileSourceView
                    name={artifact.name}
                    content={new TextDecoder('utf-8', { ignoreBOM: true }).decode(image.data.bytes)}
                  />
                ),
              },
            ]
          : []),
      ]}
      lineage={
        <ArtifactLineageView
          artifact={artifact}
          onOpenArtifact={onOpenArtifact}
          onOpenActivity={onOpenActivity}
        />
      }
    />
  );
}

/** An artifact takes comments when its version is known: text marks, or regions (and SVG elements) on an image. */
function ArtifactVersionComments({
  artifact,
  svg,
  text = false,
  onOpenVersion,
  children,
}: {
  artifact: Artifact;
  /** An SVG's bytes, so element marks can pick its elements. */
  svg?: Uint8Array;
  text?: boolean;
  onOpenVersion?: (target: CommentTarget) => void;
  children: ReactNode;
}) {
  if (!artifact.sha256 || !artifact.version) return <>{children}</>;
  return (
    <ArtifactComments
      artifact={{ ...artifact, sha256: artifact.sha256, version: artifact.version }}
      modes={text ? ['text'] : svg ? ['region', 'element'] : ['region']}
      onOpenVersion={onOpenVersion}
      regionAnchor={text ? undefined : imageRegionAnchor}
      svg={svg}
    >
      {children}
    </ArtifactComments>
  );
}
