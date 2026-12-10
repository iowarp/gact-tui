import type { InfrastructureTarget } from '@clio/core/v3';
import type { SshProfile } from '@/tauri/ssh-profiles';
import type {
  SshStateEvent,
  SshStepEvent,
  SshTransportStatus,
} from '@/tauri/ssh-infrastructure-transport';
import { PracticeTransport } from '../../practice/practice-transport';
import { createPracticeRepository } from '../../practice/practice-repository';
import { createPracticeDesktopHost } from '../../practice/practice-desktop-host';

export const PRACTICE_SSH_PROFILES: readonly SshProfile[] = [
  {
    name: 'lab-cluster',
    // i18n-ignore: sample SSH host profile name
    label: 'Lab cluster',
    hostname: 'cluster.example.edu',
    user: 'researcher',
    port: 22,
    identity_file: '',
    jump_hosts: [],
    platform: 'linux',
    install_root: '',
    managed: true,
  },
];

const SESSION_ID = 'practice-deploy-ssh';

function buildTarget(id: string, body: Record<string, unknown>): InfrastructureTarget {
  // i18n-ignore: sample SSH host profile name
  const label = typeof body.label === 'string' && body.label ? body.label : 'Lab cluster';
  const ssh = (body.ssh ?? {}) as Record<string, unknown>;
  return {
    id,
    kind: 'ssh',
    label,
    install_root: typeof body.install_root === 'string' ? body.install_root : '',
    ssh: {
      profile: typeof ssh.profile === 'string' ? ssh.profile : 'lab-cluster',
      host: typeof ssh.host === 'string' ? ssh.host : 'cluster.example.edu',
      user: typeof ssh.user === 'string' ? ssh.user : 'researcher',
      port: typeof ssh.port === 'number' ? ssh.port : 22,
      identity_file: typeof ssh.identity_file === 'string' ? ssh.identity_file : '',
      jump_hosts: Array.isArray(ssh.jump_hosts) ? (ssh.jump_hosts as string[]) : [],
      platform: 'linux',
    },
    transport_state: 'disconnected',
    auto_reconnect: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

export function createRemoteDeployPractice(onEvent: (name: string) => void) {
  let targets: InfrastructureTarget[] = [];
  let targetCounter = 0;
  let opCounter = 0;
  let opState: 'running' | 'succeeded' | 'cancelled' = 'running';
  let opPollCount = 0;

  let sshStatus: SshTransportStatus = {
    session_id: SESSION_ID,
    state: 'reauthentication_required',
    reused: false,
    // i18n-ignore: scripted SSH transport log
    output: 'OpenSSH connecting to researcher@cluster.example.edu...\n',
    prompt: {
      kind: 'password',
      text: 'researcher@cluster.example.edu password:',
      context: 'researcher@cluster.example.edu password:',
    },
  };

  const stateListeners = new Set<(event: SshStateEvent) => void>();
  const stepListeners = new Set<(event: SshStepEvent) => void>();

  const emitState = (event: SshStateEvent) => {
    for (const listener of stateListeners) listener(event);
  };
  const emitStep = (event: SshStepEvent) => {
    for (const listener of stepListeners) listener(event);
  };

  const transport = new PracticeTransport([
    {
      method: 'GET',
      pattern: '/v1/infrastructure/targets',
      handle: () => ({ targets }),
    },
    {
      method: 'POST',
      pattern: '/v1/infrastructure/targets',
      handle: (request) => {
        targetCounter += 1;
        const body = (request.body ?? {}) as Record<string, unknown>;
        const target = buildTarget(`practice-target-${targetCounter}`, body);
        targets = [...targets, target];
        onEvent('deploy-started');
        return target;
      },
    },
    {
      method: 'PUT',
      pattern: /^\/v1\/infrastructure\/targets\/([^/]+)$/u,
      handle: (request, match) => {
        const id = decodeURIComponent(match?.[1] ?? 'practice-target-1');
        const body = (request.body ?? {}) as Record<string, unknown>;
        const updated = buildTarget(id, body);
        targets = targets.map((t) => (t.id === id ? updated : t));
        onEvent('deploy-started');
        return updated;
      },
    },
    {
      method: 'PUT',
      pattern: /^\/v1\/infrastructure\/targets\/([^/]+)\/transport-state$/u,
      handle: (request, match) => {
        const id = decodeURIComponent(match?.[1] ?? 'practice-target-1');
        const body = (request.body ?? {}) as { state?: InfrastructureTarget['transport_state'] };
        let updated: InfrastructureTarget | undefined;
        targets = targets.map((t) => {
          if (t.id !== id) return t;
          updated = { ...t, transport_state: body.state ?? 'connected' };
          return updated;
        });
        return updated ?? buildTarget(id, {});
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/infrastructure\/services\/[^/]+\/actions$/u,
      handle: () => {
        opCounter += 1;
        opState = 'running';
        opPollCount = 0;
        const id = `practice-op-${opCounter}`;
        emitStep({
          session_id: SESSION_ID,
          request_id: `${id}-probe`,
          kind: 'probe',
          phase: 'done',
          exit_code: 0,
          // i18n-ignore: scripted SSH transport step detail
          detail: 'Linux x86_64 ready',
          started_at_ms: Date.now() - 120,
          ended_at_ms: Date.now(),
        });
        emitStep({
          session_id: SESSION_ID,
          request_id: `${id}-install`,
          kind: 'install',
          phase: 'running',
          exit_code: null,
          // i18n-ignore: scripted SSH transport step detail
          detail: 'Installing remote agent on Lab cluster',
          started_at_ms: Date.now(),
        });
        return {
          id,
          service_id: 'clio_agent',
          target_id: targets[0]?.id ?? 'practice-target-1',
          action: 'install',
          state: 'running',
          // i18n-ignore: scripted deployment progress log
          progress: 'Installing remote agent on Lab cluster',
          // i18n-ignore: scripted deployment progress log
          logs: 'Installing remote agent on Lab cluster\n',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        };
      },
    },
    {
      method: 'GET',
      pattern: /^\/v1\/infrastructure\/operations\/([^/]+)$/u,
      handle: (_request, match) => {
        const id = decodeURIComponent(match?.[1] ?? 'practice-op-1');
        opPollCount += 1;
        if (opState === 'cancelled') {
          return {
            id,
            service_id: 'clio_agent',
            target_id: targets[0]?.id ?? 'practice-target-1',
            action: 'install',
            state: 'cancelled',
            // i18n-ignore: scripted deployment progress log
            progress: 'Deployment cancelled.',
            // i18n-ignore: scripted deployment progress log
            logs: 'Deployment cancelled.\n',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          };
        }
        if (opPollCount === 1) {
          emitStep({
            session_id: SESSION_ID,
            request_id: `${id}-install`,
            kind: 'install',
            phase: 'done',
            exit_code: 0,
            // i18n-ignore: scripted SSH transport step detail
            detail: 'Runtime installed',
            ended_at_ms: Date.now(),
          });
          emitStep({
            session_id: SESSION_ID,
            request_id: `${id}-start`,
            kind: 'start',
            phase: 'running',
            exit_code: null,
            // i18n-ignore: scripted SSH transport step detail
            detail: 'Starting remote agent',
            started_at_ms: Date.now(),
          });
          return {
            id,
            service_id: 'clio_agent',
            target_id: targets[0]?.id ?? 'practice-target-1',
            action: 'install',
            state: 'running',
            // i18n-ignore: scripted deployment progress log
            progress: 'Starting remote agent',
            // i18n-ignore: scripted deployment progress log
            logs: 'Starting remote agent\n',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          };
        }
        if (opPollCount >= 2) {
          emitStep({
            session_id: SESSION_ID,
            request_id: `${id}-start`,
            kind: 'start',
            phase: 'done',
            exit_code: 0,
            // i18n-ignore: scripted SSH transport step detail
            detail: 'Remote agent listening on port 8100',
            ended_at_ms: Date.now(),
          });
          emitStep({
            session_id: SESSION_ID,
            request_id: `${id}-tunnel`,
            kind: 'tunnel',
            phase: 'done',
            exit_code: 0,
            // i18n-ignore: scripted SSH transport step detail
            detail: 'Private tunnel ready',
            started_at_ms: Date.now() - 80,
            ended_at_ms: Date.now(),
          });
          opState = 'succeeded';
        }
        return {
          id,
          service_id: 'clio_agent',
          target_id: targets[0]?.id ?? 'practice-target-1',
          action: 'install',
          state: opState,
          // i18n-ignore: scripted deployment progress log
          progress: 'Remote agent is running on Lab cluster.',
          // i18n-ignore: scripted deployment progress log
          logs: 'Remote agent is running on Lab cluster.\n',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        };
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/infrastructure\/operations\/([^/]+)\/cancel$/u,
      handle: (_request, match) => {
        const id = decodeURIComponent(match?.[1] ?? 'practice-op-1');
        opState = 'cancelled';
        return {
          id,
          service_id: 'clio_agent',
          target_id: targets[0]?.id ?? 'practice-target-1',
          action: 'install',
          state: 'cancelled',
          // i18n-ignore: scripted deployment progress log
          progress: 'Deployment cancelled.',
          // i18n-ignore: scripted deployment progress log
          logs: 'Deployment cancelled.\n',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        };
      },
    },
    {
      method: 'GET',
      pattern: '/v1/infrastructure/catalog',
      handle: () => {
        const targetId = targets[0]?.id ?? 'practice-target-1';
        return {
          facts: {
            target_id: targetId,
            // i18n-ignore: sample SSH host profile name
            label: 'Lab cluster',
            os: 'linux',
            arch: 'x86_64',
            accelerator: 'cuda',
            docker_available: false,
            docker_installed: false,
            uv_available: true,
            transport_state: 'connected',
          },
          services: [
            {
              id: 'clio_agent',
              category: 'remote_access',
              // i18n-ignore: sample remote service fixture
              label: 'Remote Agent',
              // i18n-ignore: sample remote service fixture
              description: 'Remote agent over SSH tunnel',
              recommended_variant: 'uv',
              variants: [],
              supports_stop: true,
              state: 'running',
              connection_url: 'practice://lab-cluster:49101',
            },
          ],
        };
      },
    },
  ]);

  const repository = createPracticeRepository(transport);
  const desktopHost = createPracticeDesktopHost({
    isDesktop: true,
    repository,
    initialProfiles: PRACTICE_SSH_PROFILES,
    overrides: {
      attachInfrastructureSshTransport: async () => {
        if (sshStatus.state === 'reauthentication_required') {
          emitState({
            session_id: SESSION_ID,
            state: 'reauthentication_required',
            prompt: sshStatus.prompt,
          });
        }
        return { ...sshStatus };
      },
      sshTransportStatus: async () => ({ ...sshStatus }),
      writeSshTransport: async (_sessionId, data) => {
        if (data === '\u0003') return;
        sshStatus = {
          session_id: SESSION_ID,
          state: 'connected',
          reused: false,
          // i18n-ignore: scripted SSH transport log
          output: 'Authenticated to researcher@cluster.example.edu.\n',
        };
        emitState({
          session_id: SESSION_ID,
          state: 'connected',
        });
      },
      listenSshState: async (handler) => {
        stateListeners.add(handler);
        return () => {
          stateListeners.delete(handler);
        };
      },
      listenSshStep: async (handler) => {
        stepListeners.add(handler);
        return () => {
          stepListeners.delete(handler);
        };
      },
      checkRemoteHealth: async () => {
        // Scripted health check always passes in practice mode.
      },
    },
  });

  return { repository, desktopHost };
}
