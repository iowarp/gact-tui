import { useState, type ReactNode } from 'react';
import { ShieldAlertIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import { vocab } from '@/lib/brand-vocabulary';
import { NEW_WORKSPACE_EVENT } from '@/lib/clio-menu-request';
import { terminalCommand } from '@clio/view-kit/markdown/terminal-command';
import type { WorkspaceRefusal, WorkspaceRemedy } from '@/lib/workspace-limits';
import { AskCopyButton } from './ask-code';
import { EncryptedVaultDialog } from './encrypted-vault-dialog';
import { RunInTerminalButton } from '@clio/view-kit/markdown/run-in-terminal';
import { ph, t } from '@lingui/core/macro';

/** A command for the person: Run in terminal on Desktop, as a conversation's blocks, and Copy. */
export function CommandBlock({ command }: { command: string }) {
  return (
    <div
      className="flex min-w-0 items-start gap-1 rounded-md border bg-background py-0.5 pl-2.5 pr-1"
      data-slot="command-block"
    >
      <pre className="min-w-0 flex-1 py-1 font-mono text-meta whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
        {command}
      </pre>
      <span className="flex shrink-0 items-center">
        <RunInTerminalButton command={terminalCommand(command, 'bash')} />
        <AskCopyButton code={command} label={t`Copy command`} />
      </span>
    </div>
  );
}

/** Opens the vault's own set-up; where that is done or cannot be, says so or shows nothing. */
function EncryptVault({ remedy }: { remedy: WorkspaceRemedy }) {
  const [open, setOpen] = useState(false);
  const posture = useAuthPosture().data;
  const encrypted = posture?.active_backend === 'encrypted_file';
  if (posture && !encrypted && (!posture.can_set_up_encrypted_vault || posture.policy_locked))
    return null;
  return (
    <RemedyLine id={remedy.id} text={encrypted ? t`The vault is encrypted now.` : remedy.text}>
      {encrypted ? null : (
        <Button className="h-7" onClick={() => setOpen(true)} size="sm" variant="outline">
          {t`Encrypt the vault`}
        </Button>
      )}
      <EncryptedVaultDialog mode="setup" onOpenChange={setOpen} open={open} />
    </RemedyLine>
  );
}

function RemedyLine({
  children,
  command,
  id,
  text,
}: {
  children?: ReactNode;
  command?: string;
  id: WorkspaceRemedy['id'];
  text: string;
}) {
  return (
    <li className="grid min-w-0 gap-1.5" data-remedy={id}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="min-w-0 flex-[1_1_16rem]">{text}</p>
        {children}
      </div>
      {command ? <CommandBlock command={command} /> : null}
    </li>
  );
}

function Remedy({ remedy }: { remedy: WorkspaceRemedy }) {
  if (remedy.id === 'encrypt') return <EncryptVault remedy={remedy} />;
  return (
    <RemedyLine command={remedy.command} id={remedy.id} text={remedy.text}>
      {remedy.id === 'elsewhere' ? (
        <Button
          className="h-7"
          onClick={() => window.dispatchEvent(new Event(NEW_WORKSPACE_EVENT))}
          size="sm"
          variant="outline"
        >
          {t`New workspace`}
        </Button>
      ) : null}
    </RemedyLine>
  );
}

/** What the person can do about programs that may not start here, each with its control. */
export function WorkspaceRemedies({
  command,
  refusal,
}: {
  /** What was not run, for the person to run it themselves. */
  command?: string;
  refusal: WorkspaceRefusal;
}) {
  if (!command && !refusal.remedies.length) return null;
  return (
    <div className="grid min-w-0 gap-3">
      {command ? (
        <div className="grid min-w-0 gap-1.5" data-remedy="yourself">
          <p>{t`You can run it yourself. It then runs as you, outside ${ph({ agent: vocab.agent })}'s sandbox.`}</p>
          <CommandBlock command={command} />
        </div>
      ) : null}
      {refusal.remedies.length ? (
        <div className="grid min-w-0 gap-1.5">
          <p className="text-muted-foreground">
            {refusal.remedies.length > 1
              ? t`So that ${ph({ agent: vocab.agent })} can run it, do one of these:`
              : t`So that ${ph({ agent: vocab.agent })} can run it:`}
          </p>
          <ul className="grid min-w-0 gap-2">
            {refusal.remedies.map((remedy) => (
              <Remedy key={remedy.id} remedy={remedy} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** No program runs in this workspace: why, and what to do, in full. */
export function WorkspaceRefusalNotice({
  command,
  placement,
  refusal,
}: {
  command?: string;
  placement: 'call' | 'message';
  refusal: WorkspaceRefusal;
}) {
  return (
    <div
      className={
        placement === 'message'
          ? 'flex min-w-0 items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm'
          : 'ml-[22px] flex min-w-0 items-start gap-2 py-1 text-menu text-muted-foreground'
      }
      data-placement={placement}
      data-slot="workspace-refusal"
    >
      <ShieldAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="grid min-w-0 flex-1 gap-2 [overflow-wrap:anywhere]">
        <div>
          <p className="text-foreground">{refusal.headline}</p>
          <p className="text-muted-foreground">{refusal.text}</p>
        </div>
        <WorkspaceRemedies command={command} refusal={refusal} />
      </div>
    </div>
  );
}
