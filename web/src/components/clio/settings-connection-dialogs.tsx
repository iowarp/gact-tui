import { ServerIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DialogFrame } from '@/components/clio/primitives/dialog-frame';
import { SettingsRow } from '@/components/clio/settings-row';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@/components/ui/input';
import { normalizeEndpoint, type SavedConnection } from '@/lib/connection';
import { DeleteIcon, EditIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import type { RenameConnectionResult } from '@/providers/connection-provider';
import { deployNameError, isSameKnownService, type KnownServiceName } from './deploy-name';
import { CONNECTION_FIELD, endpointError } from './settings-connection-runtime';
import { ph, t } from '@lingui/core/macro';

function normalizedEndpointOrRaw(endpoint: string): string {
  try {
    return normalizeEndpoint(endpoint);
  } catch {
    return endpoint;
  }
}

/** Save another agent to switch to later; it is not connected to yet. */
export function AddAgentDialog({
  open,
  onOpenChange,
  known,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  known: readonly KnownServiceName[];
  onAdd: (connection: SavedConnection, name: string) => RenameConnectionResult | void;
}) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitError, setSubmitError] = useState<string>();
  const normalized = endpointError(address) ? undefined : normalizeEndpoint(address.trim());
  const nameError = deployNameError(name, known, () => false);
  const addressError =
    endpointError(address) ??
    (normalized && known.some((service) => normalizedEndpointOrRaw(service.endpoint) === normalized)
      ? t`This agent is already saved.`
      : undefined);
  const close = (next: boolean) => {
    if (!next) {
      setName('');
      setAddress('');
      setTouched(false);
      setSubmitError(undefined);
    }
    onOpenChange(next);
  };
  const add = () => {
    setTouched(true);
    if (nameError || addressError || !normalized) return;
    const result = onAdd({ endpoint: normalized }, name.trim());
    if (result && !result.ok) {
      setSubmitError(result.error);
      return;
    }
    close(false);
  };
  return (
    <DialogFrame
      open={open}
      onOpenChange={close}
      icon={<ServerIcon className="size-4" />}
      title={t`Add an agent`}
      description={t`Save another agent to switch to. Nothing changes until you switch.`}
      confirm={{
        label: t`Add`,
        onConfirm: add,
        disabled: touched && Boolean(nameError || addressError),
      }}
      secondary={
        <Button asChild className="mr-auto px-1.5" variant="link">
          <Link to="/?intent=connect">{t`More ways to connect…`}</Link>
        </Button>
      }
    >
      <SettingsRow title={t`Name`} htmlFor="add-agent-name" error={touched ? nameError : undefined}>
        <Input
          className={CONNECTION_FIELD}
          data-initial-focus=""
          id="add-agent-name"
          onChange={(event) => {
            setName(event.target.value);
            setSubmitError(undefined);
          }}
          // i18n-ignore: an example value in the field's own syntax, not words
          placeholder="ares-genesis"
          value={name}
        />
      </SettingsRow>
      <SettingsRow
        title={t`Address`}
        htmlFor="add-agent-address"
        info={t`The agent’s full address, including http or https.`}
        error={submitError ?? (touched ? addressError : undefined)}
      >
        <Input
          autoCapitalize="off"
          autoCorrect="off"
          className={cn(CONNECTION_FIELD, 'font-mono')}
          id="add-agent-address"
          inputMode="url"
          onChange={(event) => {
            setAddress(event.target.value);
            setSubmitError(undefined);
          }}
          // i18n-ignore: an example value in the field's own syntax, not words
          placeholder="https://agent.example.org"
          spellCheck={false}
          value={address}
        />
      </SettingsRow>
    </DialogFrame>
  );
}

/** Give a saved agent another name. */
export function RenameAgentDialog({
  connection,
  known,
  onOpenChange,
  onRename,
}: {
  connection?: KnownServiceName;
  known: readonly KnownServiceName[];
  onOpenChange: (open: boolean) => void;
  onRename: (name: string) => RenameConnectionResult | void;
}) {
  const [draft, setDraft] = useState<string>();
  const [submitError, setSubmitError] = useState<string>();
  const value = draft ?? connection?.label ?? '';
  const validationError = connection
    ? deployNameError(value, known, (other) => isSameKnownService(other, connection))
    : undefined;
  const close = (next: boolean) => {
    if (!next) {
      setDraft(undefined);
      setSubmitError(undefined);
    }
    onOpenChange(next);
  };
  return (
    <DialogFrame
      open={Boolean(connection)}
      onOpenChange={close}
      icon={<EditIcon className="size-4" />}
      title={t`Rename agent`}
      description={connection?.endpoint}
      confirm={{
        label: t`Rename`,
        disabled: Boolean(validationError),
        onConfirm: () => {
          if (validationError) return;
          const result = onRename(value.trim());
          if (result && !result.ok) {
            setSubmitError(result.error);
            return;
          }
          close(false);
        },
      }}
    >
      <SettingsRow
        title={t`Name`}
        htmlFor="rename-agent-name"
        error={submitError ?? (draft === undefined ? undefined : validationError)}
      >
        <Input
          className={CONNECTION_FIELD}
          data-initial-focus=""
          id="rename-agent-name"
          onChange={(event) => {
            setDraft(event.target.value);
            setSubmitError(undefined);
          }}
          value={value}
        />
      </SettingsRow>
    </DialogFrame>
  );
}

/** Forget a saved agent on this computer; the agent itself is untouched. */
export function RemoveAgentDialog({
  connection,
  error,
  pending = false,
  onOpenChange,
  onRemove,
}: {
  connection?: { endpoint: string; name: string };
  error?: string;
  pending?: boolean;
  onOpenChange: (open: boolean) => void;
  onRemove: () => void;
}) {
  return (
    <DialogFrame
      alert
      open={Boolean(connection)}
      onOpenChange={(open) => {
        if (!open && pending) return;
        onOpenChange(open);
      }}
      icon={<DeleteIcon className="size-4" />}
      title={connection?.name ? t`Remove ${ph({ name: connection.name })}?` : t`Remove agent?`}
      description={t`Forgets its address and saved access on this computer. The agent keeps running.`}
      confirm={{
        label: t`Remove`,
        pending,
        pendingLabel: t`Removing…`,
        disabled: pending,
        tone: 'destructive',
        onConfirm: onRemove,
      }}
    >
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </DialogFrame>
  );
}
