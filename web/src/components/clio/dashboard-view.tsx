import { useCallback, useContext, useMemo, useState } from 'react';
import { FileCodeIcon, ImageIcon } from 'lucide-react';
import { dashboardReportSchema, type DashboardReport } from '@clio/core/v3';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { loadSessionReviewRenderer } from '@/lib/session-export/renderer-assets';
import { ClioA2UISurface } from './a2ui-surface';
import { ArtifactReferenceContext } from '@clio/view-kit/a2ui/artifact-reference-context';
import { A2uiRegionCaptureProvider, captureRenderedSurfacePng } from './a2ui-region-capture';
import { SurfaceToolbar } from '@clio/view-kit/a2ui/surface-toolbar';
import { reportUnavailablePreparedExport } from './session-export-download';
import { downloadPreparedExport } from '@clio/view-kit/a2ui/surface-export';
import { ResourceUnavailable } from './resource-states';
import { useSavedA2uiCatalogs } from '@/lib/a2ui/saved-catalogs';
import { FileViewerActionRegistry, useFileViewerActions } from '@clio/view-kit/a2ui/file-viewer-action-context';
import { visualCapturePixelRatio } from './a2ui-visual-viewer';
import { useFileViewerFacts, useFileViewerTitle } from '@clio/view-kit/a2ui/file-viewer-facts';
import { cn } from '@clio/view-kit/react/cn';
import { DashboardCaptureAction } from './dashboard-capture-action';
import { dashboardTabCount } from './dashboard-tabs';
import {
  DashboardCaptureTargetContext,
  DashboardPresentationContext,
} from '@clio/view-kit/a2ui/dashboard-presentation';
import { plural, t } from '@lingui/core/macro';

/** Open a compiled dashboard through the ordinary side-panel artifact viewer. */
export function DashboardResourceView({
  content,
  artifactId,
}: {
  content: string;
  artifactId: string;
}) {
  // Session streaming re-renders the artifact pane. Keep an unchanged saved
  // definition stable so its local controls and capture lease are not reset.
  const report = useMemo(() => {
    try {
      const parsed = dashboardReportSchema.safeParse(JSON.parse(content));
      return parsed.success ? parsed.data : undefined;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return undefined;
    }
  }, [content]);
  if (report) return <DashboardView report={report} artifactId={artifactId} />;
  return (
    <ResourceUnavailable
      label={t`Dashboard unavailable`}
      detail={t`The saved dashboard definition is invalid.`}
    />
  );
}

