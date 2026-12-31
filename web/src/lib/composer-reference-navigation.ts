import type {
  Artifact,
  ClioRepository,
  SessionDiff,
  WorkspaceReference,
  WorkspaceResource,
} from '@clio/core/v3';
import { toast } from 'sonner';
import { artifactDetailEntity, artifactDetailVersionEntity } from './session-artifacts';
import { referenceKindLabel } from './composer-reference-domain';
import { ph, t } from '@lingui/core/macro';

interface ComposerReferenceNavigation {
  artifacts: readonly Artifact[];
  diffs: readonly SessionDiff[];
  openArtifact: (artifact: Artifact) => void;
  openDiff: (diff: SessionDiff) => void;
  openExternal: (uri: string) => void;
  openSession: (workspaceId: string, sessionId: string) => void;
  openWorkspaceFile: (path: string, location?: { locator?: string }) => void;
  openWorkspaceResource: (resource: WorkspaceResource) => void;
  reference: WorkspaceReference;
  repository: Pick<ClioRepository, 'artifactDetail' | 'resource'>;
  resources: Readonly<Record<string, WorkspaceResource | undefined>>;
  revealSession: () => void;
  sessionId: string;
  workspaceId: string;
}

/**
 * What navigating one reference did.
 *
 * A reference the service served can still name a destination this client
 * cannot reach — a change that has left the session, a source recorded as a
 * `file://` URI, a context record with no conversation. Those are dead ends,
 * and each one is reported rather than absorbed: revealing the open session
 * instead would read as success and leave the person looking at the wrong
 * thing.
 */
export type ComposerReferenceNavigationOutcome =
  | { status: 'opened' }
  | { status: 'unresolved'; reason: string };

const OPENED: ComposerReferenceNavigationOutcome = { status: 'opened' };

/** Open a reference and report unresolved destinations or request failures. */
export async function navigateComposerReferenceOrToast(
  options: ComposerReferenceNavigation,
): Promise<void> {
  const title = t`Could not open ${ph({ kind: referenceKindLabel(options.reference.kind) })} reference`;
  try {
    const outcome = await navigateComposerReference(options);
    if (outcome.status === 'unresolved') toast.error(title, { description: outcome.reason });
  } catch (error) {
    console.error('Could not open composer reference', options.reference, error);
    toast.error(title, {
      description:
        error instanceof Error
          ? error.message
          : t`The workspace is still available. Refresh the reference and try again.`,
    });
  }
}

function unresolved(reason: string): ComposerReferenceNavigationOutcome {
  return { reason, status: 'unresolved' };
}

/** Resolve one structured composer reference into its authoritative workspace destination. */
export async function navigateComposerReference({
  artifacts,
  diffs,
  openArtifact,
  openDiff,
  openExternal,
  openSession,
  openWorkspaceFile,
  openWorkspaceResource,
  reference,
  repository,
  resources,
  revealSession,
  sessionId,
  workspaceId,
}: ComposerReferenceNavigation): Promise<ComposerReferenceNavigationOutcome> {
  const targetWorkspaceId = stringNavigation(reference, 'workspace_id') || workspaceId;

  /** The conversation destination every session-scoped kind shares. */
  const openOwningSession = (): ComposerReferenceNavigationOutcome | undefined => {
    const targetSessionId = stringNavigation(reference, 'session_id');
    if (!targetSessionId) return undefined;
    if (targetSessionId === sessionId) {
      revealSession();
      return OPENED;
    }
    openSession(targetWorkspaceId, targetSessionId);
    return OPENED;
  };

  switch (reference.kind) {
    case 'workspace_file': {
      const path = stringNavigation(reference, 'path') || reference.id;
      if (!path) return unresolved(t`This reference names no workspace path.`);
      const locator = stringNavigation(reference, 'locator');
      if (locator) openWorkspaceFile(path, { locator });
      else openWorkspaceFile(path);
      return OPENED;
    }
    case 'resource': {
      openWorkspaceResource(
        resources[reference.id] ?? (await repository.resource(targetWorkspaceId, reference.id)),
      );
      return OPENED;
    }
    case 'artifact': {
      const existing = artifacts.find((artifact) => artifact.id === reference.id);
      if (existing) {
        openArtifact(existing);
        return OPENED;
      }
      const detail = await repository.artifactDetail(reference.id);
      // A reference names one immutable version; the record's head is the fallback.
      const exact = detail.artifact.versions.some(
        (version) => version.artifact_id === reference.id,
      );
      openArtifact(
        exact
          ? artifactDetailVersionEntity(detail, reference.id, sessionId)
          : artifactDetailEntity(detail, sessionId),
      );
      return OPENED;
    }
    case 'diff': {
      const path = stringNavigation(reference, 'path');
      const diff = diffs.find((candidate) => candidate.path === path);
      if (diff) {
        openDiff(diff);
        return OPENED;
      }
      if (path) {
        openWorkspaceFile(path);
        return OPENED;
      }
      return unresolved(
        t`This change is no longer in the session and the reference names no file.`,
      );
    }
    case 'evidence_source': {
      const resourceId = stringNavigation(reference, 'resource_id');
      if (resourceId) {
        openWorkspaceResource(
          resources[resourceId] ?? (await repository.resource(targetWorkspaceId, resourceId)),
        );
        return OPENED;
      }
      const uri = stringNavigation(reference, 'uri');
      if (/^https?:\/\//iu.test(uri)) {
        openExternal(uri);
        return OPENED;
      }
      return (
        openOwningSession() ??
        unresolved(
          uri
            ? t`This source points at ${uri}, which is not a workspace resource or a web address.`
            : t`This source names no workspace resource or address to open.`,
        )
      );
    }
    case 'context_frame':
    case 'plan':
    case 'session':
    case 'agent_run':
      return openOwningSession() ?? unresolved(t`This reference names no conversation to open.`);
    case 'plugin_item': {
      const path = stringNavigation(reference, 'path');
      if (!path) return unresolved(t`Its plugin gave no file to open.`);
      openWorkspaceFile(path);
      return OPENED;
    }
    case 'subagent':
    case 'workflow':
    case 'flow':
    case 'server':
    case 'plugin':
      // A summons names what handles the message; there is nothing to open.
      return unresolved(t`What you summoned has no page of its own.`);
    case 'unknown':
      return unresolved(t`This version of the app has no way to open this kind of reference.`);
  }
}

function stringNavigation(reference: WorkspaceReference, key: string): string {
  const value = reference.navigation[key];
  return typeof value === 'string' ? value : '';
}
