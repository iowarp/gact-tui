import { renderMarkdown } from '@a2ui/markdown-it';
import { MarkdownContext, type ReactComponentImplementation } from '@a2ui/react/v0_9';
import type { SurfaceModel } from '@a2ui/web_core/v0_9';
import { useCallback } from 'react';
import { AutoDatasetSelectionProvider } from './auto-dataset-selection.js';
import { A2uiSurface } from './kernel-surface.js';
import { A2uiReferenceSessionProvider } from './reference-session.js';
import { A2uiUrlViolationProvider } from './url-guard.js';

/**
 * A surface's components, drawn from its model, with what they share: how Markdown reads, whose
 * references they resolve, the selection linked views follow, and where a refused address is
 * reported.
 */
export function SurfaceBody({
  model,
  sessionId,
}: {
  model: SurfaceModel<ReactComponentImplementation>;
  /** The conversation the surface's references are resolved in. */
  sessionId: string;
}) {
  const reportUrlViolation = useCallback(
    (componentId: string, propName: string, message: string) => {
      void model.dispatchError({
        code: 'VALIDATION_FAILED',
        path: `/${componentId}/${propName}`,
        message,
      });
    },
    [model],
  );
  return (
    <MarkdownContext.Provider value={renderMarkdown}>
      <A2uiUrlViolationProvider value={reportUrlViolation}>
        <A2uiReferenceSessionProvider value={sessionId}>
          <AutoDatasetSelectionProvider>
            <A2uiSurface surface={model} />
          </AutoDatasetSelectionProvider>
        </A2uiReferenceSessionProvider>
      </A2uiUrlViolationProvider>
    </MarkdownContext.Provider>
  );
}