/** A full A2UI system: catalog navigation and bindings stay inside one shared model. */
export function DashboardView({
  report,
  artifactId,
  offline = false,
}: {
  report: DashboardReport;
  artifactId?: string;
  offline?: boolean;
}) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const surface = useMemo(() => structuredClone(report.surface), [report.surface]);
  const catalogRegistry = useSavedA2uiCatalogs(report.session_id);
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  // Inside the file frame its tab carries the title and the frame bar the tools.
  const framed = useContext(FileViewerActionRegistry) !== undefined;
  const components = report.definition.components;
  const modalTriggers = new Set(
    Array.isArray(components)
      ? components
          .filter(
            (component) =>
              component?.component === 'Modal' && typeof component.trigger === 'string',
          )
          .map((component) => component.trigger as string)
      : [],
  );
  const reference = useMemo(
    () => ({
      uri: artifactId ? `artifact://${artifactId}` : '',
      definition_path: report.definition_path,
      title: report.title,
    }),
    [artifactId, report.definition_path, report.title],
  );
  const exportHtml = useCallback(async () => {
    if (!artifactId) throw new Error('This dashboard has no saved artifact identity.');
    const snapshot = await repository.captureDashboard(report.session_id, [report.surface]);
    const prepared = await repository.prepareDashboardExport(
      report.session_id,
      artifactId,
      await loadSessionReviewRenderer(),
      snapshot,
    );
    downloadPreparedExport(
      settings.endpoint,
      prepared,
      reportUnavailablePreparedExport(prepared.filename),
    );
  }, [artifactId, report, repository, settings.endpoint]);
  const exportPng = useCallback(async () => {
    if (!root) throw new Error('The dashboard is not displayed.');
    if (!artifactId) throw new Error('This dashboard has no saved artifact identity.');
    const bounds = root.getBoundingClientRect();
    const pixels = await captureRenderedSurfacePng(
      root,
      visualCapturePixelRatio(bounds.width, bounds.height, window.devicePixelRatio || 1),
    );
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error ?? new Error('PNG encoding failed.'));
      reader.readAsDataURL(pixels);
    });
    const prepared = await repository.prepareDashboardImageExport(
      report.session_id,
      artifactId,
      encoded,
    );
    downloadPreparedExport(
      settings.endpoint,
      prepared,
      reportUnavailablePreparedExport(prepared.filename),
    );
  }, [artifactId, report.session_id, repository, root, settings.endpoint]);
  const exportFormats = useMemo(
    () => [
      { id: 'png', label: t`PNG image (displayed view)`, run: exportPng },
      { id: 'html', label: t`HTML dashboard (all tabs and data)`, run: exportHtml },
    ],
    [exportPng, exportHtml],
  );
  const fileActions = useMemo(
    () =>
      offline
        ? []
        : exportFormats.map((format) => ({
            kind: 'download' as const,
            label: format.label,
            icon: format.id === 'png' ? ImageIcon : FileCodeIcon,
            onSelect: format.run,
          })),
    [offline, exportFormats],
  );
  useFileViewerActions(fileActions);
  const tabCount = useMemo(() => dashboardTabCount(report), [report]);
  useFileViewerTitle(report.title, 'dashboards');
  useFileViewerFacts(tabCount ? [plural(tabCount, { one: '# tab', other: '# tabs' })] : undefined);
  const wholeDashboard = useCallback(
    () => ({
      title: report.title,
      // i18n-ignore: reference quoted to the agent
      summary: 'Whole dashboard',
      // i18n-ignore: reference quoted to the agent
      markdown: `**${report.title}**\nWhole dashboard.`,
      query: { report_id: report.id },
    }),
    [report.id, report.title],
  );
  const captureReference = useCallback(
    () => ({
      // i18n-ignore: reference quoted to the agent
      summary: 'Whole dashboard',
      query: { view: { report_id: report.id }, dashboard: reference },
    }),
    [reference, report.id],
  );
  const wholeTarget = useMemo(
    () =>
      root && !offline
        ? { element: root, title: report.title, componentId: 'root', reference: captureReference }
        : undefined,
    [root, offline, report.title, captureReference],
  );
  return (
    <DashboardPresentationContext.Provider value>
      <ArtifactReferenceContext.Provider value={reference}>
        <A2uiRegionCaptureProvider surface={surface}>
          <article
            ref={setRoot}
            data-slot="a2ui-dashboard"
            className={cn(
              'group @container/dashboard relative min-w-0 bg-background px-4 py-3 text-foreground',
              // A grid of stats is one row. A narrow pane stacks them, one stat per line.
              '[&_.a2ui-grid:has([data-slot=a2ui-stat]):not(:has(.a2ui-grid))]:flex [&_.a2ui-grid:has([data-slot=a2ui-stat]):not(:has(.a2ui-grid))>div]:flex-1 [&_.a2ui-grid:has([data-slot=a2ui-stat]):not(:has(.a2ui-grid))>div]:basis-0',
              '@max-[24rem]/dashboard:[&_.a2ui-grid:has([data-slot=a2ui-stat]):not(:has(.a2ui-grid))]:flex-col @max-[24rem]/dashboard:[&_.a2ui-grid:has([data-slot=a2ui-stat]):not(:has(.a2ui-grid))]:gap-1.5 @max-[24rem]/dashboard:[&_.a2ui-grid:has([data-slot=a2ui-stat]):not(:has(.a2ui-grid))>div]:basis-auto',
              !framed && 'space-y-3',
            )}
          >
            {framed ? (
              offline ? null : (
                <DashboardCaptureAction
                  target={root}
                  title={report.title}
                  reference={captureReference}
                />
              )
            ) : (
              // Without the file frame the page still needs its name and tools.
              <header className="flex min-w-0 items-center gap-2">
                <h1 className="min-w-0 flex-1 truncate text-h3 font-semibold">{report.title}</h1>
                {!offline && (
                  <SurfaceToolbar
                    floating={false}
                    capabilities={{
                      captureWholeSurface: true,
                      captureComponentId: 'root',
                      imageAttention: true,
                      buildReference: wholeDashboard,
                      exportFormats,
                    }}
                  />
                )}
              </header>
            )}
            <DashboardCaptureTargetContext.Provider value={wholeTarget}>
              <ClioA2UISurface
                surface={surface}
                catalogRegistry={catalogRegistry}
                readOnly
                captureArtifactId={artifactId}
                visualFeedback={!offline && Boolean(artifactId)}
                onRemoteAction={async ({ action }) => {
                  // Modal opens locally. Its trigger Button's required action is
                  // not a command against a live chat surface for this saved artifact.
                  if (modalTriggers.has(action.sourceComponentId)) return;
                  throw new Error('Reference this dashboard in the conversation to ask the agent.');
                }}
              />
            </DashboardCaptureTargetContext.Provider>
          </article>
        </A2uiRegionCaptureProvider>
      </ArtifactReferenceContext.Provider>
    </DashboardPresentationContext.Provider>
  );
}
