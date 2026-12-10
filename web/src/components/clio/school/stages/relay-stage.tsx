import { useEffect, useMemo, useState } from 'react';
import { t } from '@lingui/core/macro';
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

const PAGE_STEPS = new Set(['open-page', 'page-action', 'done']);

export function RelayStage({ step, onEvent, stageRef }: StageProps) {
  const emit = useEventSink(onEvent);
  const practice = useMemo(() => createRelayPractice(emit), [emit]);
  const showPage = PAGE_STEPS.has(step.id);

  return (
    <PracticeLayer repository={practice.repository}>
      {showPage ? (
        <PracticeWindow
          stageRef={stageRef}
          subtitle={t`Scripted. Nothing is saved.`}
          title={t`Compute`}
        >
          <div className="flex min-h-0 flex-1 flex-col" data-tour="plugin-page">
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
          </div>
        </PracticeWindow>
      )}
    </PracticeLayer>
  );
}
