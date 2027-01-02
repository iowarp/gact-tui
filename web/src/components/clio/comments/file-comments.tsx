import type { Artifact, CommentMode, CommentTarget, DocumentAnchor } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlusIcon, MessagesSquareIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { CommentCapture, CommentToggle } from './comment-capture';
import type { Rect } from './comment-region-layer';
import { CommentSessionProvider, commentTargetKey } from './comment-session';
import { CommentThreadList } from './comment-thread-list';
import { CommentThreadsPopover } from './comment-threads-popover';
import { CommentsElsewhere } from './comments-elsewhere';
import { FrameCommentsIcon, FrameCommentsPortal, FrameCommentsUnavailable } from './frame-comments';
import { useInFrameComments } from './frame-comments-slot';
import { t } from '@lingui/core/macro';

type RegionAnchor = (rect: Rect, host: HTMLElement) => DocumentAnchor | undefined;

interface Version {
  artifactId: string;
  version: number;
  sha256: string;
}

/**
 * The file's newest known version. Registering answers once; after the agent saves the file
 * again the target query is read anew, and its newer version wins.
 */
function newest(
  registered: CommentTarget | null | undefined,
  found: CommentTarget | null | undefined,
): CommentTarget | null | undefined {
  if (!registered) return found;
  if (!found) return registered;
  return found.version > registered.version ? found : registered;
}

function Commentable({
  title,
  sessionId,
  version,
  modes,
  regionAnchor,
  svg,
  initiallyActive,
  onOpenVersion,
  children,
}: {
  title: string;
  sessionId: string;
  version: Version;
  modes: readonly CommentMode[];
  regionAnchor?: RegionAnchor;
  svg?: Uint8Array;
  initiallyActive?: boolean;
  onOpenVersion?: (target: CommentTarget) => void;
  children: ReactNode;
}) {
  const inFrame = useInFrameComments();
  const list = (
    <CommentThreadList
      artifactId={version.artifactId}
      sessionId={sessionId}
      version={version.version}
    />
  );
  return (
    <CommentSessionProvider
      initiallyActive={initiallyActive}
      onOpenVersion={onOpenVersion}
      surface={{
        title,
        modes,
        defaultMode: modes[0],
        destination: { kind: 'artifact', sessionId, ...version },
      }}
      threadList={
        inFrame ? (
          <CommentThreadsPopover
            align="start"
            beside
            className="z-[95]"
            trigger={
              <Button className="mt-2 w-full" size="sm" variant="ghost">
                <MessagesSquareIcon aria-hidden="true" />
                {t`Earlier threads`}
              </Button>
            }
          >
            {list}
          </CommentThreadsPopover>
        ) : undefined
      }
    >
      <div className="relative h-full min-h-0 min-w-0" data-slot="commentable-view">
        {inFrame ? (
          <CommentToggle />
        ) : (
          <div className="absolute top-2 left-2 z-20 flex gap-1 rounded-md bg-background/90 p-0.5 shadow-sm">
            <CommentToggle />
            <CommentThreadsPopover
              align="start"
              trigger={
                <Button aria-label={t`Comment threads`} size="sm" variant="ghost">
                  <MessagesSquareIcon aria-hidden="true" />
                </Button>
              }
            >
              {list}
            </CommentThreadsPopover>
          </div>
        )}
        <CommentCapture regionAnchor={regionAnchor} sourcePath={title} svg={svg}>
          {children}
        </CommentCapture>
      </div>
    </CommentSessionProvider>
  );
}

/**
 * Comments on an artifact version shown outside the document workspace (an image, an
 * HTML file): the toggle, the thread list and capture over the viewer.
 */
export function ArtifactComments({
  artifact,
  modes,
  regionAnchor,
  svg,
  onOpenVersion,
  children,
}: {
  artifact: { id: string; name: string; session_id: string; version: number; sha256: string };
  modes: readonly CommentMode[];
  regionAnchor?: RegionAnchor;
  svg?: Uint8Array;
  /** Open another version of the file; marking again on the newest version opens it. */
  onOpenVersion?: (target: CommentTarget) => void;
  children: ReactNode;
}) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <Commentable
      key={`${scope}\u0000${artifact.session_id}\u0000${artifact.id}`}
      modes={modes}
      onOpenVersion={onOpenVersion}
      regionAnchor={regionAnchor}
      svg={svg}
      sessionId={artifact.session_id}
      title={artifact.name}
      version={{ artifactId: artifact.id, version: artifact.version, sha256: artifact.sha256 }}
    >
      {children}
    </Commentable>
  );
}

