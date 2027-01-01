import { brand } from '@brand';
import { useMutation } from '@tanstack/react-query';
import { ChevronRightIcon, GlobeIcon, TerminalSquareIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { useSwitchConnection } from '@/hooks/use-switch-connection';
import { vocab } from '@/lib/brand-vocabulary';
import { normalizeEndpoint, type ConnectionSettings } from '@/lib/connection';
import type { ClioMenuRequest } from '@/lib/clio-menu-request';
import { displayReleaseVersion } from '@/lib/release-version';
import type { SshHost } from '@/lib/ssh-hosts';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useSchool } from '@/lib/school/context';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { ConnectErrorLine } from '../connect-address';
import { deployNameError, type KnownServiceName } from '../deploy-name';
import type { DeployProgress, DeployStageId } from '../deploy-progress-model';
import { DeployFailure } from '../deploy-progress';
import { SshAuthentication } from '../managed-service-target';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import { StepList, type StepListStep } from '../primitives/step-list';
import { RemoteAgentConflict } from '../remote-agent-conflict';
import { SshHostPicker } from '../ssh-host-picker';
import { routeSteps, type SshRouteCompleteness } from '../ssh-route-utils';
import { useRemoteDeployment } from '../use-remote-deployment';
import { MachineViewHeader, MACHINE_VIEW_BODY } from './machine-panel-parts';
import { ph, t } from '@lingui/core/macro';

type Reach = 'ssh' | 'direct';
type Runs = 'connect' | 'install';

const FIELD_LABEL = 'text-caption font-medium text-foreground';

function stamped(): string | undefined {
  const version: unknown = import.meta.env.VITE_CLIO_WORKSPACE_VERSION;
  return displayReleaseVersion(typeof version === 'string' ? version : undefined);
}

/** An address, or a pairing link that carries its token (`?token=` or `#token=`). */
function parseAddress(raw: string): { endpoint: string; token?: string } {
  const trimmed = raw.trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
    const token = url.searchParams.get('token') ?? fragment.get('token') ?? undefined;
    url.searchParams.delete('token');
    url.hash = '';
    return { endpoint: normalizeEndpoint(url.toString()), token: token || undefined };
  } catch {
    return { endpoint: trimmed };
  }
}

/** The destination's own name: its alias, else its host. */
function destinationName(host: SshHost | undefined): string {
  return host?.label || host?.host || '';
}

/**
 * The spec's steps over the transport's own stages: Reach, Sign in, Install,
 * Start, then Connect (or the tunnel and Connect when CLIO already runs there).
 */
function connectSteps(
  progress: DeployProgress,
  install: boolean,
  destination: string,
  hops: readonly string[],
): StepListStep[] {
  const version = stamped();
  const agent = vocab.agent;
  const groups: { id: string; label: string; stages: DeployStageId[] }[] = [
    {
      id: 'reach',
      label: hops.length
        ? t`Reach ${ph({ destination })} via ${ph({ hops: hops.join(', ') })}`
        : t`Reach ${ph({ destination })}`,
      stages: ['recover', 'connect'],
    },
    { id: 'sign-in', label: t`Sign in`, stages: ['authenticate'] },
    ...(install
      ? [
          {
            id: 'install',
            label: version ? t`Install ${ph({ agent })} ${ph({ version })}` : t`Install ${ph({ agent })}`,
            stages: ['detect', 'claim', 'install'] as DeployStageId[],
          },
          { id: 'start', label: t`Start the agent`, stages: ['start'] as DeployStageId[] },
          { id: 'open', label: t`Connect`, stages: ['tunnel', 'open'] as DeployStageId[] },
        ]
      : [
          { id: 'tunnel', label: t`Open a tunnel to the agent`, stages: ['detect', 'claim', 'tunnel'] as DeployStageId[] },
          { id: 'open', label: t`Connect`, stages: ['open'] as DeployStageId[] },
        ]),
  ];
  const steps = groups.map((group): StepListStep => {
    const members = progress.stages.filter((stage) => group.stages.includes(stage.id));
    const running = members.find((stage) => stage.state === 'running');
    const failed = members.find((stage) => stage.state === 'failed' || stage.state === 'cancelled');
    const settled = members.filter((stage) => stage.state === 'done' || stage.state === 'skipped');
    const state: StepListStep['state'] = failed
      ? 'failed'
      : running
        ? 'current'
        : members.length && settled.length === members.length
          ? 'done'
          : settled.length
            ? 'current'
            : 'todo';
    return {
      id: group.id,
      label: group.label,
      state,
      meta: (failed ?? running)?.detail,
      log: failed ? progress.failure?.log : undefined,
    };
  });
  // A step the transport never needed (no sign-in asked) is passed once a later one starts.
  let lastStarted = -1;
  steps.forEach((step, index) => {
    if (step.state !== 'todo') lastStarted = index;
  });
  return steps.map((step, index) =>
    step.state === 'todo' && index < lastStarted ? { ...step, state: 'done' } : step,
  );
}

