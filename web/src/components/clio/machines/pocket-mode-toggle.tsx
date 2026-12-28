import { t } from '@lingui/core/macro';
import { CodeXmlIcon, FlaskConicalIcon } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSidebar } from '@/components/ui/sidebar';
import { connectionScope } from '@/lib/connection-scope';
import { findCodeExternalAgent, useExternalAgents } from '@/lib/external-agents';
import {
  lastWorkspaceRoute,
  rememberWorkspaceRoute,
  sessionIdFromRoute,
  workspaceIdFromRoute,
} from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { codeSessionRoute, readLastCodeSessionId } from '../code/code-api';
import { SegmentedControl } from '../primitives/segmented-control';

type PocketMode = 'science' | 'coding';

/**
 * Top-left Agent (flask) / Code (`</>`) workspace switch.
 *
 * Switching to Code opens the persistent three-pocket Code workspace without
 * creating a new session, converting an Agent conversation, or redirecting into
 * ordinary chat. Switching back to Agent restores the last Agent route for the
 * active connection.
 */
export function PocketModeToggle({
  className,
}: {
  activeSessionId?: string;
  activeWorkspaceId?: string;
  className?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const { isMobile, setOpenMobile } = useSidebar();
  const externalAgents = useExternalAgents();
  const codeAgent = findCodeExternalAgent(externalAgents.data);

  const onCodeSurface = location.pathname === '/code' || location.pathname.startsWith('/code/');
  const value: PocketMode = onCodeSurface ? 'coding' : 'science';

  const codeUnavailableReason =
    !onCodeSurface && !externalAgents.isLoading && (!codeAgent || !codeAgent.availability.available)
      ? codeAgent?.availability.message ||
        t`Code workspace is unavailable because the coding agent plugin is not active.`
      : undefined;

  const handleValueChange = (next: PocketMode) => {
    if (next === value) return;
    if (isMobile) setOpenMobile(false);

    if (next === 'coding') {
      if (location.pathname.startsWith('/workspaces/')) {
        const wsId = workspaceIdFromRoute(location.pathname);
        const sid = sessionIdFromRoute(location.pathname);
        if (wsId && sid) {
          rememberWorkspaceRoute(settings.endpoint, wsId, sid, scope);
        }
      }
      const lastCodeId = readLastCodeSessionId(scope);
      void navigate(lastCodeId ? codeSessionRoute(lastCodeId) : '/code');
      return;
    }

    const agentRoute = lastWorkspaceRoute(settings.endpoint, scope);
    void navigate(agentRoute && agentRoute !== '/' ? agentRoute : '/workspaces/ws_default/new');
  };

  return (
    <SegmentedControl<PocketMode>
      className={className}
      iconOnly
      label={t`Workspace surface`}
      onValueChange={handleValueChange}
      options={[
        {
          value: 'science',
          label: t`Agent workspace`,
          icon: <FlaskConicalIcon />,
        },
        {
          value: 'coding',
          label: t`Code workspace`,
          icon: <CodeXmlIcon />,
          unavailable: codeUnavailableReason,
        },
      ]}
      radiogroup
      size="mode"
      value={value}
    />
  );
}
