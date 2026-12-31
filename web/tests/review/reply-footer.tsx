import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  ClioRepository,
  type Artifact,
  type SessionReviewSnapshot,
} from '@clio/core/v3';
import '../../src/index.css';
import '../../src/lib/shortcuts/view-kit';
import { ForcedTheme } from '../../src/theme/forced-theme';
import { ArchiveConnectionProvider } from '../../src/providers/connection-provider';
import { AppearanceProvider } from '../../src/providers/appearance-provider';
import { RepositoryOverrideProvider } from '../../src/providers/repository-override';
import { ArchiveTransport } from '../../src/lib/session-export/archive-transport';
import { ReplyFooter } from '../../src/components/clio/reply-footer';
import { PresentationNavigation } from '../../src/components/clio/presentation-navigation';
import {
  ClioWorkbench,
  type ClioWorkbenchOpenRequest,
} from '../../src/components/clio/workbench';
import type { GroundedMessageSource } from '../../src/lib/grounded-message-sources';
import type { ReplyBrowserTab } from '../../src/lib/reply-browser-tabs';
import { activateLocale } from '../../src/i18n/runtime';
import { applyDocumentLocale } from '../../src/i18n/locales';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';

const WORKSPACE_ID = 'ws_reply_footer_review';
const SESSION_ID = 'sess_reply_footer_review';

// Crisp inline SVG-encoded image data URLs for real <img> thumbnail verification.
const THUMB_POLAR =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" stop-color="#1f4e5f"/><stop offset="100%" stop-color="#5fa8a0"/>' +
      '</linearGradient></defs>' +
      '<rect width="40" height="40" fill="url(#g)"/>' +
      '<path d="M4 30 Q14 10 24 18 T36 8" fill="none" stroke="#f5f1e8" stroke-width="2.5"/>' +
      '</svg>',
  );
const THUMB_VORTICITY =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">' +
      '<rect width="40" height="40" fill="#2a3548"/>' +
      '<circle cx="20" cy="20" r="12" fill="none" stroke="#e0a458" stroke-width="2.5"/>' +
      '</svg>',
  );

const NOW = Date.now();
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

function makeArtifact(
  id: string,
  name: string,
  media_type: string,
  size: number,
  version: number,
  ageMins: number,
): Artifact {
  return {
    id,
    name,
    media_type,
    size,
    version,
    created_at: minsAgo(ageMins),
    session_id: SESSION_ID,
    workspace_id: WORKSPACE_ID,
    uri: `artifact://${WORKSPACE_ID}/${name}@v${version}`,
    session_relation: 'produced',
  };
}

const CASE1_FILES: Artifact[] = [
  makeArtifact('art_c1_1', 'cp_polar_re240k.png', 'image/png', 184_320, 2, 12),
];

const CASE2_FILES: Artifact[] = [
  makeArtifact('art_c2_1', 'cp_polar_re240k.png', 'image/png', 184_320, 2, 12),
  makeArtifact('art_c2_2', 'vorticity_slice_t125.png', 'image/png', 241_600, 1, 14),
  makeArtifact('art_c2_3', 'polar_summary.csv', 'text/csv', 48_910, 3, 12),
  makeArtifact('art_c2_4', 'wing_section_report.pdf', 'application/pdf', 912_400, 1, 11),
  makeArtifact('art_c2_5', 'wing_wake_t125.vtk', 'application/octet-stream', 14_200_000, 1, 15),
  makeArtifact('art_c2_6', 'postprocess_polar.py', 'text/x-python', 6_420, 2, 16),
];

const CASE2_SOURCES: GroundedMessageSource[] = [
  {
    href: 'https://ntrs.nasa.gov/citations/19930091843',
    title: 'NACA 4412 wind-tunnel polar, Abbott & von Doenhoff',
    description: 'ntrs.nasa.gov',
    kind: 'web',
  },
  {
    href: 'workspace-file:/studies/wing/xfoil_notes.md',
    title: 'XFOIL v6.99 transition model notes',
    description: 'studies/wing/xfoil_notes.md',
    kind: 'file',
  },
  {
    href: 'workspace-file:/studies/wing/grid_convergence.csv',
    title: 'Grid convergence study (L1–L3)',
    description: 'studies/wing/grid_convergence.csv',
    kind: 'file',
  },
  {
    href: 'https://www.incompact3d.com/docs/boundary-conditions',
    title: 'Xcompact3d inflow/outflow boundary conditions',
    description: 'incompact3d.com',
    kind: 'web',
  },
  {
    href: 'memory://mem_ares_partition',
    title: 'Ares Slurm partition default: compute-zen4',
    kind: 'memory',
  },
  {
    href: 'memory://mem_polar_outputs',
    title: 'Prefer CSV + PNG outputs for polar sweeps',
    kind: 'memory',
  },
  {
    href: 'memory://mem_reynolds_target',
    title: 'Baseline wing campaign target Re = 2.4e5',
    kind: 'memory',
  },
  {
    href: 'memory://mem_paraview_pvsm',
    title: 'Save ParaView camera presets in views/',
    kind: 'memory',
  },
];

