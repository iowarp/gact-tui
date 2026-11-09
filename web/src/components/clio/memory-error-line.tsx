import { memoryErrorText } from './memory-document-helpers';
import { StateView } from './primitives/state-view';

/** A failed read in one line, with Retry. */
export function MemoryErrorLine({
  what,
  error,
  onRetry,
}: {
  /** What failed, as a sentence ("Memories could not be loaded."). */
  what: string;
  error: unknown;
  onRetry?: () => void;
}) {
  const reason = memoryErrorText(error);
  return (
    <StateView
      action={onRetry ? { label: 'Retry', onClick: onRetry } : undefined}
      kind="error"
      size="row"
      title={`${what} ${reason}`}
    />
  );
}
