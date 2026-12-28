import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

function WorkspaceListBootstrap() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();

  useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
    notifyOnChangeProps: [],
  });
  return null;
}

/**
 * Initiates the critical interactive queries for the active endpoint at root
 * mount so they claim HTTP/1.1 sockets before lazy route chunks and ambient
 * background reads start. Workspace list prefetch mounts only on workspace
 * routes so non-workspace routes never register unused workspace queries.
 */
export function InteractiveReadinessBootstrap() {
  const repository = useRepository();
  const { credentialsReady, hasActiveConnection = true, settings } = useConnectionSettings();
  const { pathname } = useLocation();
  const endpoint = settings.endpoint.trim();
  const scope = connectionScope(settings);
  const enabled = credentialsReady && hasActiveConnection && Boolean(endpoint);
  const includeWorkspaces = enabled && (pathname === '/' || pathname.startsWith('/workspaces/'));

  useQuery({
    queryKey: queryKeys.capabilities(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.capabilities(signal),
    enabled,
    notifyOnChangeProps: [],
  });
  useQuery({
    queryKey: queryKeys.sessionDefaults(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
    enabled,
    notifyOnChangeProps: [],
  });
  useQuery({
    queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.languageModelConfiguration(signal),
    enabled,
    notifyOnChangeProps: [],
  });
  return includeWorkspaces ? <WorkspaceListBootstrap /> : null;
}
