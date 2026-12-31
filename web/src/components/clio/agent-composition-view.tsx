import {
  deltaWith,
  pluginReferenceId,
  emptyAgentDelta,
  type AgentDelta,
  type AgentResolution,
  type Session,
  type SessionAgent,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { useConnectorActions, useConnectors } from '@/hooks/use-connectors';
import { useDraftAgentChange, type DraftAgent } from '@/hooks/use-draft-agent-change';
import { usePluginChange, type PluginChange } from '@/hooks/use-plugin-change';
import { useInstalledAgents, usePluginCatalog } from '@/hooks/use-session-agent';
import { reportFailure } from '@/lib/behavior-refusal';
import { cardNeedsWords } from '@/lib/discover-card';
import { agentDisplayName, resolvedPluginName } from '@/lib/plugin-presentation';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { AgentPackageItemDetail } from './agent-package-item-detail';
import type { PackageItem } from './agent-package-items';
import { AgentPackages, type AgentPackagesView } from './agent-packages';
import { AgentSwitchMenu } from './agent-switch-menu';
import { AgentTabHeader, AgentUseRows, SaveAsSetupLink } from './agent-tab-overview';
import { AgentRunsWith } from './agent-tab-run-settings';
import { agentUseValues, AGENT_USE_LABELS, type AgentUseKind } from './agent-tab-values';
import { ConversationSessionChip } from './conversation-session-chip';
import { PluginChangeDialog, type PluginChangeDialogProps } from './plugin-change-dialog';
import { KeyValueRowButton, type KeyValueItem } from './primitives/key-value-grid';
import { StateView } from '@clio/view-kit/react/state-view';
import { serviceErrorDetail } from './service-error';
import { SettingsGroupLabel } from './settings-row';
import { SaveUserAgentDialog, type SaveUserAgentInput } from './save-user-agent-dialog';
import { ph, select, t } from '@lingui/core/macro';

// A row's drill-in (plugin explorer, tool tables) is its own chunk, kept off
// the first load. The panel fetches it on mount so opening a row never waits.
const loadDrillIn = () => import('./agent-tab-drill-in');
const AgentDrillIn = lazy(() => loadDrillIn().then((module) => ({ default: module.AgentDrillIn })));
const PluginExplorer = lazy(() =>
  import('./plugin-explorer').then((module) => ({ default: module.PluginExplorer })),
);
const ConnectorViewDialog = lazy(() =>
  import('./connector-view-dialog').then((module) => ({ default: module.ConnectorViewDialog })),
);

/** What the agent panel reads and changes: a conversation's agent, or a new conversation's draft. */
interface AgentChangeSource {
  supported: boolean | undefined;
  agent: {
    data?: SessionAgent;
    isPending: boolean;
    isFetching?: boolean;
    error: Error | null;
    refetch?: () => unknown;
  };
  update: { isPending: boolean; error: Error | null };
  compact: { isPending: boolean };
  propose: (change: PluginChange) => void;
  dialog: PluginChangeDialogProps;
}

/**
 * What the Agent window shows of a conversation: the setup it runs with (agent, model,
 * reasoning, confirmations) and what it can use (tools, subagents, skills,
 * instructions), each opening the plugins that bring it. Every plugin change
 * goes through the plugin-change warning (`usePluginChange`).
 */
export function AgentCompositionView({
  sessionId,
  selectedSessionId: effectiveSessionId,
  onSelectSession,
  workspaceId,
}: {
  /** The open conversation. */
  sessionId: string;
  /** The conversation whose agent is shown: the open one, or another of its workspace. */
  selectedSessionId: string;
  onSelectSession: (sessionId: string | undefined) => void;
  workspaceId?: string;
}) {
  const entitySessions = useLiveStore((state) => state.entities.sessions);
  const resolvedWorkspaceId = workspaceId || entitySessions[sessionId]?.workspace_id || '';
  const workspaceSessions = useMemo(
    () =>
      Object.values(entitySessions).filter(
        (item) => !resolvedWorkspaceId || item.workspace_id === resolvedWorkspaceId,
      ),
    [entitySessions, resolvedWorkspaceId],
  );
  const change = usePluginChange(effectiveSessionId);
  const { compact } = change;
  const compactNow = () =>
    compact.mutate(undefined, {
      onSuccess: (result) => {
        if (result.compacted)
          toast.success(t`Conversation compacted`, {
            description: t`The plugin changes are in the agent’s system prompt now.`,
          });
        else
          toast.info(t`Conversation was not compacted`, {
            description: result.reason ?? t`The service did not report a reason.`,
          });
      },
      onError: (error) => reportFailure(t`Unable to compact this conversation`, error),
    });
  return (
    <AgentComposition
      key={effectiveSessionId}
      change={change}
      onCompact={compactNow}
      onFollowOpen={() => onSelectSession(undefined)}
      onSelectSession={onSelectSession}
      openSessionId={sessionId}
      sessionId={effectiveSessionId}
      sessions={workspaceSessions}
      workspaceId={resolvedWorkspaceId}
    />
  );
}

/**
 * A new conversation's agent before its first message: the same panel, on
 * the draft. Changes apply when the first message creates the conversation.
 */
export function DraftAgentCompositionView({
  draft,
  onChange,
  library = false,
  embedded = false,
  naming = false,
}: {
  library?: boolean;
  /** Inside a pane that already scrolls, such as the Settings agent preview. */
  embedded?: boolean;
  /** Open with the save dialog up: a new agent starts as a named variation of this one. */
  naming?: boolean;
  draft: DraftAgent;
  onChange: (next: DraftAgent) => void;
}) {
  const change = useDraftAgentChange(draft, onChange);
  return (
    <AgentComposition
      change={change}
      draft
      embedded={embedded}
      library={library}
      naming={naming}
      onCompact={() => undefined}
    />
  );
}

function AgentComposition({
  change: source,
  draft = false,
  library = false,
  embedded = false,
  naming = false,
  sessionId,
  openSessionId,
  workspaceId,
  sessions = [],
  onSelectSession,
  onFollowOpen,
  onCompact,
}: {
  change: AgentChangeSource;
  draft?: boolean;
  library?: boolean;
  embedded?: boolean;
  naming?: boolean;
  sessionId?: string;
  openSessionId?: string;
  workspaceId?: string;
  sessions?: readonly Session[];
  onSelectSession?: (sessionId: string) => void;
  onFollowOpen?: () => void;
  onCompact: () => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { supported, agent, update, compact, propose, dialog } = source;
  const catalog = usePluginCatalog();
  const connectors = useConnectors();
  const { enable } = useConnectorActions();
  const [setupFor, setSetupFor] = useState<{ connector: string; plugin: string }>();
  const agents = useInstalledAgents();
  const conversationTitle = useLiveStore((state) =>
    sessionId ? state.entities.sessions[sessionId]?.title : undefined,
  );
  const [saving, setSaving] = useState(naming);
  const [view, setView] = useState<AgentUseKind>();
  const [packagesView, setPackagesView] = useState<AgentPackagesView>({});
  const [item, setItem] = useState<PackageItem>();
  const [exploring, setExploring] = useState<{ reference: string; skill?: string }>();
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void loadDrillIn();
  }, []);
  const resolution = agent.data?.resolution;
  const delta = agent.data?.delta ?? emptyAgentDelta;
  const readOnly = Boolean(agent.data?.subagent);
  const changed = delta.add.length + delta.remove.length > 0;
  // The setup without this conversation's plugin changes, to mark what differs.
  const setup = useQuery({
    queryKey: queryKeys.key('agent-draft', settings.endpoint, resolution?.agent.ref ?? '', '', ''),
    enabled: changed && supported === true && Boolean(resolution),
    queryFn: ({ signal }) =>
      repository.resolveAgent(resolution!.agent.ref, emptyAgentDelta, signal),
  });
  const save = useMutation({
    mutationFn: (input: SaveUserAgentInput) =>
      repository.saveUserAgent({
        id: input.id,
        name: input.name,
        description: input.description,
        create_only: true,
        extends: resolution!.agent.ref,
        add: delta.add,
        remove: delta.remove,
      }),
    onSuccess: async (saved) => {
      setSaving(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.key('agents', settings.endpoint) });
      toast.success(t`Saved ${ph({ name: saved.name || saved.ref })}`, {
        description: t`Choose it when you start a conversation.`,
      });
    },
  });
  const change = (next: AgentDelta, rest: Omit<PluginChange, 'delta'>) =>
    propose({ delta: next, ...rest });
  // A connector's plugin is named by its connector, as the plugin rows name it (CS-D5).
  const pluginName = (plugin: string) => {
    const id = pluginReferenceId(plugin);
    const resolved = resolution?.plugins.find((row) => row.id === id);
    if (resolved) return resolvedPluginName(resolved);
    const entry = catalog.data?.plugins.find((row) => row.ref === plugin || row.id === id);
    return entry?.title || entry?.connector?.name || id;
  };
  const addPlugin = (plugin: string, prepare?: PluginChange['prepare']) => {
    const name = pluginName(plugin);
    change(deltaWith(delta, { add: plugin }), {
      summary: prepare
        ? t`Turns ${name} on and adds it to this conversation.`
        : t`Adds ${name} to this conversation.`,
      success: t`Added ${name}`,
      failure: t`${name} was not added`,
      prepare,
    });
  };
  // A plugin whose connector is off is offered too. Adding it turns the connector on
  // first, as Discover's "+" does: at once when it needs nothing, through its setup
  // when a required value is missing, then it joins the conversation.
  const add = (plugin: string) => {
    const id = pluginReferenceId(plugin);
    const entry = catalog.data?.plugins.find((row) => row.ref === plugin || row.id === id);
    const off = entry?.connector && !entry.connector.enabled ? entry.connector : undefined;
    if (!off) {
      addPlugin(plugin);
      return;
    }
    const connector = connectors.data?.find((row) => row.id === off.id);
    if (connector && cardNeedsWords(connector)) {
      setSetupFor({ connector: connector.id, plugin });
      return;
    }
    addPlugin(plugin, async () => {
      // Its tools may download first; the enable reports ready or failed itself.
      const name = pluginName(plugin);
      const progress = toast.loading(t`Turning on ${name}…`);
      try {
        const result = await enable.mutateAsync(off.id);
        return result.state.status !== 'unreachable';
      } finally {
        toast.dismiss(progress);
      }
    });
  };
  const setupConnector = setupFor
    ? connectors.data?.find((row) => row.id === setupFor.connector)
    : undefined;
  useEffect(() => {
    if (!setupFor || !setupConnector?.enabled) return;
    setSetupFor(undefined);
    addPlugin(setupFor.plugin);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- adds once the setup turns it on
  }, [setupFor, setupConnector?.enabled]);
  const remove = (plugin: string) => {
    const name = pluginName(plugin);
    change(deltaWith(delta, { remove: plugin }), {
      removing: plugin,
      removingName: name,
      summary: t`Removes ${name} from this conversation.`,
      success: t`Removed ${name}`,
      failure: t`${name} was not removed`,
    });
  };

  if (supported === false) {
    return (
      <StateView
        detail={t`This service does not compose agents from plugins.`}
        kind="unavailable"
        title={t`Agents are not composable here`}
      />
    );
  }
  if (agent.isPending) return <StateView kind="loading" title={t`Loading agent`} />;
  if (agent.error || !resolution) {
    return agent.error ? (
      <StateView
        action={
          agent.refetch ? { label: t`Retry`, onClick: () => void agent.refetch?.() } : undefined
        }
        detail={serviceErrorDetail(agent.error.message)}
        kind="error"
        title={t`The agent couldn't be loaded`}
      />
    ) : (
      <StateView kind="empty" title={t`This conversation has no resolved agent`} />
    );
  }
  const parentName = agentDisplayName(resolution.agent.ref, agents.data);
  const setupName = resolution.agent.name || resolution.agent.id;
  const values = agentUseValues(resolution, changed ? setup.data : resolution);
  const summary = deltaSummary(delta, draft, library, parentName, pluginName);
  const aboutMeta = [
    resolution.agent.version
      ? t`${ph({ ref: resolution.agent.ref })}, version ${ph({ version: resolution.agent.version })}`
      : resolution.agent.ref,
    resolution.agent.kind === 'user' && resolution.agent.parent
      ? library
        ? t`Based on ${ph({ parent: agentDisplayName(resolution.agent.parent, agents.data) })}`
        : t`Your agent, starting from ${ph({ parent: agentDisplayName(resolution.agent.parent, agents.data) })}`
      : '',
  ]
    .filter(Boolean)
    .join('. ');
  const setupFacts = [
    aboutMeta,
    resolution.agent.role,
    resolution.agent.description !== resolution.agent.role ? resolution.agent.description : '',
  ]
    .filter(Boolean)
    .join('. ');
  const setupItem: KeyValueItem = {
    label: t`Setup`,
    title: setupFacts,
    value:
      library || readOnly ? (
        <span className="min-w-0 truncate">{setupName}</span>
      ) : (
        <AgentSwitchMenu
          agents={agents.data}
          agentsError={agents.error?.message}
          current={resolution.agent.ref}
          disabled={update.isPending}
          onSwitch={(next) => {
            const name = next.name || next.id;
            propose({
              ref: next.ref,
              delta: emptyAgentDelta,
              summary: changed
                ? t`Switches this conversation to ${name}, without this conversation’s plugin changes.`
                : t`Switches this conversation to ${name}.`,
              success: t`Switched to ${name}`,
              failure: t`The conversation was not switched to ${name}`,
            });
          }}
        >
          <KeyValueRowButton aria-label={t`Setup: ${setupName}`} chevron="down">
            {setupName}
          </KeyValueRowButton>
        </AgentSwitchMenu>
      ),
  };
  const title = library
    ? setupName
    : draft
      ? t`Agent for a new conversation`
      : conversationTitle
        ? t`Agent for ${conversationTitle}`
        : t`Agent for this conversation`;
  const showingOther = Boolean(
    !draft && !library && sessionId && openSessionId && sessionId !== openSessionId,
  );
  const sessionTitleContent =
    !draft && !library && sessionId && openSessionId && onSelectSession && onFollowOpen ? (
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="shrink-0 font-medium text-muted-foreground">{t`Agent for`}</span>
        <ConversationSessionChip
          onFollowOpen={onFollowOpen}
          onSelectSession={onSelectSession}
          openSessionId={openSessionId}
          selectedSessionId={sessionId}
          sessions={sessions}
          workspaceId={workspaceId ?? ''}
        />
      </div>
    ) : undefined;
  const back = () => {
    const from = view;
    setView(undefined);
    requestAnimationFrame(() =>
      rows.current?.querySelector<HTMLElement>(`[data-agent-use="${from}"]`)?.focus(),
    );
  };
  const backFromItem = () => {
    const from = item;
    setItem(undefined);
    requestAnimationFrame(() =>
      rows.current
        ?.querySelector<HTMLElement>(
          `[data-package-item="${CSS.escape(from?.id ?? '')}"][data-package-category="${from?.category}"]`,
        )
        ?.focus(),
    );
  };
  const packages = (
    <AgentPackages
      delta={delta}
      onAdd={add}
      onExplore={(plugin) => setExploring({ reference: `${plugin.marketplace}/${plugin.id}` })}
      onOpenItem={setItem}
      onRemove={remove}
      onViewChange={setPackagesView}
      pending={update.isPending}
      plugins={catalog.data?.plugins}
      pluginsError={catalog.error?.message}
      readOnly={readOnly}
      resolution={resolution}
      view={packagesView}
    />
  );
  return (
    <div
      className={
        embedded
          ? // A detail pane already pads its body; the rows' own gutters would inset twice.
            '@container/agent-tab -mx-3.5 flex min-w-0 flex-col'
          : draft
            ? 'clio-scrollbar @container/agent-tab flex h-full min-h-0 min-w-0 flex-col overflow-y-auto'
            : // Beside the settings it scrolls by itself; above them the window scrolls.
              'clio-scrollbar @container/agent-tab flex min-w-0 shrink-0 flex-col @3xl/agent-window:h-full @3xl/agent-window:min-h-0 @3xl/agent-window:shrink @3xl/agent-window:overflow-y-auto'
      }
      data-slot="agent-tab"
      ref={rows}
    >
      {/* In a library pane the header holds only the legend: it shows once something changed. */}
      {library && embedded && !(changed && !readOnly) ? null : (
        <AgentTabHeader
          className={library && !embedded ? 'pr-12' : undefined}
          reset={
            changed && !readOnly
              ? {
                  label: t`Reset to setup`,
                  description: summary,
                  disabled: update.isPending,
                  onReset: () =>
                    change(emptyAgentDelta, {
                      summary: t`Restores ${parentName}’s plugins in this conversation.`,
                      success: t`Restored ${parentName}`,
                      failure: t`${parentName} was not restored`,
                    }),
                }
              : undefined
          }
          title={title}
          titleContent={sessionTitleContent}
          legend={!embedded || changed}
          titleShown={!embedded}
        />
      )}
      {showingOther && onFollowOpen ? (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-y border-primary/20 bg-primary/5 px-3.5 py-1.5 text-caption text-foreground"
          data-slot="agent-session-follow-notice"
          role="status"
        >
          <span className="min-w-0 whitespace-normal break-words text-muted-foreground">
            {t`Not the open conversation`}
          </span>
          <Button
            className="h-6 shrink-0 cursor-pointer px-2 text-caption font-medium text-primary hover:bg-primary/10 hover:text-primary"
            data-hint={t`Switch this window back to the conversation open in the transcript`}
            onClick={onFollowOpen}
            size="xs"
            type="button"
            variant="ghost"
          >
            {t`Follow the open conversation`}
          </Button>
        </div>
      ) : null}
      {library && !view && !item ? packages : null}
      {library && !view && !item ? <AgentUseRows onOpen={setView} values={values} /> : null}
      {changed ? (
        <p className="shrink-0 whitespace-normal break-words px-3.5 pb-2 text-meta leading-snug text-muted-foreground">
          {summary}
        </p>
      ) : null}
      {readOnly ? (
        <p className="shrink-0 whitespace-normal break-words px-3.5 pb-2 text-meta leading-snug text-muted-foreground">
          {t`This conversation runs a defined subagent. Its plugins follow the conversation that started it.`}
        </p>
      ) : null}
      {update.error ? (
        <Alert className="mx-3.5 mb-2 w-auto shrink-0" variant="destructive">
          <AlertTitle>{t`The agent was not changed`}</AlertTitle>
          <AlertDescription>{update.error.message}</AlertDescription>
        </Alert>
      ) : null}
      {item ? (
        <AgentPackageItemDetail
          backLabel={
            view
              ? t`Back to ${ph({ view: AGENT_USE_LABELS[view] })}`
              : library
                ? t`Back to packages`
                : t`Back to the agent`
          }
          item={item}
          onBack={backFromItem}
          onExplore={(target, skill) => {
            const plugin = resolution.plugins.find((entry) => entry.id === target.plugin);
            if (!plugin) return;
            setExploring({
              reference: `${plugin.marketplace}/${plugin.id}`,
              skill: skill ? target.id : undefined,
            });
          }}
          resolution={resolution}
        />
      ) : view ? (
        <Suspense fallback={null}>
          <AgentDrillIn
            basis={agent.data?.prompt_basis}
            compacting={compact.isPending}
            delta={delta}
            kind={view}
            onAdd={add}
            onAddBack={(plugin) => {
              // Named as the rows name it: a connector by its name, never by its carrier id.
              const name = pluginName(plugin);
              change(deltaWith(delta, { add: plugin }), {
                summary: t`Adds ${name} back to this conversation.`,
                success: t`Added ${name} back`,
                failure: t`${name} was not added back`,
              });
            }}
            onBack={back}
            onCompact={onCompact}
            onOpenItem={setItem}
            onRemove={remove}
            pending={update.isPending}
            plugins={catalog.data?.plugins}
            pluginsError={catalog.error?.message}
            readOnly={readOnly}
            resolution={resolution}
            value={values[view].text}
          />
        </Suspense>
      ) : (
        <>
          <AgentRunsWith
            mode={library ? 'library' : draft ? 'draft' : 'session'}
            sessionId={sessionId}
            setup={setupItem}
          />
          {library ? null : <AgentUseRows onOpen={setView} values={values} />}
          {library ? null : packages}
          {library ? <AgentAbout meta={aboutMeta} resolution={resolution} /> : null}
          {readOnly ? null : (
            <SaveAsSetupLink
              disabled={(!changed && !library) || update.isPending || Boolean(agent.isFetching)}
              disabledReason={t`Add or remove a plugin first`}
              label={library ? t`Save local variation` : t`Save as a setup…`}
              onSave={() => setSaving(true)}
            />
          )}
        </>
      )}
      <PluginChangeDialog {...dialog} />
      {setupConnector && !setupConnector.enabled ? (
        <Suspense fallback={null}>
          <ConnectorViewDialog connector={setupConnector} onClose={() => setSetupFor(undefined)} />
        </Suspense>
      ) : null}
      {exploring ? (
        <Suspense fallback={null}>
          <PluginExplorer
            initialSkill={exploring.skill}
            onClose={() => setExploring(undefined)}
            reference={exploring.reference}
          />
        </Suspense>
      ) : null}
      {saving ? (
        <SaveUserAgentDialog
          delta={delta}
          error={save.error?.message}
          onClose={() => setSaving(false)}
          onSave={(input) => save.mutate(input)}
          open
          parentName={parentName}
          parentRef={resolution.agent.ref}
          pending={save.isPending}
        />
      ) : null}
    </div>
  );
}

