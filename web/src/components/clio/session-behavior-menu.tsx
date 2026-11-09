import type { Session } from '@clio/core/v3';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from './primitives/confirm-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SESSION_APPROVAL_OPTIONS,
  SESSION_MODE_OPTIONS,
  SESSION_MODE_PATCHES,
  type SessionBehaviorPatch,
} from './session-behavior-options';
import { BehaviorMenuItem } from './behavior-menu-item';

export type { SessionBehaviorPatch } from './session-behavior-options';

export interface ClioSessionBehaviorMenuProps {
  disabled?: boolean;
  session: Session;
  onChange: (patch: SessionBehaviorPatch) => Promise<void>;
}

export function ClioSessionBehaviorMenu({
  disabled,
  session,
  onChange,
}: ClioSessionBehaviorMenuProps) {
  const [pending, setPending] = useState(false);
  const [confirmBypass, setConfirmBypass] = useState(false);

  const change = async (patch: SessionBehaviorPatch) => {
    setPending(true);
    try {
      await onChange(patch);
      toast.success('Session behavior updated');
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to update this session');
      return false;
    } finally {
      setPending(false);
    }
  };

  const unavailable = disabled || pending;
  const selectedMode =
    SESSION_MODE_OPTIONS.find((option) => option.value === session.mode) ?? SESSION_MODE_OPTIONS[0];
  const selectedApproval =
    SESSION_APPROVAL_OPTIONS.find((option) => option.value === session.approval_mode) ??
    SESSION_APPROVAL_OPTIONS[0];
  const ModeIcon = selectedMode.icon;
  const ApprovalIcon = selectedApproval.icon;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`Work mode: ${selectedMode.label}`}
            className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
            disabled={unavailable}
            size="icon-sm"
            title={`Work mode: ${selectedMode.label}`}
            type="button"
            variant="ghost"
          >
            <ModeIcon aria-hidden="true" className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>Work mode</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            onValueChange={(value) => void change(SESSION_MODE_PATCHES[value as Session['mode']])}
            value={session.mode}
          >
            {SESSION_MODE_OPTIONS.map((option) => (
              <BehaviorMenuItem disabled={unavailable} key={option.value} option={option} />
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`Confirmation policy: ${selectedApproval.label}`}
            className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
            disabled={unavailable}
            size="icon-sm"
            title={`Confirmation policy: ${selectedApproval.label}`}
            type="button"
            variant="ghost"
          >
            <ApprovalIcon aria-hidden="true" className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>Confirmations</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            onValueChange={(value) => {
              if (value === 'bypass') setConfirmBypass(true);
              else void change({ approval_mode: value as Session['approval_mode'] });
            }}
            value={session.approval_mode}
          >
            {SESSION_APPROVAL_OPTIONS.map((option) => (
              <BehaviorMenuItem
                destructive={option.value === 'bypass'}
                disabled={unavailable}
                key={option.value}
                option={option}
              />
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        cancelLabel="Keep asking"
        confirmLabel="Bypass checks"
        description="The agent may perform supported actions without asking first."
        help="Workspace boundaries and unavailable capabilities still apply, but individual changes will not wait for review."
        onConfirm={() => change({ approval_mode: 'bypass' })}
        onOpenChange={setConfirmBypass}
        open={confirmBypass}
        pending={pending}
        title="Bypass protected-action checks?"
      />
    </>
  );
}
