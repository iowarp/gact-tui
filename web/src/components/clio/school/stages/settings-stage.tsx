import type { ClioRepository } from '@clio/core/v3';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';
import {
  SettingsNavigation,
  SettingsSectionPicker,
} from '@/components/clio/settings-navigation';
import { settingsDestinations } from '@/lib/application-destinations';
import { SettingsScopeContext, type SettingsScope } from '@/lib/settings-scope-context';
import { SettingsWindowCloseContext } from '@/lib/settings-window-close';
import { SettingsSection } from '@/routes/settings-page';
import { createPracticeRepository } from '@/lib/school/practice/practice-repository';
import { createProvidersTransport } from '@/lib/school/tutorials/data/providers-data';
import { createMarketplaceTransport } from '@/lib/school/tutorials/data/marketplace-data';
import type { StageProps } from '@/lib/school/types';
import { modelPickerCatalog } from '@/components/clio/model-picker-catalog-loader';
import { vocab } from '@/lib/brand-vocabulary';
import { PracticeLayer } from '../practice-layer';
import { PracticeRouter } from '../practice-router';
import { PracticeWindow } from '../practice-window';
import { ph, t } from '@lingui/core/macro';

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
  const practiceScope: SettingsScope = {
    group: 'Agent',
    line: t`Practice agent, scripted. Nothing is saved.`,
    place: t`Practice agent`,
  };
  const practiceScopeLabels: Record<string, string> = {
    App: t`App`,
    Workspace: t`Conversations`,
    Agent: t`${ph({ agent: vocab.agent })} local`,
  };
  const location = useLocation();
  const match = location.pathname.match(/^\/settings\/([^/?#]+)/);
  const activeSection = match?.[1] ?? initialSection;
  const sections = useMemo(() => settingsDestinations(false), []);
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
}: {
  repository: ClioRepository;
  initialSection: string;
  allowedSections: readonly string[];
  stageRef: RefObject<HTMLElement | null>;
  title?: string;
}) {
  return (
    <PracticeLayer repository={repository}>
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

export function ProvidersStage({ stageRef, onEvent }: StageProps) {
  const dispatch = useEventSink(onEvent);

  const repository = useMemo(
    () => createPracticeRepository(createProvidersTransport(dispatch)),
    [dispatch],
  );

  useEffect(() => {
    void modelPickerCatalog.load();
  }, []);

  return (
    <SettingsStageFrame
      allowedSections={['providers', 'models']}
      initialSection="providers"
      repository={repository}
      stageRef={stageRef}
    />
  );
}

export function MarketplaceStage({ stageRef, onEvent }: StageProps) {
  const dispatch = useEventSink(onEvent);

  const repository = useMemo(
    () => createPracticeRepository(createMarketplaceTransport(dispatch)),
    [dispatch],
  );

  useEffect(() => {
    const root = stageRef.current;
    if (!root) return;
    let wasOpen = Boolean(root.querySelector('[data-tour="marketplace-install"]'));
    const observer = new MutationObserver(() => {
      const isOpen = Boolean(root.querySelector('[data-tour="marketplace-install"]'));
      if (isOpen && !wasOpen) dispatch('marketplace-dialog-opened');
      wasOpen = isOpen;
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [dispatch, stageRef]);

  return (
    <SettingsStageFrame
      allowedSections={['plugins']}
      initialSection="plugins"
      repository={repository}
      stageRef={stageRef}
    />
  );
}
