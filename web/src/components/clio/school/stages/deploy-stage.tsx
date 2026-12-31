import { CheckCircle2Icon, LaptopIcon, ServerIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { t, ph } from '@lingui/core/macro';
import { Button } from '@clio/view-kit/react/button';
import { Badge } from '@clio/view-kit/react/badge';
import type { ConnectionSettings } from '@/lib/connection';
import { profileSshHosts } from '@/lib/ssh-hosts';
import { vocab } from '@/lib/brand-vocabulary';
import { tourAnchor } from '@/lib/school/anchors';
import {
  createRemoteDeployPractice,
  PRACTICE_SSH_PROFILES,
} from '@/lib/school/tutorials/data/remote-deploy-data';
import type { StageProps } from '@/lib/school/types';
import { DeployClioDialog } from '@/components/clio/deploy-clio-dialog';
import { PracticeLayer } from '../practice-layer';
import { PracticeWindow } from '../practice-window';

interface PracticeAgentRow {
  id: string;
  label: string;
  location: string;
  endpoint: string;
  hostDetail?: string;
  source: 'managed' | 'ssh';
  connected: boolean;
}

function initialPracticeAgents(): PracticeAgentRow[] {
  return [
    {
      id: 'local-default',
      label: t`This computer`,
      location: t`Local`,
      endpoint: 'practice://this-computer',
      source: 'managed',
      connected: true,
    },
  ];
}

function formatPracticeHost(endpoint: string): string {
  try {
    const parsed = new URL(endpoint);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return endpoint.replace(/^practice:\/\//u, '');
  }
}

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

const DEPLOY_DIALOG_STEPS = new Set([
  'choose-target',
  'choose-host',
  'review-options',
  'start-deploy',
  'watch-progress',
]);

export function DeployStage({ step, onEvent, stageRef }: StageProps) {
  const emit = useEventSink(onEvent);
  const practice = useMemo(() => createRemoteDeployPractice(emit), [emit]);
  const practiceHost = useMemo(() => profileSshHosts(PRACTICE_SSH_PROFILES)[0], []);
  const [agents, setAgents] = useState<PracticeAgentRow[]>(initialPracticeAgents);
  const [deployOpen, setDeployOpen] = useState(false);

  // Reconcile dialog open state and connected remote agent row on step change
  // so Next-only walks show the real dialog, stages, and connected row.
  const [reconciledStepId, setReconciledStepId] = useState<string>();
  if (reconciledStepId !== step.id) {
    setReconciledStepId(step.id);
    if (DEPLOY_DIALOG_STEPS.has(step.id)) {
      setDeployOpen(true);
    } else if (step.id === 'connected') {
      setDeployOpen(false);
      setAgents((current) => {
        if (current.some((row) => row.source === 'ssh')) return current;
        return [
          ...current.map((row) => ({ ...row, connected: false })),
          {
            id: 'remote-practice-lab',
            // i18n-ignore: sample SSH host profile name
            label: 'Lab cluster',
            // i18n-ignore: sample SSH host profile name
            location: 'Lab cluster',
            endpoint: 'practice://lab-cluster:49101',
            hostDetail: 'lab-cluster:49101',
            source: 'ssh',
            connected: true,
          },
        ];
      });
    } else {
      setDeployOpen(false);
    }
  }

  const handleReady = async (settings: ConnectionSettings) => {
    const label =
      settings.label?.trim() ||
      settings.location ||
      /* i18n-ignore: sample SSH host profile name */ 'Lab cluster';
    const hostDetail = formatPracticeHost(settings.endpoint);
    setAgents((current) => [
      ...current.map((row) => ({ ...row, connected: false })),
      {
        id: `remote-${Date.now()}`,
        label,
        location: settings.location || label,
        endpoint: settings.endpoint,
        hostDetail,
        source: 'ssh',
        connected: true,
      },
    ]);
    emit('deploy-ready');
  };

  return (
    <PracticeLayer desktopHost={practice.desktopHost} repository={practice.repository}>
      <PracticeWindow
        stageRef={stageRef}
        subtitle={t`Scripted. No SSH connections are opened.`}
        title={t`Agents`}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium">{t`Available agents`}</h2>
              <p className="text-xs text-muted-foreground">
                {t`Switch between this computer and remote hosts running ${ph({ agent: vocab.agent })}.`}
              </p>
            </div>
            <Button
              onClick={() => setDeployOpen(true)}
              type="button"
              variant="outline"
              {...tourAnchor('deploy-open')}
            >
              <ServerIcon aria-hidden="true" className="size-4" />
              {t`Deploy ${ph({ agent: vocab.agent })}`}
            </Button>
          </div>

          <div
            className="flex flex-col divide-y divide-border rounded-lg border border-border bg-background"
            role="list"
            {...tourAnchor('agent-list')}
          >
            {agents.map((agent) => {
              const Icon = agent.source === 'managed' ? LaptopIcon : ServerIcon;
              return (
                <div
                  className="flex items-center justify-between gap-3 px-4 py-3"
                  key={agent.id}
                  role="listitem"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{agent.label}</div>
                      <div className="flex items-center gap-2 truncate text-xs text-muted-foreground">
                        <span className="truncate">
                          {agent.source === 'managed'
                            ? agent.location
                            : agent.hostDetail || agent.location}
                        </span>
                      </div>
                    </div>
                  </div>
                  {agent.connected ? (
                    <Badge className="gap-1" variant="secondary">
                      <CheckCircle2Icon aria-hidden="true" className="size-3.5 text-primary" />
                      {t`Connected`}
                    </Badge>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <DeployClioDialog
          knownServices={agents.map((row) => ({
            endpoint: row.endpoint,
            label: row.label,
            location: row.location,
            source: row.source,
          }))}
          onOpenChange={setDeployOpen}
          onReady={handleReady}
          open={deployOpen}
          practiceHost={practiceHost}
          practiceStep={step.id}
        />
      </PracticeWindow>
    </PracticeLayer>
  );
}
