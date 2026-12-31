import type { ReactComponentImplementation } from '@a2ui/react/v0_9';
import { provideA2uiHost } from '@clio/view-kit/a2ui/host';
import { KERNEL_COMPONENTS as RENDERER_COMPONENTS } from '@clio/view-kit/a2ui/kernel-catalog';
import { ClioConnectCardCatalogComponent } from '@/components/clio/a2ui-connect-card';
import { ClioMcpAppCatalogComponent } from '@/components/clio/a2ui-mcp-app-catalog';
import { ClioArtifactCard } from '@/components/clio/artifact-card';
import { ClosedViewCard } from '@/components/clio/closed-view-card';
import { ContentMarkdown } from '@/components/clio/content-markdown';

provideA2uiHost({
  parts: {
    Markdown: ContentMarkdown,
    ArtifactCard: ClioArtifactCard,
    ClosedView: ClosedViewCard,
  },
});

/** The renderer's components, and the two that only the app can draw. */
export const KERNEL_COMPONENTS: ReadonlyMap<string, ReactComponentImplementation> = new Map([
  ...RENDERER_COMPONENTS,
  ...[ClioConnectCardCatalogComponent, ClioMcpAppCatalogComponent].map(
    (component) => [component.name, component] as const,
  ),
]);

export { KERNEL_FUNCTIONS } from '@clio/view-kit/a2ui/kernel-catalog';
