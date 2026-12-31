import { useQueryClient } from '@tanstack/react-query';
import { ServerIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { t } from '@lingui/core/macro';
import { Button } from '@clio/view-kit/react/button';
import { tourAnchor } from '@/lib/school/anchors';
import { createRelayPractice } from '@/lib/school/tutorials/data/relay-data';
import type { StageProps } from '@/lib/school/types';
import { RelaySettings } from '@/components/clio/relay-settings';
import { PluginPageView } from '@/components/clio/plugin-page-view';
import { PracticeLayer } from '../practice-layer';
import { PracticeWindow } from '../practice-window';

function useEventSink(onEvent: (name: string) => void): (name: string) => void {
  const [sink] = useState(() => {
    let current = onEvent;
    return {
      update(next: (name: string) => void) {
        current = next;
      },
      emit(name: string) {
        current(name);
      },
    };
  });
  useEffect(() => {
    sink.update(onEvent);
  }, [sink, onEvent]);
  return sink.emit;
}

const POST_OPEN_STEPS = new Set(['page-action', 'done']);

function RelayStepSync({
  stepId,
  stageRef,
  ensureRemoteAdded,
  ensurePageRefreshed,
}: {
  stepId: string;
  stageRef: RefObject<HTMLElement | null>;
  ensureRemoteAdded: () => void;
  ensurePageRefreshed: () => void;
}) {
  const queryClient = useQueryClient();

  useEffect(() => {
    const root = stageRef.current;
    if (stepId === 'add-remote') {
      const timer = window.setTimeout(() => {
        if (!root || root.querySelector('[data-tour="remote-add"]')) return;
        const addBtn = root.querySelector<HTMLButtonElement>(
          '[data-tour="remote-tools"] [data-slot="settings-group-add"]',
        );
        addBtn?.click();
      }, 60);
      return () => window.clearTimeout(timer);
    }
    if (stepId === 'connected' || stepId === 'open-page') {
      const closeBtn = root?.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]');
      closeBtn?.click();
      ensureRemoteAdded();
      void queryClient.invalidateQueries();
    } else if (stepId === 'page-action') {
      ensureRemoteAdded();
    } else if (stepId === 'done') {
      ensurePageRefreshed();
      void queryClient.invalidateQueries();
    }
  }, [stepId, stageRef, ensureRemoteAdded, ensurePageRefreshed, queryClient]);

  return null;
}

export function RelayStage({ step, onEvent, stageRef }: StageProps) {
  const emit = useEventSink(onEvent);
  const practice = useMemo(() => createRelayPractice(emit), [emit]);
  const [openedOnStep, setOpenedOnStep] = useState<string | null>(null);

  const showPage = POST_OPEN_STEPS.has(step.id) || (step.id === 'open-page' && openedOnStep === step.id);

  return (
    <PracticeLayer repository={practice.repository}>
      <RelayStepSync
        ensurePageRefreshed={practice.ensurePageRefreshed}
        ensureRemoteAdded={practice.ensureRemoteAdded}
        stageRef={stageRef}
        stepId={step.id}
      />
      {showPage ? (
        <PracticeWindow
          stageRef={stageRef}
          subtitle={t`Scripted. Nothing is saved.`}
          title={t`Compute`}
        >
          <div className="flex min-h-0 flex-1 flex-col" {...tourAnchor('plugin-page')}>
            <PluginPageView page={practice.page} />
          </div>
        </PracticeWindow>
      ) : (
        <PracticeWindow
          stageRef={stageRef}
          subtitle={t`Scripted. Nothing is saved.`}
          title={t`Remote tools`}
        >
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-4">
            <RelaySettings />
            {step.id === 'open-page' ? (
              <section className="mt-6" {...tourAnchor('plugin-page')}>
                <h2 className="mb-2 text-label font-normal text-muted-foreground">
                  {t`Plugin pages`}
                </h2>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <ServerIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{t`Compute`}</div>
                      <p className="truncate text-xs text-muted-foreground">
                        {t`Inspect cluster queues and run site actions from lab-relay.`}
                      </p>
                    </div>
                  </div>
                  <Button
                    onClick={() => {
                      setOpenedOnStep(step.id);
                      emit('page-opened');
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t`Open Compute`}
                  </Button>
                </div>
              </section>
            ) : null}
          </div>
        </PracticeWindow>
      )}
    </PracticeLayer>
  );
}
