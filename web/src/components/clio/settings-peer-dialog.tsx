import { HandshakeIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { usePeerActions } from '@/hooks/use-peer-actions';
import { vocab } from '@/lib/brand-vocabulary';
import type { ExternalAgentEntry } from '@/lib/external-agents';
import { identifierInputProps, proseInputProps } from '@/lib/identifier-input';
import {
  decodePeer,
  newPeerBody,
  peerChanges,
  peerDraft,
  peerFailure,
  peerKindLabel,
  proposedPeerId,
  type Peer,
  type PeerDraft,
  type PeerFailure,
  type PeerField,
  type PeerProtocol,
  type PeerWorkspaceMode,
  type TokenDraft,
} from '@/lib/peers';
import { DialogFrame } from './primitives/dialog-frame';
import { SettingsChoice, SettingsRow } from './settings-row';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

const TEXTAREA =
  'min-h-[3.25rem] resize-none px-2.5 py-1.5 text-menu whitespace-pre-wrap md:text-menu dark:bg-sidebar';

const fieldId = (field: PeerField) => `peer-${field.replaceAll('_', '-')}`;

/** A control with its explanation under it: a phone's sheet has no hover to read it from. */
function Hinted({
  hint,
  field,
  children,
}: {
  hint: ReactNode;
  field: PeerField;
  children: ReactNode;
}) {
  return (
    <div className="grid w-full min-w-0 gap-1">
      {children}
      <p
        className="text-label text-pretty whitespace-normal text-muted-foreground"
        id={`${fieldId(field)}-hint`}
      >
        {hint}
      </p>
    </div>
  );
}

/**
 * Add a peer, or change what the service lets a person change of one. A refused change
 * is explained at the field it is about, and the form keeps what was typed.
 */
export function PeerDialog({
  peer,
  focusField,
  actions,
  onLocked,
  onClose,
  onSaved,
}: {
  /** The peer being changed; a new one when absent. */
  peer?: Peer;
  /** The field that puts the peer's problem right, focused first. */
  focusField?: PeerField;
  actions: ReturnType<typeof usePeerActions>;
  onLocked: (reason: string) => void;
  onClose: () => void;
  onSaved: (saved: Peer | undefined) => void;
}) {
  const [kind, setKind] = useState<PeerProtocol>(peer?.protocol === 'acp' ? 'acp' : 'a2a');
  const [draft, setDraft] = useState<PeerDraft>(() => peerDraft(peer));
  const [idEdited, setIdEdited] = useState(false);
  const [failure, setFailure] = useState<PeerFailure>();
  const pending = actions.add.isPending || actions.change.isPending;
  const changes = peer ? peerChanges(peer, draft) : undefined;

  const shows = (field: PeerField): boolean => {
    if (peer) return peer.editable.has(field);
    if (field === 'card' || field === 'token' || field === 'required_skills') return kind === 'a2a';
    if (field === 'command' || field === 'args' || field === 'workspace_mode')
      return kind === 'acp';
    return true;
  };
  const failedField = failure?.field && shows(failure.field) ? failure.field : undefined;
  const errorAt = (field: PeerField) => (failedField === field ? failure?.text : undefined);
  const update = (field: PeerField, patch: Partial<PeerDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (!failedField || failedField === field) setFailure(undefined);
  };
  useEffect(() => {
    if (failedField) document.getElementById(fieldId(failedField))?.focus();
  }, [failure, failedField]);
  /** Attributes every field shares: its id, its error state, and where focus starts. */
  const control = (field: PeerField, options: { hinted?: boolean } = {}) => ({
    id: fieldId(field),
    'aria-invalid': failedField === field || undefined,
    'aria-describedby': options.hinted ? `${fieldId(field)}-hint` : undefined,
    'data-initial-focus':
      field === (focusField ?? (peer?.source === 'plugin' ? 'card' : 'title')) ? '' : undefined,
  });

  const complete = peer
    ? Object.keys(changes ?? {}).length > 0
    : Boolean(draft.id.trim() && (kind === 'a2a' ? draft.card.trim() : draft.command.trim()));
  const submit = () => {
    if (!complete || pending) return;
    setFailure(undefined);
    const callbacks = {
      onSuccess: (answer: { agent: ExternalAgentEntry | null }) =>
        onSaved(answer.agent ? decodePeer(answer.agent) : undefined),
      onError: (error: unknown) => {
        const refused = peerFailure(error);
        if (refused.locked) onLocked(refused.text);
        else setFailure(refused);
      },
    };
    if (peer) actions.change.mutate({ id: peer.id, changes: changes ?? {} }, callbacks);
    else actions.add.mutate(newPeerBody(kind, draft), callbacks);
  };

  return (
    <DialogFrame
      confirm={{
        label: peer ? t`Save changes` : t`Add peer`,
        pending,
        pendingLabel: t`Saving…`,
        onConfirm: submit,
        disabled: !complete || pending,
      }}
      description={
        peer?.source === 'plugin'
          ? t`A plugin provides this peer. You can set where it is and the token it asks for.`
          : undefined
      }
      growDown
      icon={<HandshakeIcon className="size-4" />}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      open
      srDescription={t`An agent outside ${agent} that a conversation can hand work to.`}
      title={peer ? t`Change ${ph({ peer: peer.title })}` : t`Add a peer`}
    >
      <form
        className="@container grid min-w-0"
        data-slot="peer-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {peer ? null : (
          <SettingsRow fullWidth stacked title={t`Kind`}>
            <SettingsChoice
              id="peer-kind"
              label={t`Kind of peer`}
              onChange={(value) => {
                setKind(value as PeerProtocol);
                setFailure(undefined);
              }}
              options={[
                { value: 'a2a', label: peerKindLabel('a2a') },
                { value: 'acp', label: peerKindLabel('acp') },
              ]}
              value={kind}
            />
          </SettingsRow>
        )}
        {shows('title') ? (
          <SettingsRow
            error={errorAt('title')}
            fullWidth
            htmlFor={fieldId('title')}
            title={t`Name`}
          >
            <Input
              {...proseInputProps}
              {...control('title')}
              onChange={(event) => {
                const title = event.target.value;
                update('title', idEdited ? { title } : { title, id: proposedPeerId(title) });
              }}
              value={draft.title}
            />
          </SettingsRow>
        ) : null}
        {peer ? null : (
          <SettingsRow error={errorAt('id')} fullWidth htmlFor={fieldId('id')} title={t`Id`}>
            <Hinted
              field="id"
              hint={t`Other agents and scripts call the peer by this id. It can’t be changed later.`}
            >
              <Input
                {...control('id', { hinted: true })}
                className="font-mono"
                maxLength={64}
                onChange={(event) => {
                  // Cleared, the id follows the name again.
                  setIdEdited(Boolean(event.target.value));
                  update('id', { id: event.target.value });
                }}
                value={draft.id}
              />
            </Hinted>
          </SettingsRow>
        )}
        {shows('description') ? (
          <SettingsRow
            error={errorAt('description')}
            fullWidth
            htmlFor={fieldId('description')}
            title={t`What it does`}
          >
            <Hinted
              field="description"
              hint={t`An agent decides by this text when to hand work to the peer.`}
            >
              <Textarea
                {...control('description', { hinted: true })}
                className={TEXTAREA}
                onChange={(event) => update('description', { description: event.target.value })}
                placeholder={t`Gives the weather forecast for a place and a date.`}
                rows={2}
                value={draft.description}
              />
            </Hinted>
          </SettingsRow>
        ) : null}
        {shows('card') ? (
          <SettingsRow
            error={errorAt('card')}
            fullWidth
            htmlFor={fieldId('card')}
            stacked
            title={t`Address`}
          >
            <Hinted
              field="card"
              hint={t`The address of its agent card (A2A), or of the server that has one.`}
            >
              <Input
                {...control('card', { hinted: true })}
                className="font-mono"
                inputMode="url"
                onChange={(event) => update('card', { card: event.target.value })}
                // i18n-ignore: an example value in the field's own syntax, not words
                placeholder="https://weather.example.org"
                value={draft.card}
              />
            </Hinted>
          </SettingsRow>
        ) : null}
        {shows('token') ? (
          <SettingsRow
            error={errorAt('token')}
            fullWidth
            htmlFor={draft.token.mode === 'set' ? fieldId('token') : undefined}
            title={t`Token`}
          >
            <TokenControl
              control={control('token', { hinted: true })}
              onChange={(token) => update('token', { token })}
              saved={peer?.tokenSet ?? false}
              token={draft.token}
            />
          </SettingsRow>
        ) : null}
        {shows('required_skills') ? (
          <SettingsRow
            error={errorAt('required_skills')}
            fullWidth
            htmlFor={fieldId('required_skills')}
            title={t`Skills it must offer`}
          >
            <Hinted
              field="required_skills"
              hint={t`Optional. One skill id on each line. The peer isn’t used if it lacks one.`}
            >
              <Textarea
                {...identifierInputProps}
                {...control('required_skills', { hinted: true })}
                className={`${TEXTAREA} font-mono`}
                onChange={(event) => update('required_skills', { skills: event.target.value })}
                rows={2}
                value={draft.skills}
              />
            </Hinted>
          </SettingsRow>
        ) : null}
        {shows('command') ? (
          <SettingsRow
            error={errorAt('command')}
            fullWidth
            htmlFor={fieldId('command')}
            title={t`Program`}
          >
            <Hinted
              field="command"
              hint={t`Its name or full path. It must speak the Agent Client Protocol (ACP).`}
            >
              <Input
                {...control('command', { hinted: true })}
                className="font-mono"
                onChange={(event) => update('command', { command: event.target.value })}
                // i18n-ignore: an example value in the field's own syntax, not words
                placeholder="notebook-agent"
                value={draft.command}
              />
            </Hinted>
          </SettingsRow>
        ) : null}
        {shows('args') ? (
          <SettingsRow
            error={errorAt('args')}
            fullWidth
            htmlFor={fieldId('args')}
            title={t`Arguments`}
          >
            <Hinted field="args" hint={t`Optional. One argument on each line, without quotes.`}>
              <Textarea
                {...identifierInputProps}
                {...control('args', { hinted: true })}
                className={`${TEXTAREA} font-mono`}
                onChange={(event) => update('args', { args: event.target.value })}
                rows={2}
                value={draft.args}
              />
            </Hinted>
          </SettingsRow>
        ) : null}
        {shows('workspace_mode') ? (
          <SettingsRow error={errorAt('workspace_mode')} fullWidth title={t`Works in`}>
            <Hinted
              field="workspace_mode"
              hint={
                draft.workspaceMode === 'worktree'
                  ? t`It gets a separate Git checkout, so its changes stay apart from the folder.`
                  : t`It works in the conversation’s folder and changes the files there.`
              }
            >
              <SettingsChoice
                id={fieldId('workspace_mode')}
                label={t`Works in`}
                onChange={(value) =>
                  update('workspace_mode', { workspaceMode: value as PeerWorkspaceMode })
                }
                options={[
                  { value: 'cwd', label: t`The folder` },
                  { value: 'worktree', label: t`A checkout of its own` },
                ]}
                value={draft.workspaceMode}
              />
            </Hinted>
          </SettingsRow>
        ) : null}
        {failure && !failedField ? (
          <p className="pt-2 text-xs text-pretty text-destructive" role="alert">
            {failure.text}
          </p>
        ) : null}
        <button className="hidden" type="submit" />
      </form>
    </DialogFrame>
  );
}

