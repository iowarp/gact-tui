import type { ClioRepository } from '@clio/core/v3';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ClioActivityTimelineList } from '@/components/clio/activity-timeline-list';
import { ClioWorkbench, type ClioWorkbenchHandle } from '@/components/clio/workbench';
import { WorkbenchActivityProvider } from '@/components/clio/workbench-activity-source';
import { WorkspaceCanvasVisibilityProvider } from '@/components/clio/workspace-canvas-visibility';
import { createGalleryRepository } from '@/lib/gallery-repository';
import { findTourAnchor, tourAnchor } from '@/lib/school/anchors';
import { createPracticeRepository } from '@/lib/school/practice/practice-repository';
import {
  createSidePanelTransport,
  SIDE_PANEL_FILES,
  SIDE_PANEL_SESSION_ID,
  SIDE_PANEL_WORKSPACE_ID,
  sidePanelActivitySource,
  sidePanelArtifacts,
  sidePanelTimelineItems,
} from '@/lib/school/tutorials/data/side-panel-data';
import type { StageProps } from '@/lib/school/types';
import { useTheme } from '@/providers/appearance-provider';
import { PracticeLayer } from '../practice-layer';
import { useHostArea } from '../use-host-area';
import { t } from '@lingui/core/macro';

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

function useSidePanelArea(): Box | undefined {
  const realSlot = useHostArea('side-panel-area');
  const [fallback, setFallback] = useState<Box>();
  useLayoutEffect(() => {
    if (realSlot) return;
    let frame = 0;
    let current: Box | undefined;
    const tick = () => {
      const conv = findTourAnchor('conversation-area')?.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let next: Box;
      if (vw < 768) {
        next = {
          top: conv ? Math.max(0, conv.top) : 0,
          left: 0,
          width: vw,
          height: conv ? Math.max(240, conv.height) : vh,
        };
      } else if (conv && conv.width > 240 && conv.height > 240) {
        const width = Math.min(conv.width, Math.max(480, Math.round(conv.width * 0.58)));
        next = {
          top: conv.top,
          left: conv.right - width,
          width,
          height: conv.height,
        };
      } else {
        const width = Math.min(vw - 24, Math.max(480, Math.round(vw * 0.54)));
        next = { top: 24, left: vw - width - 12, width, height: vh - 48 };
      }
      if (
        current?.top !== next.top ||
        current?.left !== next.left ||
        current?.width !== next.width ||
        current?.height !== next.height
      ) {
        current = next;
        setFallback(next);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [realSlot]);
  return realSlot ?? fallback;
}

export function SidePanelStage({ step, stageRef, onEvent }: StageProps) {
  const light = !useTheme().resolvedTheme.dark;
  const repository = useMemo(
    () =>
      createGalleryRepository(createPracticeRepository(createSidePanelTransport()), {
        lightPlot: light,
      }) as ClioRepository,
    [light],
  );
  const artifacts = useMemo(() => sidePanelArtifacts(light), [light]);
  const activitySource = useMemo(() => sidePanelActivitySource(light), [light]);
  const workbenchRef = useRef<ClioWorkbenchHandle>(null);
  // Timeline rows request an open; the effect performs it so render never reads the ref.
  const [openRequest, setOpenRequest] = useState<{
    target: Parameters<ClioWorkbenchHandle['open']>[0];
  }>();
  useEffect(() => {
    if (openRequest) workbenchRef.current?.open(openRequest.target);
  }, [openRequest]);
  const timelineItems = useMemo(
    () =>
      sidePanelTimelineItems(
        (path) =>
          setOpenRequest({
            target: { kind: 'workspace-file', path, workspaceId: SIDE_PANEL_WORKSPACE_ID },
          }),
        () => {
          const plot = artifacts[0];
          if (plot) setOpenRequest({ target: { kind: 'artifact', artifact: plot } });
        },
      ),
    [artifacts],
  );
  const area = useSidePanelArea();
  const emit = useRef(onEvent);
  const stepIdRef = useRef(step.id);
  useLayoutEffect(() => {
    emit.current = onEvent;
    stepIdRef.current = step.id;
  }, [onEvent, step.id]);

  // Reconcile practice state on every step change so Next-only walks show the
  // exact list, file tab, or artifact that the step describes.
  useEffect(() => {
    const wb = workbenchRef.current;
    if (!wb) return;
    if (step.id === 'open-script') {
      wb.open({ kind: 'resources', section: 'files' });
    } else if (step.id === 'tabs') {
      wb.open({
        kind: 'workspace-file',
        path: 'scripts/plot_bkl1.py',
        workspaceId: SIDE_PANEL_WORKSPACE_ID,
      });
    } else if (step.id === 'toggle-shortcut') {
      const plot = artifacts[0];
      if (plot) wb.open({ kind: 'artifact', artifact: plot });
    }
  }, [step.id, artifacts]);

  const handleClickCapture = (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const interactive = target.closest(
      'button, a, li, [role="listitem"], [role="treeitem"], [role="option"], [role="tab"]',
    );
    const text = interactive?.textContent ?? target.textContent ?? '';
    const current = stepIdRef.current;
    if (current === 'open-script' && text.includes('plot_bkl1.py') && !target.closest('[role="tab"]')) {
      emit.current('file-opened');
    } else if (current === 'tabs' && target.closest('[role="tab"]')) {
      emit.current('tab-switched');
    } else if (current === 'artifacts' && text.includes('bkl1-vertical.png')) {
      emit.current('artifact-opened');
    }
  };

  return (
    <PracticeLayer repository={repository}>
      <WorkspaceCanvasVisibilityProvider visible={true}>
        <WorkbenchActivityProvider source={activitySource}>
          <section
            aria-label={t`Practice side panel`}
            className="pointer-events-auto fixed z-[90] flex flex-col overflow-hidden border-l border-border bg-background shadow-2xl"
            data-practice-stage=""
            onClickCapture={handleClickCapture}
            ref={stageRef}
            style={area}
            {...tourAnchor('side-panel-area')}
          >
            <header className="flex shrink-0 items-baseline gap-3 border-b border-border px-3 py-1.5">
              <h2 className="text-xs font-medium">{t`Practice side panel`}</h2>
              <p className="text-xs text-muted-foreground">{t`Sample files and artifacts. Nothing is saved.`}</p>
            </header>
            <div className="min-h-0 flex-1 overflow-hidden">
              <ClioWorkbench
                artifacts={artifacts}
                diffs={[]}
                files={SIDE_PANEL_FILES}
                onOpenSubagent={() => undefined}
                onUndoDiff={() => Promise.resolve()}
                ref={workbenchRef}
                sessionId={SIDE_PANEL_SESSION_ID}
                sessionView={
                  <ClioActivityTimelineList
                    items={timelineItems}
                    messages={[]}
                    renderHeader={(actions) => (
                      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5">
                        <span className="text-xs font-medium text-foreground">{t`Activity`}</span>
                        <div className="flex items-center gap-1">{actions}</div>
                      </div>
                    )}
                    tools={activitySource.tools}
                  />
                }
                workspaceId={SIDE_PANEL_WORKSPACE_ID}
              />
            </div>
          </section>
        </WorkbenchActivityProvider>
      </WorkspaceCanvasVisibilityProvider>
    </PracticeLayer>
  );
}
