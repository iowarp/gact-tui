import { StateView } from './primitives/state-view';
import { plainReason } from './settings-health-reason';

/**
 * A load failure on the affected row or under its group label: what failed, a
 * plain-language reason and an inline Retry. The technical message stays in the hover title.
 */
export function SettingsLoadError({
  title,
  error,
  onRetry,
  retrying = false,
  className,
}: {
  title: string;
  error: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  const technical = error instanceof Error ? error.message : undefined;
  const reason = plainReason(error);
  return (
    <StateView
      action={onRetry ? { label: 'Retry', disabled: retrying, onClick: onRetry } : undefined}
      className={className}
      kind="error"
      size="row"
      title={
        <span title={technical ?? `${title} ${reason}`}>
          <span>{title}</span> <span>{reason}</span>
        </span>
      }
    />
  );
}
