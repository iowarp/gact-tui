import { SftpSourceLogin } from './sftp-source-login';
import type { ConnectedSourceState } from '@clio/core/v3';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { UnifiedAuthControl } from './unified-auth-control';

/** Authorization values stay in this trusted form and never enter the composer draft. */
export function ConnectedSourceAuth({
  workspaceId,
  source,
  onComplete,
}: {
  workspaceId: string;
  source: ConnectedSourceState;
  onComplete: () => void;
  collectionConsent?: boolean;
}) {
  if (source.provider === 'sftp')
    return (
      <div className="space-y-3">
        <SecretStorePostureNotice />
        <SftpSourceLogin workspaceId={workspaceId} source={source} onComplete={onComplete} />
      </div>
    );
  return (
    <UnifiedAuthControl
      fallbackLabel={source.label || source.provider}
      onReady={() => onComplete()}
      subjectId={`storage:${source.provider}`}
    />
  );
}

/** Reuse the single unified auth control without creating a source. */
export function ConnectedAccountSignIn({
  provider,
  onComplete,
}: {
  provider: string;
  appUrl?: string;
  onComplete: () => void;
  /** Passed to GitHub's sign-in: ``publish`` explains writing to chosen repositories. */
  purpose?: 'read' | 'publish';
}) {
  return (
    <UnifiedAuthControl
      fallbackLabel={provider}
      onReady={() => onComplete()}
      subjectId={`storage:${provider}`}
    />
  );
}