/**
 * Connect a machine: how it is reached (an SSH route or a direct address) and
 * whether its agent already runs there. The SSH route editor, the install
 * over SSH and the address check are the ones the rest of the app uses.
 */
export function MachineConnectView({
  request,
  knownServices,
  onBack,
  onBusyChange,
  onConnected,
}: {
  request?: ClioMenuRequest;
  knownServices: readonly KnownServiceName[];
  onBack: () => void;
  onBusyChange: (busy: boolean) => void;
  onConnected: (connection: ConnectionSettings) => void;
}) {
  const school = useSchool();
  const inPractice = usePracticeLayer();
  useEffect(() => {
    if (inPractice) return;
    school.intercept('remote-deploy');
  }, [inPractice, school]);
  const desktop = inTauri();
  const [reach, setReach] = useState<Reach>(request?.reach ?? (desktop ? 'ssh' : 'direct'));
  const [runs, setRuns] = useState<Runs>(
    request?.install && (request.reach ?? 'ssh') === 'ssh' ? 'install' : 'connect',
  );
  const install = reach === 'ssh' && runs === 'install';
  const [host, setHost] = useState<SshHost>();
  const [route, setRoute] = useState<SshRouteCompleteness>({ emptyRows: [0] });
  const [port, setPort] = useState(String(brand.agentPort));
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [tokenOpen, setTokenOpen] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  const ids = { port: useId(), address: useId(), token: useId(), name: useId() };
  const { beginSwitch, cancelSwitch } = useConnectionSettings();
  const switchConnection = useSwitchConnection();
  const directGenerationRef = useRef<number | undefined>(undefined);
  const remoteGenerationRef = useRef<number | undefined>(undefined);
  const remote = useRemoteDeployment(async (settings, signal) => {
    if (signal.aborted) return;
    const generation = remoteGenerationRef.current ?? beginSwitch();
    remoteGenerationRef.current = generation;
    const onAbort = () => cancelSwitch(generation);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await switchConnection(settings, { switchGeneration: generation });
      if (result.status === 'applied' && !signal.aborted) onConnected(settings);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  });
  const direct = useMutation({
    mutationFn: async () => {
      const generation = beginSwitch();
      directGenerationRef.current = generation;
      const parsed = parseAddress(address);
      const candidate: ConnectionSettings = {
        endpoint: parsed.endpoint,
        token: token.trim() || parsed.token,
        label: name.trim() || undefined,
      };
      const result = await switchConnection(candidate, {
        assertOpenable: true,
        switchGeneration: generation,
      });
      return result.status === 'applied' ? result.connection : undefined;
    },
    onSuccess: (connected) => {
      if (connected) onConnected(connected);
    },
  });
  const running = remote.phase === 'running' || remote.phase === 'cancelling' || direct.isPending;
  useEffect(() => onBusyChange(running), [onBusyChange, running]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  const destination = destinationName(host);
  const hops = host ? routeSteps(host).slice(0, -1) : [];
  const portNumber = Number(port);
  const portValid = Number.isInteger(portNumber) && portNumber >= 1024 && portNumber <= 65535;
  const routeComplete = Boolean(host) && !route.emptyRows.length;
  const suggestedName = destination ? `${destination}-agent` : '';
  const effectiveName = name.trim() || suggestedName;

  // Connecting to an agent that already runs there: the found agent is the one
  // to use, and an install never starts in its place.
  const connectOnly = reach === 'ssh' && runs === 'connect';
  const { conflict, resolveConflict, progress, cancel, phase } = remote;
  useEffect(() => {
    if (conflict && connectOnly) resolveConflict('connect');
  }, [conflict, connectOnly, resolveConflict]);
  const installing = progress.stages.some(
    (stage) => stage.id === 'install' && stage.state === 'running',
  );
  useEffect(() => {
    if (!installing || !connectOnly || phase !== 'running') return;
    const problem = t`No agent is running on ${ph({ destination })}. Choose "Install ${ph({ agent: vocab.agent })}" to install one there.`;
    void Promise.resolve(cancel()).then(() => setProblem(problem));
  }, [cancel, connectOnly, destination, installing, phase]);

  const unavailable = !desktop && reach === 'ssh' ? t`Connecting over SSH needs the desktop app` : undefined;
  const incomplete =
    reach === 'ssh'
      ? !routeComplete || (!install && !portValid)
      : !address.trim();
  const submit = () => {
    if (running || unavailable || incomplete) return;
    setProblem(undefined);
    if (reach === 'direct') {
      direct.mutate();
      return;
    }
    const invalidName = deployNameError(effectiveName, knownServices, (service) =>
      Boolean(host && service.location === host.label),
    );
    if (invalidName) {
      setProblem(invalidName);
      return;
    }
    remoteGenerationRef.current = beginSwitch();
    void remote.deploy(host!, effectiveName, {
      port: portValid ? portNumber : brand.agentPort,
      keepRunning: false,
    });
  };
  const cancelRemote = () => {
    if (remoteGenerationRef.current !== undefined) {
      cancelSwitch(remoteGenerationRef.current);
      remoteGenerationRef.current = undefined;
    }
    void cancel();
  };

  const agent = vocab.agent;
  const line =
    reach === 'direct'
      ? t`A direct address connects to an agent that is already running. To install one, reach the machine over SSH.`
      : install
        ? t`${ph({ agent })} installs its agent there, starts it, and connects through the SSH route.`
        : t`Reach the agent already running there through the SSH route, over a tunnel. The agent port stays closed to the network.`;
  const routeNote = !host
    ? undefined
    : route.emptyRows.length
      ? t`Fill every row, or remove the empty ones.`
      : hops.length
        ? t`Reaches ${ph({ destination })} through ${ph({ hops: hops.join(', ') })}. Your ~/.ssh/config is read, never edited.`
        : t`Reaches ${ph({ destination })} directly. Your ~/.ssh/config is read, never edited.`;
  const showSteps = reach === 'ssh' && phase !== 'idle';
  const prompt = phase === 'running' ? remote.transport?.prompt : undefined;
  const failedStage = progress.stages.find((stage) => stage.id === progress.failure?.stage);
  const action = install ? t`Install and connect` : t`Connect`;
  const actionReason =
    unavailable ??
    (incomplete
      ? reach === 'direct'
        ? t`Type an address first`
        : !routeComplete
          ? t`Finish the connection route first`
          : t`Choose a port between 1024 and 65535`
      : undefined);
  const actionButton = (
    <Button
      aria-disabled={actionReason || running ? true : undefined}
      aria-description={actionReason}
      className={cn('h-8 w-full', (actionReason || running) && 'cursor-not-allowed opacity-50')}
      data-slot="machine-connect-submit"
      onClick={submit}
      type="button"
    >
      {running ? (remote.phase === 'cancelling' ? t`Stopping…` : t`Connecting…`) : action}
    </Button>
  );

  return (
    <>
      <MachineViewHeader
        onBack={() => {
          if (direct.isPending && directGenerationRef.current !== undefined) {
            cancelSwitch(directGenerationRef.current);
            directGenerationRef.current = undefined;
          }
          if (remote.phase === 'running') cancelRemote();
          onBack();
        }}
        title={t`Connect a machine`}
      />
      <form
        className={cn(MACHINE_VIEW_BODY, 'gap-3 px-3 py-3')}
        data-slot="machine-connect"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t`How do you reach it?`}</span>
          <SegmentedControl<Reach>
            fill
            label={t`How do you reach it?`}
            onValueChange={(value) => {
              setReach(value);
              setProblem(undefined);
              if (value === 'direct') setRuns('connect');
            }}
            options={[
              { value: 'ssh', label: t`Over SSH`, icon: <TerminalSquareIcon />, disabled: running },
              { value: 'direct', label: t`Direct address`, icon: <GlobeIcon />, disabled: running },
            ]}
            radiogroup
            value={reach}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t`Does ${ph({ agent })} run there?`}</span>
          <SegmentedControl<Runs>
            fill
            label={t`Does ${ph({ agent })} run there?`}
            onValueChange={(value) => {
              setRuns(value);
              setProblem(undefined);
            }}
            options={[
              { value: 'connect', label: t`It runs there`, disabled: running },
              {
                value: 'install',
                label: t`Install ${ph({ agent })}`,
                disabled: running,
                unavailable: reach === 'direct' ? t`Installing ${ph({ agent })} needs SSH access` : undefined,
              },
            ]}
            radiogroup
            value={runs}
          />
          <p className="text-caption text-pretty text-muted-foreground" data-slot="machine-connect-line">
            {line}
          </p>
        </div>

        {reach === 'ssh' ? (
          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t`Connection route`}</span>
            <SshHostPicker
              disabled={running}
              onChange={(next, completeness) => {
                setHost(next);
                setRoute(completeness);
                setProblem(undefined);
              }}
              value={host}
            />
            {routeNote ? (
              <p
                className={cn(
                  'text-caption text-pretty text-muted-foreground',
                  route.emptyRows.length && 'text-warning',
                )}
              >
                {routeNote}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label className={FIELD_LABEL} htmlFor={ids.address}>
              {t`Address`}
            </label>
            <Input
              autoComplete="off"
              autoFocus
              className="h-8 font-mono text-caption"
              disabled={running}
              id={ids.address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={t`http://host:port or a pairing link`}
              spellCheck={false}
              value={address}
            />
            <button
              aria-controls={ids.token}
              aria-expanded={tokenOpen}
              className="flex h-6 w-fit items-center gap-1 rounded-[5px] text-caption text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => setTokenOpen((open) => !open)}
              type="button"
            >
              <ChevronRightIcon
                aria-hidden="true"
                className={cn('size-3.5 transition-transform motion-reduce:transition-none', tokenOpen && 'rotate-90')}
              />
              {t`Access token`}
              <span className="text-muted-foreground/80">{t`(optional)`}</span>
            </button>
            {tokenOpen ? (
              <div className="flex flex-col gap-1.5" id={ids.token}>
                <Input
                  aria-label={t`Access token`}
                  autoComplete="off"
                  className="h-8 font-mono text-caption"
                  disabled={running}
                  onChange={(event) => setToken(event.target.value)}
                  spellCheck={false}
                  type="password"
                  value={token}
                />
                <p className="text-caption text-muted-foreground">
                  {t`The agent's access key. It's kept until this tab is closed.`}
                </p>
              </div>
            ) : null}
          </div>
        )}

        {reach === 'ssh' && !install ? (
          <div className="flex flex-col gap-1.5">
            <label className={FIELD_LABEL} htmlFor={ids.port}>
              {destination ? t`Agent port on ${ph({ destination })}` : t`Agent port`}
            </label>
            <Input
              aria-invalid={!portValid || undefined}
              className="h-8 w-28 font-mono text-caption tabular-nums"
              disabled={running}
              id={ids.port}
              inputMode="numeric"
              onChange={(event) => setPort(event.target.value.replace(/\D/g, '').slice(0, 5))}
              value={port}
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label className={FIELD_LABEL} htmlFor={ids.name}>
            {t`Agent name`}{' '}
            <span className="font-normal text-muted-foreground">{t`(optional)`}</span>
          </label>
          <Input
            autoComplete="off"
            className="h-8 text-menu"
            disabled={running}
            id={ids.name}
            onChange={(event) => setName(event.target.value)}
            placeholder={suggestedName || t`Named after the machine`}
            value={name}
          />
        </div>

        {showSteps ? (
          <StepList
            className="py-1"
            label={install ? t`Installing and connecting` : t`Connecting`}
            steps={connectSteps(progress, install, destination, hops)}
          />
        ) : null}

        {prompt && remote.transport ? (
          <SshAuthentication prompt={prompt} sessionId={remote.transport.session_id} />
        ) : null}

        {conflict && install ? (
          <RemoteAgentConflict found={conflict} label={destination} onChoice={resolveConflict} />
        ) : null}

        {problem ? (
          <p className="text-caption text-pretty text-warning" role="status">
            {problem}
          </p>
        ) : null}

        {reach === 'ssh' && phase === 'failed' && progress.failure && !problem ? (
          <DeployFailure
            details={[progress.failure.log, remote.details].filter(Boolean).join('\n\n') || undefined}
            reason={progress.failure.reason}
            title={failedStage ? t`${ph({ label: failedStage.label })} failed` : t`Connecting failed`}
          />
        ) : null}

        {reach === 'direct' && direct.error ? (
          <ConnectErrorLine
            error={direct.error}
            onRetry={() => direct.mutate()}
            tokenSent={Boolean(token.trim())}
          />
        ) : null}

        <div className="flex flex-col gap-2 pt-1">
          {actionReason ? (
            <NamedTooltip label={actionReason} side="top">
              {actionButton}
            </NamedTooltip>
          ) : (
            actionButton
          )}
          {phase === 'running' ? (
            <Button
              className="h-8 w-full"
              onClick={cancelRemote}
              type="button"
              variant="ghost"
            >
              {t`Stop`}
            </Button>
          ) : null}
        </div>
      </form>
    </>
  );
}