/** What the agent is for, in its own words, plus where it comes from. */
function AgentAbout({ resolution, meta }: { resolution: AgentResolution; meta: string }) {
  const { role, description } = resolution.agent;
  return (
    <section aria-label={t`About this agent`} className="grid min-w-0 gap-1.5 px-3.5 pt-1 pb-2">
      <SettingsGroupLabel className="mt-1">{t`About`}</SettingsGroupLabel>
      <div className="grid gap-2 text-meta leading-5 font-normal text-foreground">
        {role ? <p>{role}</p> : null}
        {description && description !== role ? <p>{description}</p> : null}
        {meta ? <p className="break-words text-muted-foreground">{meta}</p> : null}
      </div>
    </section>
  );
}

/** In words, how this agent differs from the setup it starts from. */
function deltaSummary(
  delta: AgentDelta,
  draft: boolean,
  library: boolean,
  parentName: string,
  name: (plugin: string) => string,
): string {
  const subject = library ? 'library' : draft ? 'draft' : 'conversation';
  const adds = delta.add.map(name).join(', ');
  const removes = delta.remove.map(name).join(', ');
  if (delta.add.length && delta.remove.length) {
    return select(subject, {
      library: `This local variation changes ${parentName}: adds ${adds}; removes ${removes}.`,
      draft: `This new conversation will change ${parentName}: adds ${adds}; removes ${removes}.`,
      other: `This conversation changes ${parentName}: adds ${adds}; removes ${removes}.`,
    });
  }
  if (delta.add.length) {
    return select(subject, {
      library: `This local variation changes ${parentName}: adds ${adds}.`,
      draft: `This new conversation will change ${parentName}: adds ${adds}.`,
      other: `This conversation changes ${parentName}: adds ${adds}.`,
    });
  }
  if (delta.remove.length) {
    return select(subject, {
      library: `This local variation changes ${parentName}: removes ${removes}.`,
      draft: `This new conversation will change ${parentName}: removes ${removes}.`,
      other: `This conversation changes ${parentName}: removes ${removes}.`,
    });
  }
  return select(subject, {
    library: `This local variation changes ${parentName}.`,
    draft: `This new conversation will change ${parentName}.`,
    other: `This conversation changes ${parentName}.`,
  });
}
