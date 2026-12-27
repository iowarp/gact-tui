import { vocab } from '@/lib/brand-vocabulary';
import type { Session } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftIcon, ChevronDownIcon, SendIcon, SparklesIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRepository } from '@/hooks/use-repository';
import { useLiveSessionTranscript } from '@/hooks/use-live-session-transcript';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import { isSessionActive } from '@/lib/session-state';
import type { ClioModelOption } from '@/lib/model-options';
import { useProviderGroups } from '@/hooks/use-provider-groups';
import { ClioModelPicker } from './model-picker';
import type { ClioWorkbenchOpenRequest } from './workbench';
import { ClioConversation } from './conversation';
import { NamedTooltip } from './primitives/icon-button';
import { useKeysAria } from '@/lib/shortcuts/hooks';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

const { agent } = vocab;

/** Back to the results: Shift+Tab from the question, or Esc anywhere in the assistant. */
const BACK_KEYS = ['Shift+Tab', 'Esc'] as const;

/** An isolated real CLIO session: Tab selects the mode; Enter starts inference. */
export function ClioSearchAssistant({
  workspaceId,
  parentSessionId,
  query,
  onQueryChange,
  onBack,
  onClose,
  onOpenResource,
}: {
  workspaceId: string;
  parentSessionId?: string;
  query: string;
  onQueryChange: (query: string) => void;
  onBack: () => void;
  onClose: () => void;
  onOpenResource?: (request: ClioWorkbenchOpenRequest) => void;
}) {
  const repository = useRepository();
  const backAria = useKeysAria(BACK_KEYS);
  const { settings } = useConnectionSettings();
  const [session, setSession] = useState<Session>();
  const [model, setModel] = useState<ClioModelOption>();
  const { options, catalog } = useProviderGroups();
  const held = useRef<Session | undefined>(undefined);
  const alive = useRef(true);
  const sending = useRef(false);
  const question = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const { entities, messages, transcript, earlier, history, isReloading, reload } =
    useLiveSessionTranscript(session?.workspace_id ?? workspaceId, session?.id, 'search');
  const hasGap = history.status === 'partial' && history.reason === 'gap';
  const gapError = hasGap ? history.error : undefined;
  const gapWarning = Boolean(gapError) || (hasGap && !isReloading);
  const transcriptError = transcript.error?.message;
  const showRecoveryAlert = Boolean(
    session && (gapWarning || (transcriptError && messages.length > 0)),
  );
  const handleReload = () => reload();
  const fleet = useQuery({
    queryKey: ['fleet-settings', settings.endpoint, connectionScope(settings)],
    queryFn: ({ signal }) => repository.fleetSettings(signal),
  });
  const active = Boolean(
    session && isSessionActive(entities.sessions[session.id]?.state ?? session.state),
  );
  const unavailable = Boolean(fleet.data && fleet.data.search === undefined);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const previous = held.current;
      held.current = undefined;
      if (previous)
        void repository.deleteSession(previous.id).catch((reason: unknown) =>
          toast.error(t`${agent} Search could not be closed`, {
            description: reason instanceof Error ? reason.message : t`The service rejected it.`,
          }),
        );
    };
  }, [repository]);

  const ask = async () => {
    const text = query.trim();
    if (!text || sending.current || active || unavailable) return;
    sending.current = true;
    setSubmitting(true);
    setError(undefined);
    try {
      const current =
        held.current ??
        (await repository.openSearchSession({
          workspace_id: workspaceId,
          ...(parentSessionId ? { parent_session_id: parentSessionId } : {}),
        }));
      if (!alive.current) {
        await repository.deleteSession(current.id);
        return;
      }
      held.current = current;
      setSession(current);
      const id = `search-${crypto.randomUUID()}`;
      await repository.submitMessage(current.id, {
        client_message_id: id,
        idempotency_key: id,
        behavior: { execution_mode: 'execute', confirmation_policy: 'ask' },
        delivery: 'start',
        ...(model ? { model: { provider_id: model.providerId, model_id: model.id } } : {}),
        parts: [{ type: 'text', text }],
      });
      if (alive.current) onQueryChange('');
    } catch (reason) {
      if (alive.current)
        setError(
          reason instanceof Error
            ? reason.message
            : t`The connected service could not start the search assistant.`,
        );
    } finally {
      sending.current = false;
      if (alive.current) setSubmitting(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-col" data-slot="search-assistant">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <NamedTooltip label={t`Back to search results`} keys={BACK_KEYS}>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t`Back to search results`}
            aria-keyshortcuts={backAria}
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </Button>
        </NamedTooltip>
        <SparklesIcon aria-hidden="true" className="size-4 text-info" />
        <span className="text-sm font-semibold">{t`${agent} Search`}</span>
        <ClioModelPicker
          title={t`Choose ${agent} Search model`}
          options={options}
          model={
            model?.id ??
            session?.model_id ??
            fleet.data?.search?.model_id ??
            fleet.data?.fast?.model_id
          }
          provider={
            model?.providerId ??
            session?.provider_id ??
            fleet.data?.search?.provider_id ??
            fleet.data?.fast?.provider_id
          }
          catalogStatus={catalog.isPending ? 'loading' : catalog.isError ? 'error' : 'ready'}
          onRetryCatalog={() => void catalog.refetch()}
          onChange={setModel}
          // After a pick, typing resumes in the question; Enter must ask, not reopen the picker.
          returnFocus={() => question.current?.focus()}
          trigger={
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto min-w-0 max-w-[45%] shrink gap-1 px-1.5 text-xs font-normal"
              aria-label={t`Choose ${agent} Search model`}
              disabled={submitting || active || unavailable}
            >
              <span className="truncate">
                {model?.id ??
                  session?.model_id ??
                  fleet.data?.search?.model_id ??
                  fleet.data?.fast?.model_id ??
                  (fleet.data?.fast === undefined
                    ? t`Conversation or service model`
                    : t`Fast model`)}
              </span>
              <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0" />
            </Button>
          }
        />
        <Link className="text-xs text-primary" to="/settings/fleet" onClick={onClose}>
          {t`Fleet`}
        </Link>
      </div>
      <form
        className="flex gap-2 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <Input
          ref={question}
          autoFocus
          aria-label={t`Ask ${agent} Search`}
          placeholder={t`Ask about conversations, messages, and files…`}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Tab' && event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onBack();
            }
          }}
        />
        <Button
          type="submit"
          aria-label={t`Search with ${agent}`}
          disabled={!query.trim() || submitting || active || unavailable}
        >
          <SendIcon className="size-4" />
        </Button>
      </form>
      <p className="px-3 pb-2 text-xs text-muted-foreground">
        {t`Read-only search across this connected service’s workspaces.`}
      </p>
      {unavailable ? (
        <p role="status" className="px-3 pb-3 text-sm">
          {t`Search is unavailable on this connection. Update its agent to enable it.`}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mx-3 mb-3 rounded-md border border-destructive p-3 text-sm">
          {error}
        </p>
      ) : null}
      {showRecoveryAlert ? (
        <Alert className="mx-3 mb-3 w-auto shrink-0" variant="destructive">
          <AlertTitle>
            {gapWarning
              ? t`Some updates may be missing`
              : t`The latest messages could not be loaded`}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">
              {gapError ??
                transcriptError ??
                t`Reload the conversation if anything looks out of date.`}
            </span>
            <Button
              className="shrink-0"
              disabled={isReloading}
              onClick={handleReload}
              size="xs"
              type="button"
              variant="outline"
            >
              {isReloading ? t`Reloading…` : t`Reload`}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {session ? (
        <div
          className="h-[48dvh] min-h-48 border-t"
          onClick={(event) => {
            const link = (event.target as HTMLElement).closest('a');
            if (link?.getAttribute('href')?.startsWith('/workspaces/')) onClose();
          }}
        >
          <ClioConversation
            sessionId={session.id}
            workspaceId={session.workspace_id}
            earlier={earlier}
            messages={messages}
            tools={entities.tools}
            tasks={entities.tasks}
            subagents={entities.subagents}
            artifacts={entities.artifacts}
            surfaces={entities.surfaces}
            loading={transcript.isPending}
            error={showRecoveryAlert ? undefined : transcriptError}
            onReload={handleReload}
            onOpenFileReference={(path, location) => {
              onOpenResource?.({
                kind: 'workspace-file',
                ...location,
                workspaceId: location.workspaceId ?? session.workspace_id,
                path,
              });
              onClose();
            }}
          />
        </div>
      ) : (
        <div className="px-6 py-10 text-center text-sm text-muted-foreground">
          <Trans>
            Find a previous decision, locate a passage, or ask what your files say.
            <br />
            Press Enter to search with the selected model.
          </Trans>
        </div>
      )}
      {submitting || active ? (
        <p role="status" className="px-3 pb-3 text-xs text-muted-foreground">
          {t`Searching…`}
        </p>
      ) : null}
    </div>
  );
}