const CASE3_FILES: Artifact[] = Array.from({ length: 20 }, (_, i) => {
  const idx = i + 1;
  if (i === 0) {
    return makeArtifact(
      `art_c3_${idx}`,
      'sweep_cl_cd_envelope.png',
      'image/png',
      215_040,
      4,
      8,
    );
  }
  if (i === 1) {
    return makeArtifact(
      `art_c3_${idx}`,
      'alpha_sweep_metrics.csv',
      'text/csv',
      128_500,
      4,
      8,
    );
  }
  if (i === 2) {
    return makeArtifact(
      `art_c3_${idx}`,
      'campaign_summary.pdf',
      'application/pdf',
      1_420_000,
      2,
      7,
    );
  }
  const exts: Array<[string, string]> = [
    ['csv', 'text/csv'],
    ['png', 'image/png'],
    ['vtk', 'application/octet-stream'],
    ['py', 'text/x-python'],
    ['json', 'application/json'],
  ];
  const [ext, mime] = exts[i % exts.length]!;
  return makeArtifact(
    `art_c3_${idx}`,
    `wing_aoa_${(i * 0.5).toFixed(1)}deg.${ext}`,
    mime,
    32_000 + i * 9_100,
    1,
    10 + i,
  );
});

const CASE3_SOURCES: GroundedMessageSource[] = Array.from({ length: 9 }, (_, i) => ({
  href: `workspace-file:/studies/wing/run_${i + 1}/metrics.csv`,
  title: `Sweep batch ${i + 1} converged polar table`,
  description: `studies/wing/run_${i + 1}/metrics.csv`,
  kind: 'file' as const,
}));

const CASE4_SOURCES: GroundedMessageSource[] = [
  ...CASE2_SOURCES.slice(0, 4),
  ...CASE2_SOURCES.slice(4, 6),
];

const CASE5_TABS: ReplyBrowserTab[] = [
  {
    id: 'p2',
    pageId: 'p2',
    label: 'Exoplanet Explorer',
    url: 'http://127.0.0.1:18815/?access_token=local-demo-token',
    presentation: 'app',
    host: '127.0.0.1',
  },
  {
    id: 'p3',
    pageId: 'p3',
    label: 'NASA Exoplanet Archive Documentation',
    url: 'https://exoplanetarchive.ipac.caltech.edu/docs/API_PS_columns.html',
    presentation: 'browser',
    host: 'exoplanetarchive.ipac.caltech.edu',
  },
];

const ALL_ARTIFACTS: Artifact[] = [...CASE1_FILES, ...CASE2_FILES, ...CASE3_FILES];
const ARTIFACT_MAP = Object.fromEntries(ALL_ARTIFACTS.map((a) => [a.id, a]));

const snapshot: SessionReviewSnapshot = {
  responses: {},
  sessions: {},
  tables: {},
  failures: [],
};
const repository = new ClioRepository(new ArchiveTransport(snapshot));
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function artifactHref(artifact: Artifact): string | undefined {
  if (artifact.name === 'cp_polar_re240k.png' || artifact.name === 'sweep_cl_cd_envelope.png') {
    return THUMB_POLAR;
  }
  if (artifact.name === 'vorticity_slice_t125.png') {
    return THUMB_VORTICITY;
  }
  return undefined;
}

