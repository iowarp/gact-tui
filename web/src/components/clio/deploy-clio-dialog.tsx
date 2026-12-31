import { brand } from '@brand';
import { RemoteAgentConflict } from './remote-agent-conflict';
import { useMutation } from '@tanstack/react-query';
import { LaptopIcon, ServerIcon } from 'lucide-react';
import { ConfigureIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useEffect, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@clio/view-kit/react/dialog';
import { Field, FieldError, FieldLabel } from '@clio/view-kit/react/field';
import { Input } from '@clio/view-kit/react/input';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { ConnectionSettings } from '@/lib/connection';
import { vocab } from '@/lib/brand-vocabulary';
import { sshHostUsesProfile, type SshHost } from '@/lib/ssh-hosts';
import { useDesktopHost } from '@/providers/desktop-host-context';
import type { ManagedBackendStatus } from '@/tauri/managed-backend';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { tourAnchor } from '@/lib/school/anchors';
import { LocalStartupProgress } from './local-startup-progress';
import { DeployFailure, DeployStageList } from './deploy-progress';
import { SshAuthentication } from './managed-service-target';
import { SshHostPicker } from './ssh-host-picker';
import { SshHostsManagerDialog } from './ssh-hosts-manager-dialog';
import { routeIncompleteMessage, type SshRouteCompleteness } from './ssh-route-utils';
import { deployNameError, LOCAL_NAME, type KnownServiceName } from './deploy-name';
import { useRemoteDeployment } from './use-remote-deployment';
import { t, ph } from '@lingui/core/macro';

type DeployTarget = 'local' | 'ssh';

export function DeployClioDialog({
  knownServices = [],
  onReady,
  open: controlledOpen,
  onOpenChange,
  practiceStep,
  practiceHost,
}: {
  /** Services already in the connect list; the new name must differ from theirs. */
  knownServices?: readonly KnownServiceName[];
  /** Open the connection; the dialog closes only once it resolves. */
  onReady: (settings: ConnectionSettings, signal?: AbortSignal) => Promise<void>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Current CLIO School step id when rendered inside the Deploy practice stage. */
  practiceStep?: string;
  /** Sample SSH host used when advancing Deploy practice steps with Next. */
  practiceHost?: SshHost;
}) {
  const desktopHost = useDesktopHost();
  const [internalOpen, setInternalOpen] = useState(false);
  const [target, setTarget] = useState<DeployTarget>('local');
  const [host, setHost] = useState<SshHost>();
  const [route, setRoute] = useState<SshRouteCompleteness>({ emptyRows: [0] });
  const [routeError, setRouteError] = useState<string>();
  const [managingHosts, setManagingHosts] = useState(false);
  // The name follows the chosen computer until the user types their own.
  const [customName, setCustomName] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const [keepRunning, setKeepRunning] = useState(false);
  const [remotePort, setRemotePort] = useState(brand.agentPort);
  const [localStatus, setLocalStatus] = useState<ManagedBackendStatus>();
  const open = controlledOpen ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;
  const ready = async (settings: ConnectionSettings, signal?: AbortSignal) => {
    await onReady(settings, signal);
    if (!signal?.aborted) setOpen(false);
  };
  const remote = useRemoteDeployment(ready);
  const managedLabel = knownServices.find((service) => service.source === 'managed')?.label;
  const defaultName = target === 'local' ? (managedLabel ?? LOCAL_NAME) : (host?.label ?? '');
  const name = customName ?? defaultName;
  const local = useMutation({
    mutationFn: async (): Promise<void> => {
      const current = await desktopHost.getManagedBackend();
      setLocalStatus(current.status);
      if (current.status.kind === 'error') {
        await desktopHost.retryManagedBackend();
      }
      const handle = await desktopHost.waitForManagedBackend({ onStatus: setLocalStatus });
      await ready({
        endpoint: handle.url,
        token: handle.bearer_token || undefined,
        label: name.trim(),
        location: 'Local',
      });
    },
  });
  const running = local.isPending || remote.phase === 'running' || remote.phase === 'cancelling';

  // Reconcile practice dialog state when advancing via Next so each step's
  // target controls and progress stages exist even without prior clicks.
  const [reconciledPractice, setReconciledPractice] = useState<{
    step?: string;
    host?: SshHost;
  }>({});
  if (reconciledPractice.step !== practiceStep || reconciledPractice.host !== practiceHost) {
    setReconciledPractice({ step: practiceStep, host: practiceHost });
    if (
      practiceStep === 'choose-host' ||
      practiceStep === 'review-options' ||
      practiceStep === 'start-deploy' ||
      practiceStep === 'watch-progress'
    ) {
      setTarget('ssh');
    }
    if (
      practiceHost &&
      (practiceStep === 'review-options' ||
        practiceStep === 'start-deploy' ||
        practiceStep === 'watch-progress')
    ) {
      setHost((current) => current ?? practiceHost);
      setRoute({ emptyRows: [] });
      setRouteError(undefined);
    }
  }
  useEffect(() => {
    if (practiceStep === 'watch-progress' && practiceHost && remote.phase === 'idle') {
      const deployHost = host ?? practiceHost;
      void remote.deploy(deployHost, (customName ?? deployHost.label).trim(), {
        port: remotePort,
        keepRunning,
      });
    }
  }, [practiceStep, practiceHost, remote, host, customName, remotePort, keepRunning]);
  const failedStage = remote.progress.stages.find(
    (stage) => stage.id === remote.progress.failure?.stage,
  );
  const prompt = remote.phase === 'running' ? remote.transport?.prompt : undefined;

  const deploy = () => {
    const invalidName = deployNameError(name, knownServices, (service) =>
      target === 'local'
        ? service.source === 'managed'
        : Boolean(host && service.location === host.label),
    );
    setNameError(invalidName);
    if (target === 'local') {
      if (!invalidName) local.mutate();
      return;
    }
    const incomplete = routeIncompleteMessage(route);
    if (incomplete || !host) {
      setRouteError(
        incomplete ?? t`Choose the computer where ${ph({ agent: vocab.agent })} should run.`,
      );
      return;
    }
    setRouteError(undefined);
    if (invalidName) return;
    if (!Number.isInteger(remotePort) || remotePort < 1024 || remotePort > 65535) {
      setRouteError(t`Choose a port between 1024 and 65535.`);
      return;
    }
    void remote.deploy(host, name.trim(), { port: remotePort, keepRunning });
  };

  return (
    <>
      <Dialog
        onOpenChange={(next) => {
          // A running deployment is stopped with Cancel, not by dismissing.
          if (!next && running) return;
          setOpen(next);
        }}
        open={open}
      >
        {controlledOpen === undefined ? (
          <DialogTrigger asChild>
            <Button type="button" variant="outline">
              <ServerIcon aria-hidden="true" /> {t`Deploy ${ph({ agent: vocab.agent })}`}
            </Button>
          </DialogTrigger>
        ) : null}
        <DialogContent className="overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t`Deploy ${ph({ agent: vocab.agent })}`}</DialogTitle>
            <DialogDescription className="sr-only">
              {t`Run ${ph({ agent: vocab.agent })} on this computer or install it on a computer reached with SSH.`}
            </DialogDescription>
          </DialogHeader>

          <RadioGroup
            className="grid grid-cols-2 gap-3"
            disabled={running}
            onValueChange={(value) => {
              setTarget(value as DeployTarget);
              setCustomName(undefined);
              setNameError(undefined);
            }}
            value={target}
            {...tourAnchor('deploy-target')}
          >
            <TargetOption
              icon={LaptopIcon}
              label={t`This computer`}
              selected={target === 'local'}
              title={t`The ${ph({ agent: vocab.agent })} service bundled with this app`}
              value="local"
            />
            <TargetOption
              icon={ServerIcon}
              label={t`Remote host`}
              selected={target === 'ssh'}
              title={t`Install ${ph({ agent: vocab.agent })} over SSH and connect through a private tunnel`}
              value="ssh"
            />
          </RadioGroup>

          <Field data-invalid={Boolean(nameError) || undefined}>
            <FieldLabel htmlFor="deploy-clio-name">{t`Name`}</FieldLabel>
            <Input
              aria-invalid={Boolean(nameError)}
              autoComplete="off"
              disabled={running}
              id="deploy-clio-name"
              onChange={(event) => {
                setCustomName(event.target.value);
                setNameError(undefined);
              }}
              placeholder={target === 'local' ? LOCAL_NAME : t`For example, ares lab`}
              value={name}
            />
            {nameError ? <FieldError>{nameError}</FieldError> : null}
          </Field>

          {target === 'ssh' ? (
            <Field data-invalid={Boolean(routeError) || undefined} {...tourAnchor('deploy-host')}>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>{t`SSH host`}</FieldLabel>
                <Button
                  aria-label={t`Manage SSH hosts`}
                  disabled={running}
                  onClick={() => setManagingHosts(true)}
                  size="icon"
                  data-hint={t`Manage SSH hosts`}
                  type="button"
                  variant="ghost"
                >
                  <ConfigureIcon aria-hidden="true" />
                </Button>
              </div>
              <SshHostPicker
                disabled={running}
                onChange={(next, completeness) => {
                  setHost(next);
                  setRoute(completeness);
                  setRouteError(undefined);
                }}
                value={host}
              />
              {routeError ? <FieldError>{routeError}</FieldError> : null}
            </Field>
          ) : null}

          {target === 'ssh' && remote.phase !== 'idle' ? (
            <DeployStageList progress={remote.progress} />
          ) : null}

          {target === 'ssh' ? (
            <div className="grid gap-3" {...tourAnchor('deploy-options')}>
              <Field>
                <FieldLabel htmlFor="remote-clio-port">{t`Remote agent port`}</FieldLabel>
                <Input
                  id="remote-clio-port"
                  type="number"
                  min={1024}
                  max={65535}
                  value={remotePort}
                  disabled={running}
                  onChange={(event) => setRemotePort(Number(event.target.value))}
                />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={keepRunning}
                  disabled={running}
                  onCheckedChange={(checked) => setKeepRunning(checked === true)}
                />
                {t`Keep this remote agent running when ${ph({ product: inTauri() ? vocab.product : vocab.agent })} closes`}
              </label>
              <p className="text-xs text-muted-foreground">
                {keepRunning
                  ? t`New agents started by ${ph({ product: inTauri() ? vocab.product : vocab.agent })} will stay running. Reconnecting to an existing agent leaves its lifecycle unchanged.`
                  : t`New agents started by ${ph({ product: inTauri() ? vocab.product : vocab.agent })} will stop gracefully on exit; their files stay installed. Reconnecting to an existing agent leaves its lifecycle unchanged.`}
              </p>
            </div>
          ) : null}

          {prompt && remote.transport ? (
            <SshAuthentication prompt={prompt} sessionId={remote.transport.session_id} />
          ) : null}

          {remote.conflict ? (
            <RemoteAgentConflict
              found={remote.conflict}
              label={host?.label ?? t`this host`}
              onChoice={remote.resolveConflict}
            />
          ) : null}

          {target === 'ssh' && remote.phase === 'failed' && remote.progress.failure ? (
            <DeployFailure
              details={
                [remote.progress.failure.log, remote.details].filter(Boolean).join('\n\n') ||
                undefined
              }
              reason={remote.progress.failure.reason}
              title={
                failedStage ? t`${ph({ label: failedStage.label })} failed` : t`Deployment failed`
              }
            />
          ) : null}

          {target === 'ssh' && remote.phase === 'cancelled' && remote.details ? (
            <DeployFailure
              reason={t`The deployment was cancelled.`}
              title={t`Cancelled`}
              details={remote.details}
            />
          ) : null}

          {target === 'local' && local.error ? (
            <DeployFailure
              reason={local.error instanceof Error ? local.error.message : String(local.error)}
              title={t`${ph({ agent: vocab.agent })} did not start`}
            />
          ) : null}

          {target === 'local' && (local.isPending || local.error) ? (
            <LocalStartupProgress active={local.isPending} status={localStatus} />
          ) : null}

          <DialogFooter>
            {remote.phase === 'running' || remote.phase === 'cancelling' ? (
              <Button
                disabled={remote.phase === 'cancelling'}
                onClick={() => void remote.cancel()}
                type="button"
                variant="outline"
              >
                {remote.phase === 'cancelling' ? t`Cancelling…` : t`Cancel`}
              </Button>
            ) : null}
            <Button disabled={running} onClick={deploy} type="button" {...tourAnchor('deploy-submit')}>
              {running
                ? target === 'local'
                  ? t`Starting ${ph({ agent: vocab.agent })}…`
                  : host?.label
                    ? t`Deploying to ${ph({ host: host.label })}…`
                    : t`Deploying to remote host…`
                : target === 'local'
                  ? t`Use local ${ph({ agent: vocab.agent })}`
                  : t`Deploy and connect`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SshHostsManagerDialog
        onOpenChange={setManagingHosts}
        open={managingHosts}
        onRemoved={(profile) => {
          if (!sshHostUsesProfile(host, profile)) return;
          setHost(undefined);
          setRoute({ emptyRows: [0] });
          setRouteError(t`This host was removed. Choose another computer.`);
        }}
      />
    </>
  );
}

function TargetOption({
  icon: Icon,
  label,
  selected,
  title,
  value,
}: {
  icon: typeof LaptopIcon;
  label: string;
  selected: boolean;
  title: string;
  value: DeployTarget;
}) {
  return (
    <FieldLabel
      className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors hover:border-primary/60 ${selected ? 'border-primary bg-primary/8' : ''}`}
      htmlFor={`deploy-clio-${value}`}
      data-hint={title}
    >
      <RadioGroupItem className="sr-only" id={`deploy-clio-${value}`} value={value} />
      <span className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="font-medium">{label}</span>
    </FieldLabel>
  );
}
