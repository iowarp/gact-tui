import { t } from '@lingui/core/macro';
import { renditionFailure } from '@/lib/document-rendition';
import { StateView } from './primitives/state-view';
import { ServiceReport } from './managed-packages-progress';

/** A document viewer's body when its PDF could not be made: why, in words, and a retry where one can help. */
export function RenditionFailureState({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const failure = renditionFailure(error);
  return (
    <StateView
      action={
        failure.canRetry === false ? undefined : { label: t`Retry preview`, onClick: onRetry }
      }
      detail={failure.detail}
      kind="error"
      size="viewer"
      title={failure.title}
    >
      {failure.technical ? <ServiceReport>{failure.technical}</ServiceReport> : null}
    </StateView>
  );
}