type WorkspaceFileCommentsProps = {
  workspaceId: string;
  path: string;
  modes: readonly CommentMode[];
  regionAnchor?: RegionAnchor;
  svg?: Uint8Array;
  children: ReactNode;
};

/**
 * Comments on any file in the workspace (ledger FB22): a file the agent never registered is
 * registered as an artifact version when the person first starts commenting on it, so its
 * comments become threads like any artifact's. Outside a conversation there is nothing to
 * send comments to, and the viewer shows no comment control.
 */
export function WorkspaceFileComments(props: WorkspaceFileCommentsProps) {
  const { sessionId = '' } = useParams();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <WorkspaceFileCommentsContent
      key={`${scope}\u0000${props.workspaceId}\u0000${props.path}\u0000${sessionId}`}
      scope={scope}
      sessionId={sessionId}
      {...props}
    />
  );
}

function WorkspaceFileCommentsContent({
  scope,
  sessionId,
  workspaceId,
  path,
  modes,
  regionAnchor,
  svg,
  children,
}: WorkspaceFileCommentsProps & { scope: string; sessionId: string }) {
  const inFrame = useInFrameComments();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const [started, setStarted] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const target = useQuery({
    queryKey: commentTargetKey(scope, workspaceId, path),
    queryFn: ({ signal }) => repository.commentTarget(workspaceId, path, signal),
    enabled: Boolean(sessionId),
    retry: false,
  });
  const register = useMutation({
    mutationFn: () => repository.createCommentTarget(workspaceId, { path, session_id: sessionId }),
    onSuccess: (created) => {
      queryClient.setQueryData<CommentTarget | null>(
        commentTargetKey(scope, workspaceId, path),
        (current) => newest(created, current) ?? created,
      );
      if (mountedRef.current) setStarted(true);
    },
  });
  if (!sessionId)
    return inFrame ? (
      <>
        <FrameCommentsPortal>
          <FrameCommentsUnavailable reason={t`Open a conversation to comment`} />
        </FrameCommentsPortal>
        {children}
      </>
    ) : (
      <>{children}</>
    );
  const known = newest(register.data, target.data);
  if (!known) {
    if (inFrame)
      return (
        <>
          <FrameCommentsPortal>
            <FrameCommentsIcon
              busy={register.isPending || target.isPending}
              disabledReason={register.error?.message}
              onClick={() => register.mutate()}
            />
          </FrameCommentsPortal>
          {children}
        </>
      );
    return (
      <div className="relative h-full min-h-0 min-w-0" data-slot="commentable-view">
        <div className="absolute top-2 left-2 z-20 rounded-md bg-background/90 p-0.5 shadow-sm">
          <Button
            disabled={register.isPending || target.isPending}
            onClick={() => register.mutate()}
            size="sm"
            data-hint={register.error?.message}
            variant="ghost"
          >
            <MessageSquarePlusIcon aria-hidden="true" />
            {t`Comment`}
          </Button>
        </div>
        {children}
      </div>
    );
  }
  return (
    <Commentable
      initiallyActive={started}
      modes={modes}
      regionAnchor={regionAnchor}
      sessionId={sessionId}
      svg={svg}
      title={known.name}
      version={{ artifactId: known.artifact_id, version: known.version, sha256: known.sha256 }}
    >
      {children}
    </Commentable>
  );
}

const OFFICE_TYPES: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  doc: 'application/msword',
  dot: 'application/msword',
  rtf: 'application/rtf',
  xls: 'application/vnd.ms-excel',
  xlt: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  pot: 'application/vnd.ms-powerpoint',
  pps: 'application/vnd.ms-powerpoint',
};

/** The Office or OpenDocument media type of a file name, if it is one. */
// oxlint-disable-next-line react/only-export-components
export function officeMediaType(path: string): string | undefined {
  return OFFICE_TYPES[path.split('.').at(-1)?.toLowerCase() ?? ''];
}

