import { HandshakeIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { usePeerCardCheck, type usePeerActions } from '@/hooks/use-peer-actions';
import { vocab } from '@/lib/brand-vocabulary';
import type { ExternalAgentEntry } from '@/lib/external-agents';
import { identifierInputProps, proseInputProps } from '@/lib/identifier-input';
import type { PeerCard } from '@/lib/peer-card';
import {
  cardCheckBody,
  decodePeer,
  newPeerBody,
  peerChanges,
  peerCheckFailure,
  peerDraft,
  peerFailure,
  peerKindLabel,
  proposedCardId,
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
import { PeerCardView, PeerKeptCard } from './settings-peer-card';
import { SettingsChoice, SettingsRow } from './settings-row';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

const TEXTAREA =
  'min-h-[3.25rem] resize-none px-2.5 py-1.5 text-menu whitespace-pre-wrap md:text-menu dark:bg-sidebar';

/** The problem of a card that belongs at the token's field. */
const TOKEN_REQUIRED = 'a2a_token_required';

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

function OptionalHint({
  hint,
  field,
  children,
}: {
  hint?: ReactNode;
  field: PeerField;
  children: ReactNode;
}) {
  return hint ? (
    <Hinted field={field} hint={hint}>
      {children}
    </Hinted>
  ) : (
    children
  );
}

/** What a card was read with: with another address or token it says nothing. */
const readWith = (draft: PeerDraft) =>
  JSON.stringify([draft.card.trim(), draft.token.mode, tokenText(draft.token)]);
const tokenText = (token: TokenDraft) => (token.mode === 'set' ? token.value.trim() : '');

/** A long text shortened to what a field's placeholder can show. */
const brief = (text: string) => (text.length > 160 ? `${text.slice(0, 159).trimEnd()}…` : text);

/**
 * Add a peer, or change what the service lets a person change of one. A refused change
 * is explained at the field it is about, and the form keeps what was typed.
 *
 * An agent at an address is described by its own card, so its address is checked first:
 * the person sees the card, then adds the peer. Another address is checked again.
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
  const check = usePeerCardCheck();
  const [checked, setChecked] = useState<{ card: PeerCard; with: string; asked: boolean }>();
  const [takesCard, setTakesCard] = useState(false);
  const cardHeading = useRef<HTMLHeadingElement>(null);
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);
  const pending = actions.add.isPending || actions.change.isPending;
  const address = draft.card.trim();
  const moved = kind === 'a2a' && Boolean(address) && address !== (peer?.card ?? '');
  const live = checked?.with === readWith(draft) ? checked.card : undefined;
  // The card a new address is about is seen before it is saved.
  const mustCheck = kind === 'a2a' && !live && (peer ? moved : true);
  const newCard = Boolean(live) && peer?.source === 'person' && (moved || takesCard);
  const changes = peer
    ? { ...peerChanges(peer, draft), ...(newCard ? { refresh_card: true } : {}) }
    : undefined;
  const card = live ?? checked?.card ?? peer?.keptCard;
  const fromCard = kind === 'a2a' && (!peer || peer.source === 'person') ? card : undefined;

  const shows = (field: PeerField): boolean => {
    if (peer) return peer.editable.has(field);
    if (field === 'card' || field === 'token') return kind === 'a2a';
    if (field === 'required_skills') return kind === 'a2a' && Boolean(checked);
    // What the card says is asked for once there is a card to say it.
    if (field === 'title' || field === 'description') return kind === 'acp' || Boolean(checked);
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
      field === (focusField ?? (kind === 'a2a' ? 'card' : 'title')) ? '' : undefined,
  });

  /** Read the card. `asked`: the form's own button did, so focus goes on to the card. */
  const runCheck = (asked: boolean) => {
    if (!address || check.isPending || pending) return;
    setFailure(undefined);
    const checking = readWith(draft);
    check.mutate(cardCheckBody(draft, peer), {
      onSuccess: (read) => {
        setTakesCard(false);
        setChecked({ card: read, with: checking, asked });
        if (!idEdited && !peer)
          setDraft((current) => ({ ...current, id: proposedCardId(read, current.card) }));
        if (
          readWith(latest.current) === checking &&
          read.live?.problems.some(({ code }) => code === TOKEN_REQUIRED)
        )
          setFailure({
            field: 'token',
            text: t`This agent needs a token. Enter it, then check again.`,
          });
      },
      onError: (error) => {
        // Something else was typed meanwhile: what was refused is no longer there.
        if (readWith(latest.current) !== checking) return;
        setFailure(peerCheckFailure(error));
      },
    });
  };
  useEffect(() => {
    if (!checked?.asked || checked.card.live?.problems.some(({ code }) => code === TOKEN_REQUIRED))
      return;
    cardHeading.current?.focus({ preventScroll: true });
    cardHeading.current?.closest('section')?.scrollIntoView({ block: 'nearest' });
  }, [checked]);
  // The list says the card changed: what is new shows without being asked for.
  const readOnOpen = useRef(peer?.cardChanged === true && !focusField);
  useEffect(() => {
    if (!readOnOpen.current) return;
    readOnOpen.current = false;
    runCheck(false);
  });

  const usable = kind === 'acp' || !live || live.live?.usable !== false;
  const complete = peer
    ? Object.keys(changes ?? {}).length > 0 && (usable || !moved)
    : Boolean(draft.id.trim() && usable && (kind === 'a2a' || draft.command.trim()));
  const submit = () => {
    if (mustCheck) return runCheck(true);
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
      confirm={
        mustCheck
          ? {
              label: t({ message: 'Check', context: 'verb: read an agent’s card' }),
              pending: check.isPending,
              pendingLabel: t`Checking…`,
              onConfirm: submit,
              disabled: !address || check.isPending,
            }
          : {
              label: peer ? t`Save changes` : t`Add peer`,
              pending,
              pendingLabel: t`Saving…`,
              onConfirm: submit,
              disabled: !complete || pending,
            }
      }
      description={
        peer?.source === 'plugin'
          ? t`A plugin provides this peer. You can set where it is and the token it asks for.`
          : undefined
      }
      // With a card the form is tall: it takes the window's height from the top.
      growDown={Boolean(peer) || !checked}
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
        {kind === 'acp' ? null : peer ? (
          <PeerKeptCard
            checking={check.isPending}
            live={live}
            onCheck={address ? () => runCheck(false) : undefined}
            peer={peer}
            problemAtField={failedField === 'token' ? TOKEN_REQUIRED : undefined}
            stale={mustCheck}
            take={
              peer.source === 'person'
                ? { onTake: () => setTakesCard(true), pending: false, chosen: moved || takesCard }
                : undefined
            }
            headingRef={cardHeading}
          />
        ) : checked ? (
          <PeerCardView
            actions={
              <Button
                disabled={check.isPending}
                onClick={() => runCheck(false)}
                size="sm"
                type="button"
                variant="outline"
              >
                {check.isPending ? t`Checking…` : t`Check again`}
              </Button>
            }
            card={checked.card}
            headingRef={cardHeading}
            problemAtField={failedField === 'token' ? TOKEN_REQUIRED : undefined}
            stale={mustCheck}
          />
        ) : null}
        {shows('title') ? (
          <SettingsRow
            error={errorAt('title')}
            fullWidth
            htmlFor={fieldId('title')}
            title={t`Name`}
          >
            <OptionalHint
              field="title"
              hint={
                fromCard
                  ? draft.title.trim()
                    ? t`Yours. Clear it to use the name on the card.`
                    : t`Optional. Left empty, the name on the card is used.`
                  : undefined
              }
            >
              <Input
                {...proseInputProps}
                {...control('title', { hinted: Boolean(fromCard) })}
                onChange={(event) => {
                  const title = event.target.value;
                  // An agent with a card has its id from the card.
                  update(
                    'title',
                    idEdited || kind === 'a2a' ? { title } : { title, id: proposedPeerId(title) },
                  );
                }}
                placeholder={fromCard?.name}
                value={draft.title}
              />
            </OptionalHint>
          </SettingsRow>
        ) : null}
        {peer || (kind === 'a2a' && !checked) ? null : (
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
            title={kind === 'a2a' ? t`When to use it` : t`What it does`}
          >
            <Hinted
              field="description"
              hint={
                fromCard
                  ? draft.description.trim()
                    ? t`Yours. Agents decide by it when to hand work over. Clear it to use the card.`
                    : t`Optional. Left empty, agents decide by what the card says it does and by its skills.`
                  : t`An agent decides by this text when to hand work to the peer.`
              }
            >
              <Textarea
                {...control('description', { hinted: true })}
                className={TEXTAREA}
                onChange={(event) => update('description', { description: event.target.value })}
                placeholder={
                  fromCard
                    ? brief(fromCard.description)
                    : t`Gives the weather forecast for a place and a date.`
                }
                rows={fromCard ? 3 : 2}
                value={draft.description}
              />
            </Hinted>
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
