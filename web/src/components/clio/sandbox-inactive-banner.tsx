import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldAlertIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { healthNextAction } from '@/lib/health-messages';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_RESULT_FIELDS } from '@/lib/query-notify';
import { SANDBOX_INACTIVE_POLL_MS, SANDBOX_RESOLVING_POLL_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { NoticeStrip } from './notice-strip';
import {
  sandboxVerdict,
  sandboxWeakerCheck,
  sandboxWeakerLabel,
  useSyncExternalAgentsWithSandbox,
  type SandboxInactive,
  type SandboxVerdictRow,
} from './sandbox-acknowledgement';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/** Translated reasons and steps keep their own closing punctuation; bare labels gain a stop. */
const sentence = (text: string) => {
  const trimmed = text.trim();
  return /[.!?。！？]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
};
const FULL_WIDTH_STOP = /[。！？]$/u;

/**
 * Every start that leaves the OS write fence off asks the person to
 * acknowledge it, as `clio start` does on a terminal: agent commands then run
 * with only the advisory permission layer. The acknowledgement lasts for this
 * app start and this verdict; a new server boot or a different verdict asks
 * again, and the banner clears once protection is active.
 */
export function SandboxInactiveBanner() {
  const repository = useRepository();
  const { credentialsReady, hasActiveConnection = true, settings } = useConnectionSettings();
  const active = credentialsReady && hasActiveConnection;
  const endpoint = settings.endpoint;
  const sandbox = useQuery({
    queryKey: queryKeys.key('sandbox-status', endpoint),
    queryFn: ({ signal }) => repository.sandboxStatus(signal),
    enabled: active,
    refetchInterval: (query) => {
      const verdict = sandboxVerdict(query.state.data);
      if (query.state.data?.resolved === false) return SANDBOX_RESOLVING_POLL_MS;
      return typeof verdict === 'object' ? SANDBOX_INACTIVE_POLL_MS : false;
    },
  });
  // A service without the sandbox route still reports the row in its health.
  const health = useQuery({
    queryKey: queryKeys.key('service-health', endpoint),
    queryFn: ({ signal }) => repository.serviceHealth(signal),
    enabled: active && sandbox.isError && !sandbox.data,
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
  });
  const sandboxRow =
    sandbox.data ??
    (sandbox.isError ? health.data?.integrations.find((row) => row.name === 'sandbox') : undefined);
  useSyncExternalAgentsWithSandbox(active ? sandboxRow : undefined);
  const verdict = sandboxVerdict(sandboxRow);
  const current = typeof verdict === 'object' ? `${endpoint}\u0000${verdict.key}` : null;
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  // A rebooting (resolving) or protected service forgets the acknowledgement.
  if (
    acknowledged !== null &&
    (sandbox.data?.resolved === false || (verdict !== 'pending' && current !== acknowledged))
  ) {
    setAcknowledged(null);
  }
  const warnings = active && verdict === 'active' ? (sandboxRow?.weaker ?? []) : [];
  if (warnings.some((one) => one.warns))
    return <SandboxWeakerStrip endpoint={endpoint} row={sandboxRow!} />;
  if (!active || typeof verdict !== 'object' || current === acknowledged) return null;
  return <SandboxInactiveStrip verdict={verdict} onAcknowledge={() => setAcknowledged(current)} />;
}

const WEAKER_DISMISSED = 'clio.sandboxWeaker.v1';

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(WEAKER_DISMISSED);
  } catch {
    return null; // a browser that keeps nothing: the notice then comes back with each visit
  }
}

function keepDismissed(verdict: string): void {
  try {
    window.localStorage.setItem(WEAKER_DISMISSED, verdict);
  } catch {
    // As above.
  }
}

/**
 * Commands are protected, by less than they could be: what is weaker, which check said so, and
 * the next step. Dismissed for good until something else is weaker on that service.
 */
export function SandboxWeakerStrip({
  endpoint,
  row,
}: {
  endpoint: string;
  row: SandboxVerdictRow;
}) {
  const navigate = useNavigate();
  const warnings = (row.weaker ?? []).filter((one) => one.warns);
  const current = [
    endpoint,
    ...warnings.map((one) => `${one.part} ${one.check} ${one.before}`),
  ].join('\n');
  const [dismissed, setDismissed] = useState(() => readDismissed());
  if (dismissed === current) return null;
  const nextAction = healthNextAction(row);
  return (
    <NoticeStrip
      actions={
        <Button onClick={() => navigate('/infrastructure/agent')} type="button" variant="ghost">
          {t`Details`}
        </Button>
      }
      detail={
        <>
          {warnings.slice(1).map((one) => (
            <span className="block" key={one.part}>
              {sandboxWeakerLabel(one)}
            </span>
          ))}
          <span className="line-clamp-2">
            {t`The check said: ${ph({ check: warnings.map(sandboxWeakerCheck).join('; ') })}`}
          </span>
          {nextAction ? t`Next step: ${ph({ step: sentence(nextAction) })}` : null}
        </>
      }
      icon={ShieldAlertIcon}
      label={t`The sandbox is weaker than it could be`}
      onDismiss={() => {
        keepDismissed(current);
        setDismissed(current);
      }}
      slot="sandbox-weaker-banner"
      title={sandboxWeakerLabel(warnings[0]!)}
      wrapTitle
    />
  );
}

/** The strip itself: what is off, why, the next step, and the explicit acknowledgement. */
export function SandboxInactiveStrip({
  verdict,
  onAcknowledge,
}: {
  verdict: SandboxInactive;
  onAcknowledge: () => void;
}) {
  const navigate = useNavigate();
  const warning = verdict.warning ?? t`${agent} will run commands without OS isolation.`;
  const detail = [
    verdict.reason ? sentence(verdict.reason) : undefined,
    verdict.nextAction ? t`Next step: ${ph({ step: sentence(verdict.nextAction) })}` : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .reduce(
      (text, part) =>
        text === '' ? part : `${text}${FULL_WIDTH_STOP.test(text) ? '' : ' '}${part}`,
      '',
    );
  return (
    <NoticeStrip
      actions={
        <>
          <Button onClick={() => navigate('/infrastructure/agent')} type="button" variant="ghost">
            {t`Details`}
          </Button>
          <Button onClick={onAcknowledge} type="button" variant="outline">
            {t`Continue without protection`}
          </Button>
        </>
      }
      detail={detail || undefined}
      icon={ShieldAlertIcon}
      label={t`Protected execution is off`}
      slot="sandbox-inactive-banner"
      title={warning}
    />
  );
}
