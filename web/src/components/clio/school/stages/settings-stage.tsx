import type { ClioRepository } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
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
import { createProvidersPractice } from '@/lib/school/tutorials/data/providers-data';
import { createMarketplacePractice } from '@/lib/school/tutorials/data/marketplace-data';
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

function clickVisibleSegment(root: HTMLElement | null, value: string): boolean {
  if (!root) return false;
  const candidates = root.querySelectorAll<HTMLButtonElement>(
    `button[data-segment-value="${value}"]`,
  );
  let fallback: HTMLButtonElement | undefined;
  for (const btn of candidates) {
    fallback ??= btn;
    const rect = btn.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      if (btn.getAttribute('aria-checked') !== 'true' && btn.dataset.state !== 'on') {
        btn.click();
      }
      return true;
    }
  }
  if (fallback) {
    if (fallback.getAttribute('aria-checked') !== 'true' && fallback.dataset.state !== 'on') {
      fallback.click();
    }
    return true;
  }
  return false;
}

function MarketplaceStepSync({
  stepId,
  stageRef,
  ensureMarketplaceInstalled,
  ensureMarketplaceTrusted,
  ensureConnectorEnabled,
}: {
  stepId: string;
  stageRef: RefObject<HTMLElement | null>;
  ensureMarketplaceInstalled: () => void;
  ensureMarketplaceTrusted: () => void;
  ensureConnectorEnabled: () => void;
}) {
  const queryClient = useQueryClient();

  useEffect(() => {
    const root = stageRef.current;
    if (stepId === 'install-marketplace') {
      const timer = window.setTimeout(() => {
        if (!root || root.querySelector('[data-tour="marketplace-install"]')) return;
        clickVisibleSegment(root, 'marketplaces');
        window.setTimeout(() => {
          if (root.querySelector('[data-tour="marketplace-install"]')) return;
          const addBtn = root.querySelector<HTMLButtonElement>(
            '[data-tour="extensions-add"] button:not([data-slot="split-chevron"])',
          );
          addBtn?.click();
        }, 50);
      }, 60);
      return () => window.clearTimeout(timer);
    }
    if (stepId === 'trust-marketplace') {
      root?.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click();
      ensureMarketplaceInstalled();
      void queryClient.invalidateQueries();
      const timer = window.setTimeout(() => {
        clickVisibleSegment(root, 'installed');
        clickVisibleSegment(root, 'marketplaces');
      }, 60);
      return () => window.clearTimeout(timer);
    }
    if (stepId === 'open-discover') {
      ensureMarketplaceTrusted();
      void queryClient.invalidateQueries();
    } else if (stepId === 'enable-connector') {
      ensureMarketplaceTrusted();
      void queryClient.invalidateQueries();
      const timer = window.setTimeout(() => {
        clickVisibleSegment(root, 'discover');
        window.setTimeout(() => clickVisibleSegment(root, 'connectors'), 50);
      }, 60);
      return () => window.clearTimeout(timer);
    } else if (stepId === 'review-installed') {
      ensureConnectorEnabled();
      void queryClient.invalidateQueries();
      const timer = window.setTimeout(() => {
        clickVisibleSegment(root, 'installed');
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [
    stepId,
    stageRef,
    ensureMarketplaceInstalled,
    ensureMarketplaceTrusted,
    ensureConnectorEnabled,
    queryClient,
  ]);

  return null;
}

export function MarketplaceStage({ step, stageRef, onEvent }: StageProps) {
  const dispatch = useEventSink(onEvent);

  const practice = useMemo(() => createMarketplacePractice(dispatch), [dispatch]);
  const repository = useMemo(() => createPracticeRepository(practice.transport), [practice]);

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
      sync={
        <MarketplaceStepSync
          ensureConnectorEnabled={practice.ensureConnectorEnabled}
          ensureMarketplaceInstalled={practice.ensureMarketplaceInstalled}
          ensureMarketplaceTrusted={practice.ensureMarketplaceTrusted}
          stageRef={stageRef}
          stepId={step.id}
        />
      }
    />
  );
}
