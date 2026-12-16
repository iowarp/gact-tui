import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { t } from '@lingui/core/macro';
import { IconButton } from '../primitives/icon-button';
import type { KeyValueItem } from '../primitives/key-value-grid';
import { TechnicalDetails } from '../technical-details';
import { TechnicalDetailsFacts } from '../tool-technical-details';
import type { CodeGitOutcome, CodeGitProblem } from './code-engine';

const detailText = (v: unknown): string =>
  Array.isArray(v)
    ? v.length
      ? v.map(detailText).join(', ')
      : t`none`
    : v && typeof v === 'object'
      ? JSON.stringify(v)
      : String(v).trim();

/** Git problem or outcome alert rendered inside the Changes inspector and delete confirmation. */
export function CodeGitAlert(props: {
  problem?: CodeGitProblem;
  outcome?: CodeGitOutcome;
  onDismiss?: () => void;
}) {
  const { problem, outcome, onDismiss } = props;
  const facts: KeyValueItem[] = [];
  if (problem?.code) facts.push({ label: t`Reason`, value: problem.code, mono: true });
  for (const [label, value] of Object.entries(problem?.details ?? {})) {
    facts.push({
      label,
      value: <span className="whitespace-pre-wrap">{detailText(value)}</span>,
      mono: true,
    });
  }
  return (
    <Alert
      className="m-2 w-auto text-xs"
      data-code-git-error={problem ? (problem.code ?? 'error') : undefined}
      data-code-git-outcome={outcome ? (outcome.warning ? 'warning' : 'done') : undefined}
      role={problem ? 'alert' : 'status'}
      variant={problem ? 'destructive' : 'default'}
    >
      <AlertTitle className={outcome?.warning ? 'font-semibold text-warning' : 'font-semibold'}>
        {problem?.title ?? outcome?.title}
      </AlertTitle>
      <AlertDescription className="text-xs text-foreground [overflow-wrap:anywhere]">
        {problem && <p>{problem.message}</p>}
        {problem?.files?.length ? (
          <ul className="font-mono">
            {problem.files.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        ) : null}
        {facts.length > 0 && (
          <TechnicalDetails contentClassName="pt-1" title={t`Technical details`}>
            <TechnicalDetailsFacts items={facts} />
          </TechnicalDetails>
        )}
        {outcome?.detail && (
          <p className="whitespace-pre-wrap text-muted-foreground">{outcome.detail}</p>
        )}
        {outcome?.href && (
          <a className="text-primary" href={outcome.href} rel="noreferrer" target="_blank">
            {outcome.href}
          </a>
        )}
      </AlertDescription>
      {onDismiss ? (
        <AlertAction>
          <IconButton label={t`Dismiss`} icon={<CloseIcon />} onClick={onDismiss} size="sm" />
        </AlertAction>
      ) : null}
    </Alert>
  );
}
