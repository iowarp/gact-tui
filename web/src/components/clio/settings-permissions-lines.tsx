import type { ReactNode } from 'react';
import { StateView } from './primitives/state-view';

/** One faint line under a group label: the empty state of a list. */
export function GroupEmptyLine({ children }: { children: ReactNode }) {
  return (
    <p
      className="truncate border-b border-border/70 px-2 py-2.5 text-xs text-faint"
      title={typeof children === 'string' ? children : undefined}
    >
      {children}
    </p>
  );
}

/** A plain-language load failure under a group label, with an inline Retry. */
export function GroupErrorLine({
  children,
  onRetry,
  retrying = false,
}: {
  children: ReactNode;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <StateView
      action={{ label: retrying ? 'Retrying' : 'Retry', disabled: retrying, onClick: onRetry }}
      className="border-b border-border/70"
      kind="error"
      size="row"
      title={children}
    />
  );
}