function ReplyFooterReview() {
  const [request, setRequest] = useState<{ key: string; request: ClioWorkbenchOpenRequest }>();
  const [workbenchOpen, setWorkbenchOpen] = useState(false);

  const openArtifact = (artifact: Artifact) => {
    setWorkbenchOpen(true);
    setRequest({ key: `art:${artifact.id}:${Date.now()}`, request: { kind: 'artifact', artifact } });
  };
  const openReplyArtifacts = (replyArtifacts: readonly Artifact[]) => {
    setWorkbenchOpen(true);
    setRequest({
      key: `more:${Date.now()}`,
      request: {
        kind: 'resources',
        section: 'artifacts',
        artifactIds: replyArtifacts.map((a) => a.id),
      },
    });
  };

  return (
    <main className="flex h-dvh min-h-0 bg-background text-foreground">
      <section className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-8 py-6">
        <PresentationNavigation.Provider
          value={{
            artifacts: ARTIFACT_MAP,
            subagents: {},
            onOpenArtifact: openArtifact,
            onOpenReplyArtifacts: openReplyArtifacts,
            artifactHref,
          }}
        >
          {/* Case 1: 1 file, no sources */}
          <article className="flex max-w-2xl flex-col gap-2 border-b border-border/60 pb-5" data-case="case-1">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Case 1 — 1 file, no sources
            </div>
            <p className="text-[14.5px] leading-relaxed text-foreground">
              Plotted the updated pressure-coefficient polar at Re = 2.4×10⁵. The laminar separation
              bubble closes cleanly by 72% chord at α = 4.5°.
            </p>
            <ReplyFooter artifacts={CASE1_FILES} onOpenArtifact={openArtifact} />
          </article>

          {/* Case 2: 6 files (2 images, CSV, PDF, VTK, .py) + 4 sources + 4 memories */}
          <article className="flex max-w-2xl flex-col gap-2 border-b border-border/60 pb-5" data-case="case-2">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Case 2 — 6 files (2 images, CSV, PDF, VTK, .py) + 4 sources + 4 memories
            </div>
            <p className="text-[14.5px] leading-relaxed text-foreground">
              Completed the NACA 4412 sweep on Ares. Lift-to-drag peaks at α = 4.5° (L/D = 78.4)
              with grid-converged drag within 0.8% of the L3 reference mesh.
            </p>
            <ReplyFooter
              artifacts={CASE2_FILES}
              onOpenArtifact={openArtifact}
              sources={CASE2_SOURCES}
            />
          </article>

          {/* Case 3: 20 files from a long study + 9 sources */}
          <article className="flex max-w-2xl flex-col gap-2 border-b border-border/60 pb-5" data-case="case-3">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Case 3 — 20 files from a long study + 9 sources
            </div>
            <p className="text-[14.5px] leading-relaxed text-foreground">
              All 20 angle-of-attack cases converged across α = 0.0° to 9.5°. Stall onset begins
              gradually past 8.5° with trailing-edge separation moving forward from 84% chord.
            </p>
            <ReplyFooter
              artifacts={CASE3_FILES}
              onOpenArtifact={openArtifact}
              sources={CASE3_SOURCES}
            />
          </article>

          {/* Case 4: Short answer with only sources */}
          <article className="flex max-w-2xl flex-col gap-2 border-b border-border/60 pb-5" data-case="case-4">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Case 4 — Short answer with only sources
            </div>
            <p className="text-[14.5px] leading-relaxed text-foreground">
              Yes — the L2 mesh already satisfies y⁺ &lt; 0.9 over the upper surface at Re = 2.4×10⁵,
              so you can reuse it without re-running the boundary-layer refinement.
            </p>
            <ReplyFooter sources={CASE4_SOURCES} />
          </article>

          {/* Case 5: Opened browser app + reference tab + file chip */}
          <article className="flex max-w-2xl flex-col gap-2 pb-4" data-case="case-5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Case 5 — Opened browser tabs (app + website) with file deliverable
            </div>
            <p className="text-[14.5px] leading-relaxed text-foreground">
              Opened Exoplanet Explorer beside the conversation with linked scatter filtering and
              saved the summary figure.
            </p>
            <ReplyFooter
              artifacts={CASE1_FILES}
              browserTabs={CASE5_TABS}
              onOpenArtifact={openArtifact}
              sessionId={SESSION_ID}
            />
          </article>
        </PresentationNavigation.Provider>
      </section>

      {workbenchOpen ? (
        <aside
          aria-label="Workbench"
          className="flex w-[360px] shrink-0 flex-col border-l border-border"
          data-slot="review-workbench"
        >
          <ClioWorkbench
            workspaceId={WORKSPACE_ID}
            sessionId={SESSION_ID}
            files={[]}
            artifacts={ALL_ARTIFACTS}
            diffs={[]}
            sessionView={<p className="p-4 text-xs text-muted-foreground">Session view</p>}
            requestedOpen={request}
            onOpenSubagent={() => undefined}
            onApplyDiff={async () => undefined}
            onRejectDiff={async () => undefined}
          />
        </aside>
      ) : null}
    </main>
  );
}

async function boot() {
  const params = new URLSearchParams(window.location.search);
  const locale = params.get('locale') || 'en';
  await activateLocale(locale);
  applyDocumentLocale(document.documentElement, locale);

  createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={client}>
      <ArchiveConnectionProvider>
        <AppearanceProvider>
          <RepositoryOverrideProvider repository={repository}>
            <MemoryRouter>
              <ForcedTheme theme="dark">
                <TooltipProvider delayDuration={100}>
                  <ReplyFooterReview />
                </TooltipProvider>
              </ForcedTheme>
            </MemoryRouter>
          </RepositoryOverrideProvider>
        </AppearanceProvider>
      </ArchiveConnectionProvider>
    </QueryClientProvider>,
  );
}

void boot();
