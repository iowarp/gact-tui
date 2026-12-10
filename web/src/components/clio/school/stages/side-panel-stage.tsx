import type { ClioRepository } from '@clio/core/v3';
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ClioWorkbench } from '@/components/clio/workbench';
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
        const width = Math.min(conv.width, Math.max(360, Math.round(conv.width * 0.52)));
        next = {
          top: conv.top,
          left: conv.right - width,
          width,
          height: conv.height,
        };
      } else {
        const width = Math.min(vw - 24, Math.max(360, Math.round(vw * 0.48)));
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
  const area = useSidePanelArea();
  const emit = useRef(onEvent);
  useLayoutEffect(() => {
    emit.current = onEvent;
  }, [onEvent]);

  const handleClickCapture = (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const interactive = target.closest(
      'button, a, li, [role="listitem"], [role="treeitem"], [role="option"], [role="tab"]',
    );
    const text = interactive?.textContent ?? target.textContent ?? '';
    if (text.includes('plot_bkl1.py')) emit.current('file-opened');
    if (text.includes('bkl1-vertical.png')) emit.current('artifact-opened');
    if (target.closest('[role="tab"]')) emit.current('tab-switched');
  };

  if (step.id === 'toggle-shortcut') return null;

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
                sessionId={SIDE_PANEL_SESSION_ID}
                sessionView={
                  <div className="p-4 text-xs text-muted-foreground">
                    {t`Activity timeline for the practice session.`}
                  </div>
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
