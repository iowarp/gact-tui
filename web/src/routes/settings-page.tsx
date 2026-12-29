import { Navigate, useNavigate } from 'react-router-dom';
import { StateView } from '@/components/clio/primitives/state-view';
import { ToolsSettingsTabs } from '@/components/clio/settings-tools-tabs';
import { t } from '@lingui/core/macro';
import { ExtensionLibrary as PluginSettings } from '@/components/clio/extension-library';
import { RelaySettings } from '@/components/clio/relay-settings';
import { AgentSettings } from '@/components/clio/settings-agents';
import { SystemSettings } from '@/components/clio/settings-operations';
import { PeersSettings } from '@/components/clio/settings-peers';
import { PermissionsSettings } from '@/components/clio/settings-permissions';
import { SecuritySettings } from '@/components/clio/settings-security';
import { ToolsSettings } from '@/components/clio/settings-tools';
import { ScheduleSettings } from '@/components/clio/settings-schedules';
import { SessionDefaultsSettings } from '@/components/clio/settings-session-defaults';
import { ExecutionHistorySettings } from '@/components/clio/settings-runtime-section';
import { FleetSettingsPanel } from '@/components/clio/settings-fleet';
import { UsageSettings } from '@/components/clio/settings-usage';
import { ModelsSettings } from '@/components/clio/settings-models';
import { ProvidersSettings } from '@/components/clio/settings-providers';
import { DataSourceSettings } from '@/components/clio/settings-data-sources';
import { WebSearchSettings } from '@/components/clio/settings-web-search';
import { GeneralSettings } from '@/components/clio/settings-general';
import { SchoolSettings } from '@/components/clio/settings-school';
import { AboutSettings } from '@/components/clio/settings-about';
import { HubAdminSettings } from '@/components/clio/settings-hub-admin';
import { ReportProblemSettingsRoute } from '@/components/clio/settings-report-problem';
import { PromptsCommandsSettings } from '@/components/clio/settings-prompts';
import { MemorySettings } from '@/components/clio/settings-memory';
import { ConnectionsSettings } from '@/components/clio/settings-connection';
import { AppearanceSettings } from '@/components/clio/settings-appearance';
import { NotificationSettings } from '@/components/clio/settings-notifications';
import { VoiceSettings } from '@/components/clio/settings-voice';
import { ProfileSettings } from '@/components/clio/settings-profile';
import { FoldersSettings } from '@/components/clio/settings-folders';

export function SettingsSection({
  section,
  sessionId,
  workspaceId,
}: {
  section: string;
  sessionId?: string;
  workspaceId?: string;
}) {
  if (section === 'connections') return <ConnectionsSettings />;
  if (section === 'data-sources') return <DataSourceSettings />;
  if (section === 'web-search') return <WebSearchSettings />;
  if (section === 'session-defaults') return <SessionDefaultsSettings />;
  if (section === 'runtime' || section === 'browser')
    return <ExecutionHistorySettings initialSessionId={sessionId} />;
  if (section === 'models' || section === 'fleet')
    return (
      <div className="flex flex-col">
        <ModelsSettings />
        <div data-settings-anchor="fleet">
          <FleetSettingsPanel />
        </div>
      </div>
    );
  if (section === 'providers') return <ProvidersSettings />;
  if (section === 'usage') return <UsageSettings />;
  if (section === 'agents') return <AgentSettings />;
  if (section === 'plugins')
    return <PluginSettings initialWorkspaceId={workspaceId} initialSessionId={sessionId} />;
  if (section === 'peers') return <PeersSettings />;
  if (section === 'tools' || section === 'relays' || section === 'tool-permissions')
    return (
      <ToolsSettingsTabs
        key={section}
        section={section}
        tools={
          <ToolsSettings
            heading={false}
            initialSessionId={sessionId}
            initialWorkspaceId={workspaceId}
          />
        }
        remote={<RelaySettings />}
      />
    );
  if (section === 'prompts') return <PromptsCommandsSettings initialWorkspaceId={workspaceId} />;
  if (section === 'schedules') return <ScheduleSettings initialSessionId={sessionId} />;
  if (section === 'permissions') return <PermissionsSettings workspaceId={workspaceId} />;
  if (section === 'security') return <SecuritySettings />;
  if (section === 'memory') return <MemorySettings workspaceId={workspaceId} />;
  if (section === 'folders') return <FoldersSettings initialWorkspaceId={workspaceId} />;
  if (section === 'profile') return <ProfileSettings />;
  if (section === 'system') return <SystemSettings />;
  if (section === 'notifications') return <NotificationSettings />;
  if (section === 'voice') return <VoiceSettings />;
  if (section === 'school') return <SchoolSettings />;
  if (section === 'general') return <GeneralSettings />;
  if (section === 'telemetry-policy') return <Navigate replace to="/infrastructure/telemetry" />;
  if (section === 'hub-admin') return <HubAdminSettings />;
  if (section === 'about') return <AboutSettings />;
  if (section === 'report-problem') return <ReportProblemSettingsRoute />;
  if (section === 'appearance') return <AppearanceSettings />;
  return <UnknownSettingsSection section={section} />;
}

function UnknownSettingsSection({ section }: { section: string }) {
  const navigate = useNavigate();
  return (
    <StateView
      action={{
        label: t`Open General`,
        onClick: () => void navigate('/settings/general', { replace: true }),
      }}
      detail={t`“${section}” isn’t a settings page.`}
      kind="empty"
      title={t`Settings page not found`}
    />
  );
}

// The Settings window ships in this chunk, so opening Settings is one fetch.
export { SettingsWindow } from './settings-window';
