import { AlertTriangleIcon } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '@lingui/core/macro';
import { ClioStatus } from '../react/status.js';
import { TechnicalDetails } from '../react/technical-details.js';

/** A surface that cannot render, contained so the conversation stays usable. */
export function SurfaceFailure({ detail, message }: { detail?: string; message: string }) {
  return (
    <section
      aria-label={t`Interactive agent surface unavailable`}
      className="overflow-hidden rounded-xl border border-destructive/40 bg-destructive/5"
    >
      <div className="flex items-center gap-2 border-b border-destructive/30 px-4 py-2 text-xs">
        <AlertTriangleIcon aria-hidden="true" className="size-3.5 text-destructive" />
        <span className="font-medium">{t`Interactive surface unavailable`}</span>
        <ClioStatus className="ml-auto" label={t`Failed safely`} value="failed" />
      </div>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        {t`${message} The conversation remains available, and no action was taken by this view.`}
      </p>
      <TechnicalDetails
        className="border-t border-destructive/20 px-4 py-2 text-xs text-muted-foreground"
        title={t`Validation detail`}
      >
        <p className="mt-2 font-mono">{detail ?? message}</p>
      </TechnicalDetails>
    </section>
  );
}

interface SurfaceBoundaryProps {
  children: ReactNode;
}

interface SurfaceBoundaryState {
  error?: Error;
}

export class SurfaceBoundary extends Component<SurfaceBoundaryProps, SurfaceBoundaryState> {
  public override state: SurfaceBoundaryState = {};

  public static getDerivedStateFromError(error: Error): SurfaceBoundaryState {
    return { error };
  }

  public override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // The fallback is intentional containment; transport and validation tests
    // retain the detailed failure without taking down the workspace route.
  }

  public override render(): ReactNode {
    return this.state.error ? (
      <SurfaceFailure message={this.state.error.message} />
    ) : (
      this.props.children
    );
  }
}