type WorkspaceDocumentViewProps = {
  workspaceId: string;
  path: string;
  mediaType: string;
  fallback: ReactNode;
  /** Shown when no conversation is active: its preview. */
  noSessionFallback?: ReactNode;
  /** Shown while the file's artifact version is found or registered. */
  loading: ReactNode;
  documentView: (artifact: Artifact) => ReactNode;
};

/**
 * An Office or OpenDocument file in the workspace (ledger FB22). Its PDF rendition and its
 * comments belong to an artifact version, so in a conversation the file is registered as
 * one when it opens and shows straight away as its rendered preview, with its comments
 * and threads. Registering is idempotent: a file already registered keeps its version.
 * Outside a conversation a file shows as `noSessionFallback` (its sessionless preview), with the
 * comments it has to read; when registering fails, it reads as `fallback`, and Preview and
 * comment tries again.
 */
export function WorkspaceDocumentView(props: WorkspaceDocumentViewProps) {
  const { sessionId = '' } = useParams();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <WorkspaceDocumentViewContent
      key={`${scope}\u0000${props.workspaceId}\u0000${props.path}\u0000${sessionId}`}
      scope={scope}
      sessionId={sessionId}
      {...props}
    />
  );
}

function WorkspaceDocumentViewContent({
  scope,
  sessionId,
  workspaceId,
  path,
  mediaType,
  fallback,
  noSessionFallback,
  loading,
  documentView,
}: WorkspaceDocumentViewProps & { scope: string; sessionId: string }) {
  const inFrame = useInFrameComments();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const target = useQuery({
    queryKey: commentTargetKey(scope, workspaceId, path),
    queryFn: ({ signal }) => repository.commentTarget(workspaceId, path, signal),
    retry: false,
  });
  const register = useMutation({
    mutationFn: () => repository.createCommentTarget(workspaceId, { path, session_id: sessionId }),
    onSuccess: (created) => {
      queryClient.setQueryData<CommentTarget | null>(
        commentTargetKey(scope, workspaceId, path),
        (current) => newest(created, current) ?? created,
      );
    },
  });
  const known = newest(register.data, target.data);
  const { mutate: registerTarget } = register;
  // Open means preview: an unregistered file is registered once, as Preview and comment would.
  const autoRegister = Boolean(sessionId) && target.data === null && register.isIdle;
  useEffect(() => {
    if (autoRegister) registerTarget();
  }, [autoRegister, registerTarget]);
  if (!known && (target.isPending || (sessionId && (register.isPending || autoRegister))))
    return loading;
  // Its PDF is made in a conversation: outside one a registered file shows as any other, with the
  // comments it has.
  if (!sessionId && noSessionFallback)
    return (
      <div className="relative h-full min-h-0 min-w-0" data-slot="workspace-document-view">
        <CommentsElsewhere target={known} />
        {noSessionFallback}
      </div>
    );
  if (!known) {
    if (inFrame)
      return (
        <>
          <FrameCommentsPortal>
            {sessionId ? (
              <FrameCommentsIcon
                label={t`Preview and comment`}
                busy={register.isPending || target.isPending}
                disabledReason={register.error?.message}
                onClick={() => register.mutate()}
              />
            ) : (
              <FrameCommentsUnavailable reason={t`Open a conversation to comment`} />
            )}
          </FrameCommentsPortal>
          {fallback}
        </>
      );
    return (
      <div className="relative h-full min-h-0 min-w-0" data-slot="workspace-document-view">
        {sessionId ? (
          <div className="absolute top-2 left-2 z-20 rounded-md bg-background/90 p-0.5 shadow-sm">
            <Button
              disabled={register.isPending || target.isPending}
              onClick={() => register.mutate()}
              size="sm"
              data-hint={register.error?.message}
              variant="secondary"
            >
              <MessageSquarePlusIcon aria-hidden="true" />
              {t`Preview and comment`}
            </Button>
          </div>
        ) : null}
        {fallback}
      </div>
    );
  }
  return documentView({
    id: known.artifact_id,
    session_id: sessionId,
    workspace_id: known.workspace_id,
    name: known.name,
    media_type: mediaType,
    uri: `artifact://${known.workspace_id}/${known.name}@v${known.version}`,
    sha256: known.sha256,
    version: known.version,
  });
}