/** The token: typed once and never shown again, only whether one is saved. */
function TokenControl({
  token,
  saved,
  control,
  onChange,
}: {
  token: TokenDraft;
  saved: boolean;
  control: Record<string, unknown> & { id: string };
  onChange: (token: TokenDraft) => void;
}) {
  if (token.mode === 'set')
    return (
      <Hinted
        field="token"
        hint={
          saved
            ? t`It replaces the saved token when you save.`
            : t`Optional. It is stored securely and never shown again.`
        }
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            {...control}
            // Replacing a token is asked for here, so the field takes focus as it appears.
            autoFocus={saved}
            className="flex-1 basis-40"
            onChange={(event) => onChange({ mode: 'set', value: event.target.value })}
            type="password"
            value={token.value}
          />
          {saved ? (
            <Button
              onClick={() => onChange({ mode: 'keep' })}
              size="sm"
              type="button"
              variant="ghost"
            >
              {t`Keep the saved one`}
            </Button>
          ) : null}
        </span>
      </Hinted>
    );
  const kept = token.mode === 'keep';
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="min-w-0 flex-1 basis-32 text-menu whitespace-normal" role="status">
        {kept ? t`A token is saved` : t`The token is removed when you save`}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {/* An error about the token lands here, on the control that answers it. */}
        <Button
          aria-label={kept ? t`Replace the token` : t`Keep the token`}
          id={control.id}
          onClick={() => onChange(kept ? { mode: 'set', value: '' } : { mode: 'keep' })}
          size="sm"
          type="button"
          variant="outline"
          {...('data-initial-focus' in control
            ? { 'data-initial-focus': control['data-initial-focus'] as string | undefined }
            : {})}
        >
          {kept ? t`Replace` : t({ message: 'Keep', context: 'a saved token' })}
        </Button>
        {kept ? (
          <Button
            aria-label={t`Remove the token`}
            onClick={() => onChange({ mode: 'remove' })}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t`Remove`}
          </Button>
        ) : null}
      </span>
    </div>
  );
}
