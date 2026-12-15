import type { ClioRepository } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { SettingsNavigation, SettingsSectionPicker } from '@/components/clio/settings-navigation';
import { settingsDestinations } from '@/lib/application-destinations';
import { SettingsScopeContext, type SettingsScope } from '@/lib/settings-scope-context';
import { SettingsWindowCloseContext } from '@/lib/settings-window-close';
import { SettingsSection } from '@/routes/settings-page';
import { createPracticeRepository } from '@/lib/school/practice/practice-repository';
import { createProvidersPractice } from '@/lib/school/tutorials/data/providers-data';
import type { StageProps } from '@/lib/school/types';
import { modelPickerCatalog } from '@/components/clio/model-picker-catalog-loader';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { formatAgentScopeName } from '@/lib/settings-agent-name';
import { PracticeLayer } from '../practice-layer';
import { PracticeRouter } from '../practice-router';
import { PracticeWindow } from '../practice-window';
import { t } from '@lingui/core/macro';

function SettingsStageContent({
  initialSection,
  allowedSections,
  stageRef,
  title,
}: {
  initialSection: string;
  allowedSections: readonly string[];
  stageRef: RefObject<HTMLElement | null>;
  title?: string;
}) {
  const brandName = useSettingsBrandName();
  const practiceScope: SettingsScope = {
    group: 'Agent',
    line: t`Practice agent, scripted. Nothing is saved.`,
    place: t`Practice agent`,
  };
  const practiceScopeLabels: Record<string, string> = {
    App: t`App`,
    Workspace: t`Conversations`,
    Agent: formatAgentScopeName({ endpoint: 'http://127.0.0.1', name: brandName }),
  };
  const location = useLocation();
  const match = location.pathname.match(/^\/settings\/([^/?#]+)/);
  const activeSection = match?.[1] ?? initialSection;
  const sections = useMemo(() => settingsDestinations(false, false, brandName), [brandName]);
  const unavailable = useMemo(() => {
    const allowed = new Set(allowedSections);
    const map: Record<string, string> = {};
    for (const dest of sections) {
      if (!allowed.has(dest.id)) map[dest.id] = t`Not part of this tutorial`;
    }
    return map;
  }, [allowedSections, sections]);

  return (
    <SettingsScopeContext.Provider value={practiceScope}>
      <SettingsWindowCloseContext.Provider value={() => undefined}>
        <PracticeWindow
          stageRef={stageRef}
          subtitle={t`Scripted. Nothing is saved.`}
          title={title ?? t`Practice settings`}
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden sm:flex-row">
            <div className="flex shrink-0 items-center border-b border-border px-3 py-2 sm:hidden">
              <SettingsSectionPicker
                linkState={undefined}
                scopeLabels={practiceScopeLabels}
                section={activeSection}
                sections={sections}
                unavailable={unavailable}
              />
            </div>
            <nav
              aria-label={t`Practice settings sections`}
              className="hidden w-52 shrink-0 overflow-y-auto border-r border-border p-2 sm:block"
            >
              <SettingsNavigation
                linkState={undefined}
                scopeLabels={practiceScopeLabels}
                section={activeSection}
                sections={sections}
                unavailable={unavailable}
              />
            </nav>
            <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-4">
              <SettingsSection section={activeSection} />
            </div>
          </div>
        </PracticeWindow>
      </SettingsWindowCloseContext.Provider>
    </SettingsScopeContext.Provider>
  );
}

export function SettingsStageFrame({
  repository,
  initialSection,
  allowedSections,
  stageRef,
  title,
  sync,
}: {
  repository: ClioRepository;
  initialSection: string;
  allowedSections: readonly string[];
  stageRef: RefObject<HTMLElement | null>;
  title?: string;
  sync?: ReactNode;
}) {
  return (
    <PracticeLayer repository={repository}>
      {sync}
      <PracticeRouter initialEntries={[`/settings/${initialSection}`]}>
        <SettingsStageContent
          allowedSections={allowedSections}
          initialSection={initialSection}
          stageRef={stageRef}
          title={title}
        />
      </PracticeRouter>
    </PracticeLayer>
  );
}

function useEventSink(onEvent: (event: string) => void): (event: string) => void {
  const [sink] = useState(() => {
    let current: (event: string) => void = () => undefined;
    return {
      dispatch: (event: string) => current(event),
      set: (next: (event: string) => void) => {
        current = next;
      },
    };
  });
  useEffect(() => {
    sink.set(onEvent);
  }, [onEvent, sink]);
  return sink.dispatch;
}

function ProvidersStepSync({
  stepId,
  stageRef,
  ensureServerAdded,
  ensureServerDefault,
  ensureKeyAdded,
}: {
  stepId: string;
  stageRef: RefObject<HTMLElement | null>;
  ensureServerAdded: () => void;
  ensureServerDefault: () => void;
  ensureKeyAdded: () => void;
}) {
  const queryClient = useQueryClient();

  useEffect(() => {
    const root = stageRef.current;
    if (stepId === 'save-server') {
      const timer = window.setTimeout(() => {
        if (!root || root.querySelector('[data-tour="provider-add-server"]')) return;
        const addBtn = root.querySelector<HTMLButtonElement>(
          '[data-tour="provider-servers"] [data-slot="settings-group-add"]',
        );
        addBtn?.click();
      }, 60);
      return () => window.clearTimeout(timer);
    }
    if (stepId === 'use-server') {
      root?.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click();
      ensureServerAdded();
      void queryClient.invalidateQueries();
    } else if (stepId === 'open-cloud-picker') {
      root?.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click();
      ensureServerDefault();
      void queryClient.invalidateQueries();
    } else if (stepId === 'save-cloud-key' || stepId === 'done') {
      if (stepId === 'done') ensureKeyAdded();
      else ensureServerDefault();
      void queryClient.invalidateQueries();
      const timer = window.setTimeout(() => {
        if (!root || root.querySelector('[data-slot="popover-content"]')) return;
        const pickerBtn = root.querySelector<HTMLButtonElement>(
          '[data-tour="provider-cloud"] button[aria-haspopup="dialog"]',
        );
        pickerBtn?.click();
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [stepId, stageRef, ensureServerAdded, ensureServerDefault, ensureKeyAdded, queryClient]);

  return null;
}

export function ProvidersStage({ step, stageRef, onEvent }: StageProps) {
  const dispatch = useEventSink(onEvent);

  const practice = useMemo(() => createProvidersPractice(dispatch), [dispatch]);
  const repository = useMemo(() => createPracticeRepository(practice.transport), [practice]);

  useEffect(() => {
    void modelPickerCatalog.load();
  }, []);

  return (
    <SettingsStageFrame
      allowedSections={['providers', 'models']}
      initialSection="providers"
      repository={repository}
      stageRef={stageRef}
      sync={
        <ProvidersStepSync
          ensureKeyAdded={practice.ensureKeyAdded}
          ensureServerAdded={practice.ensureServerAdded}
          ensureServerDefault={practice.ensureServerDefault}
          stageRef={stageRef}
          stepId={step.id}
        />
      }
    />
  );
}
