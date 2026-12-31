import { useCallback, useContext, useMemo } from 'react';
import { provideA2uiHost } from '@clio/view-kit/a2ui/host';
import { A2uiRegionCaptureContext } from './region-capture-context';
import { SurfaceAttentionContext } from './attention-context';
import { MESH_READERS } from '@/components/clio/mesh-readers';
import { PresentationNavigation } from '@/components/clio/presentation-navigation';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import {
  activeLinkBrowserHost,
  linkBrowserTooltip,
  openLink,
  signInBrowserTooltip,
} from '@/lib/open-link';
import { SelectionActionsContext } from '@/lib/selection-actions-context';
import { useConnectionSettings, useOfflineArchive } from '@/providers/connection-provider';
import { activeA2uiOpenArtifactRuntime } from './kernel-runtime';
import { activeA2uiOpenViewRuntime } from './open-view';
import { A2UI_VIEWERS_RECONNECTED_EVENT } from './viewers-reconnected';

/**
 * The app as the host of the A2UI renderer (`A2uiHost`): its repository, router and stores.
 * Every entry point imports this for its effect, with the shortcuts, before it renders; the
 * parts that only a drawn surface needs come with the app's catalog (`app-catalog.ts`).
 */
provideA2uiHost({
  useData: () => {
    const source = useRepository();
    const { settings } = useConnectionSettings();
    const scope = connectionScope(settings);
    return useMemo(() => ({ scope, source }), [scope, source]);
  },
  downloads: true,
  useOffline: useOfflineArchive,
  openLink: (url, options) => void openLink(url, options),
  opensLoopback: () => activeLinkBrowserHost() !== undefined,
  linkHint: (kind) => (kind === 'sign-in' ? signInBrowserTooltip() : linkBrowserTooltip()),
  openArtifact: (uri) => {
    const runtime = activeA2uiOpenArtifactRuntime();
    const artifact = runtime?.findArtifact(uri);
    if (!runtime || !artifact) return false;
    runtime.onOpenArtifact(artifact);
    return true;
  },
  openView: (view, selection) => {
    const runtime = activeA2uiOpenViewRuntime();
    runtime?.openView(view, selection);
    return runtime !== undefined;
  },
  useFolderLinks: () => {
    const navigation = useContext(PresentationNavigation);
    const open = navigation?.onOpenFolder;
    return open && { open, available: (path) => navigation.folderAvailable?.(path) ?? true };
  },
  useDataReference: () => {
    const registry = useContext(SelectionActionsContext);
    const attach = useCallback(
      (zone: { markdown: string; summary: string; title: string }) => {
        const target = {
          kind: 'data-surface-zone' as const,
          markdown: zone.markdown,
          summary: zone.summary,
          title: zone.title,
        };
        const actions = registry?.actionsFor(target) ?? [];
        return actions.length
          ? () => {
              for (const action of actions) action.run(target);
            }
          : undefined;
      },
      [registry],
    );
    return registry && attach;
  },
  useRegionCapture: () => useContext(A2uiRegionCaptureContext),
  useAttention: () => useContext(SurfaceAttentionContext),
  meshReaders: MESH_READERS,
  onReturn: (returned) => {
    window.addEventListener(A2UI_VIEWERS_RECONNECTED_EVENT, returned);
    return () => window.removeEventListener(A2UI_VIEWERS_RECONNECTED_EVENT, returned);
  },
  agentName: vocab.agent,
});
