import type { PluginApprovals as Approvals } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { ShieldCheckIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { CardFact } from './plugin-card';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { t } from '@lingui/core/macro';

type Kind = keyof Approvals;

interface Approval {
  kind: Kind;
  /** As the service keeps it: `api.example.org`, `POST api.example.org`, `ndp ndp.example.org`. */
  entry: string;
  /** The method, the sign-in or the capability; empty for a host. */
  about: string;
  host: string;
}

const KINDS: readonly Kind[] = [
  'approved_hosts',
  'approved_methods',
  'approved_sign_ins',
  'approved_capabilities',
];

/** What its pages may use, as the rest of "You allowed it". */
function capabilitySentence(capability: string): string {
  if (capability === 'live_connections')
    return t`To open live audio and video connections to any computer`;
  if (capability === 'microphone') return t`To use your microphone in its views`;
  if (capability === 'camera') return t`To use your camera in its views`;
  if (capability === 'answer')
    return t`To read the agent’s answers in its views as they are written`;
  if (capability === 'thinking')
    return t`To read the agent’s visible thinking in its views as it is written`;
  if (capability === 'send_messages') return t`To send what you say in its views as your message`;
  if (capability === 'save_changes')
    return t`To save what you change in its views without you pressing Save`;
  return capability;
}

function approvalsOf(approvals: Approvals): Approval[] {
  return KINDS.flatMap((kind) =>
    approvals[kind].map((entry) => {
      if (kind === 'approved_capabilities') return { kind, entry, about: entry, host: '' };
      const space = kind === 'approved_hosts' ? -1 : entry.lastIndexOf(' ');
      return {
        kind,
        entry,
        about: entry.slice(0, Math.max(space, 0)),
        host: entry.slice(space + 1),
      };
    }),
  );
}

function sentenceOf({ kind, about, host }: Approval): string {
  switch (kind) {
    case 'approved_hosts':
      return t`To connect to ${host}`;
    case 'approved_methods':
      return t`To send ${about} requests to ${host}`;
    case 'approved_sign_ins':
      return t`To use your ${about} sign-in at ${host}`;
    case 'approved_capabilities':
      return capabilitySentence(about);
  }
}

/** What the person let a plugin do apart from its card, each with a way to take it back. */
export function PluginApprovals({
  reference,
  approvals,
  onChanged,
}: {
  /** `marketplace/plugin`. */
  reference: string;
  approvals: Approvals;
  onChanged: () => void;
}) {
  const repository = useRepository();
  // The question keeps what it was asked with, so one taken back leaves here at once.
  const [left, setLeft] = useState<Approvals>();
  const withdraw = useMutation({
    mutationFn: ({ kind, about, host }: Approval) =>
      repository.withdrawPluginApproval(reference, {
        ...(kind === 'approved_capabilities' ? { capability: about } : { host }),
        ...(kind === 'approved_methods' ? { method: about } : {}),
        ...(kind === 'approved_sign_ins' ? { sign_in: about } : {}),
      }),
    onSuccess: (rest) => {
      setLeft(rest);
      onChanged();
    },
  });
  const shown = approvalsOf(approvals).filter(
    ({ kind, entry }) => !left || left[kind].includes(entry),
  );
  if (!shown.length && !withdraw.isError) return null;
  return (
    <CardFact heading={t`You allowed it`} icon={ShieldCheckIcon}>
      <ul className="grid gap-1">
        {shown.map((approval) => {
          const sentence = sentenceOf(approval);
          return (
            <li
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
              key={`${approval.kind} ${approval.entry}`}
            >
              <span className="min-w-0">{sentence}</span>
              <Button
                aria-label={t`Take back: ${sentence}`}
                disabled={withdraw.isPending}
                onClick={() => withdraw.mutate(approval)}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`Take back`}
              </Button>
            </li>
          );
        })}
      </ul>
      {withdraw.isError ? (
        <div className="text-destructive" role="alert">
          <p>{t`The approval could not be taken back. Try again.`}</p>
          <TechnicalDetails title={t`Technical details`}>
            <p>{withdraw.error.message}</p>
          </TechnicalDetails>
        </div>
      ) : null}
    </CardFact>
  );
}
