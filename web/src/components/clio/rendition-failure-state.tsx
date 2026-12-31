import { t } from '@lingui/core/macro';
import { renditionFailure } from '@/lib/document-rendition';
import { StateView } from '@clio/view-kit/react/state-view';
import { ServiceReport } from './managed-packages-progress';

/** A document viewer's body when its PDF could not be made: why, in words, and a retry where one can help. */
export function RenditionFailureState({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const failure = renditionFailure(error);
  // Nothing helps but what it says to run, so it is never cut short.
  const repair = failure.canRetry === false;
  return (
    <StateView
      action={repair ? undefined : { label: t`Retry preview`, onClick: onRetry }}
      detail={repair ? undefined : failure.detail}
      kind="error"
      size="viewer"
      title={failure.title}
    >
      {repair ? (
        <p className="max-w-[min(100%,34rem)] text-meta break-words text-muted-foreground select-text">
          {failure.detail}
        </p>
      ) : null}
      {failure.technical ? <ServiceReport>{failure.technical}</ServiceReport> : null}
    </StateView>
  );
}
