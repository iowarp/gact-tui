import type { PluginFile } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageIcon, Undo2Icon } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { LOCAL_MARKETPLACE } from '@/lib/extension-library-entries';
import { formatList } from '@clio/view-kit/react/locale-format';
import { cardRows, isEmptyDifference } from '@/lib/plugin-card-text';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { InstalledPluginScope } from './installed-plugin-scope';
import { PluginCard } from './plugin-card';
import { PluginSettingsForm } from './plugin-settings-form';
import { viewEngine } from './plugin-view/view-engine';
import { StateView } from '@clio/view-kit/react/state-view';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { ph, plural, t } from '@lingui/core/macro';

const { agent } = vocab;

/** The marketplace of the plugins that are part of the service itself. */
const BUILTIN_MARKETPLACE = 'clio-builtin';

/** What the marketplace of a project's plugins starts with. */
const PROJECT_MARKETPLACE = 'project-';

const reviewPath = (name: string) => `/v1/plugins/${encodeURIComponent(name)}/review`;

/** The cards a yes to `name` would let run, or the one of `plugin`. */
function usePluginCards(name: string, plugin?: string, enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: ['plugin-review', connectionScope(settings), name, 'cards', plugin ?? ''],
    queryFn: async ({ signal }) => {
      const engine = await viewEngine();
      const { cards } = await repository.pluginReview(reviewPath(name), signal, {
        engine,
        ...(plugin ? { plugin } : {}),
      });
      return cards;
    },
    enabled,
  });
}

function Unread({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div role="alert">
      <p className="text-destructive">{t`What it can do could not be read.`}</p>
      <TechnicalDetails title={t`Technical details`}>
        <p className="break-words">{error.message}</p>
      </TechnicalDetails>
      <Button onClick={onRetry} size="xs" type="button" variant="outline">
        {t`Try again`}
      </Button>
    </div>
  );
}

/**
 * The card of an installed plugin, where a person looks it up: its page in Plugins and the
 * conversation's agent. What was only to be said when it was trusted is left out.
 */
export function InstalledPluginCard({
  marketplace,
  plugin,
  className,
  workspaceId: within,
}: {
  marketplace: string;
  plugin: string;
  className?: string;
  /** The project's workspace, where the address does not say it. */
  workspaceId?: string;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const builtin = marketplace === BUILTIN_MARKETPLACE;
  const own = marketplace === LOCAL_MARKETPLACE;
  const { workspaceId: open = '' } = useParams();
  const inProject = marketplace.startsWith(PROJECT_MARKETPLACE);
  const workspace = inProject ? (within ?? open) : '';
  // A plugin file goes by its own name; any other is among the cards of its marketplace.
  const cards = usePluginCards(own ? plugin : marketplace, plugin, !builtin);
  const files = useQuery({
    queryKey: queryKeys.key(
      'plugin-files',
      settings.endpoint,
      connectionScope(settings),
      workspace,
    ),
    queryFn: ({ signal }) => repository.pluginFiles(signal, workspace),
    enabled: own || Boolean(workspace),
  });
  if (builtin) {
    return (
      <div className="grid min-w-0 gap-2.5">
        <p className={className}>{t`It is a part of ${agent}, and its code is ${agent}’s own.`}</p>
        <PluginSettingsForm marketplace={marketplace} plugin={plugin} />
      </div>
    );
  }
  if (cards.isPending) {
    return <StateView kind="loading" size="row" title={t`Reading what it can do…`} />;
  }
  if (cards.isError) {
    return <Unread error={cards.error} onRetry={() => void cards.refetch()} />;
  }
  const found = cards.data.find(({ card }) => card.id === plugin);
  if (!found) {
    return <p className={className}>{t`The service has no card for this plugin.`}</p>;
  }
  const file = files.data?.find(({ ref }) => ref === `${marketplace}/${plugin}`);
  return (
    <div className="grid min-w-0 gap-2.5">
      <PluginCard
        approvals={file ?? found}
        card={file?.card ?? found.card}
        className={className}
        marketplace={marketplace}
        onChanged={() => {
          void cards.refetch();
          if (own || workspace) void files.refetch();
        }}
        plugin={plugin}
        signIns={found.sign_ins}
      />
      <PluginSettingsForm marketplace={marketplace} plugin={plugin} />
      {file ? <FileActions file={file} workspaceId={workspace} /> : null}
    </div>
  );
}

/** Where it is used, going back to the version before, and looking for newer packages. */
function FileActions({ file, workspaceId }: { file: PluginFile; workspaceId: string }) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const after = () =>
    invalidatePluginDependents(queryClient, settings, [
      queryKeys.key('plugin-files', settings.endpoint, connectionScope(settings)),
      ['plugin-review', connectionScope(settings)],
    ]);
  const asked = { ref: file.ref, ...(workspaceId ? { workspace_id: workspaceId } : {}) };
  const undo = useMutation({
    mutationFn: () => repository.undoPluginFile(asked),
    onSuccess: async () => {
      await after();
      toast.success(t`The version from before is used again, from the next message.`);
    },
    onError: (error) => toast.error(t`Could not go back`, { description: error.message }),
  });
  const update = useMutation({
    mutationFn: () => repository.updatePluginPackages(asked),
    onSuccess: async () => {
      await after();
      toast.success(t`Newer packages, if there are any, wait for you to accept them.`);
    },
    onError: (error) =>
      toast.error(t`Could not look for newer packages`, { description: error.message }),
  });
  const installs = file.card?.lines.some(({ kind }) => kind === 'installs');
  const buttons = (
    <div className="flex flex-wrap gap-1.5 empty:hidden">
      {file.can_undo ? (
        <Button
          disabled={undo.isPending}
          onClick={() => undo.mutate()}
          size="xs"
          type="button"
          variant="outline"
        >
          <Undo2Icon aria-hidden="true" />
          {t`Go back to the version before`}
        </Button>
      ) : null}
      {installs ? (
        <Button
          disabled={update.isPending}
          onClick={() => update.mutate()}
          size="xs"
          type="button"
          variant="outline"
        >
          <PackageIcon aria-hidden="true" />
          {update.isPending ? t`Updating packages…` : t`Update packages`}
        </Button>
      ) : null}
    </div>
  );
  return (
    <>
      <InstalledPluginScope file={file} onChanged={after} workspaceId={workspaceId} />
      {buttons}
    </>
  );
}

/** A few cards are read at once; a long list opens one by one. */
const OPEN_AT_ONCE = 2;

/** What each plugin of a marketplace could do, said before the yes that lets them run. */
export function MarketplaceCards({ name }: { name: string }) {
  const cards = usePluginCards(name);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  if (cards.isPending) {
    return <StateView kind="loading" size="row" title={t`Reading what its plugins can do…`} />;
  }
  if (cards.isError) {
    return <Unread error={cards.error} onRetry={() => void cards.refetch()} />;
  }
  // Of an update, a plugin that stays as it was is not asked about.
  const asked = cards.data.filter(
    ({ difference }) => difference === null || !isEmptyDifference(difference),
  );
  const same = cards.data.length - asked.length;
  const allOpen = asked.length <= OPEN_AT_ONCE;
  return (
    <div className="mt-3 grid min-w-0 gap-2" data-slot="marketplace-cards">
      {asked.map((row) => {
        const { card, difference } = row;
        const title = card.title || card.id;
        const open = allOpen || opened.has(card.id);
        const headings = cardRows(difference ? difference.added : card.lines)
          .filter(({ id }) => id !== 'behaviors')
          .map(({ heading }) => heading);
        return (
          <section
            aria-label={title}
            className="grid min-w-0 gap-2 rounded-md border border-border p-2.5"
            key={card.id}
          >
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="font-medium text-foreground">{title}</h3>
                {open ? null : (
                  <p className="text-xs text-muted-foreground">{formatList(headings)}</p>
                )}
              </div>
              {allOpen ? null : (
                <Button
                  aria-expanded={open}
                  aria-label={open ? t`Hide ${title}` : t`Read what ${title} can do`}
                  onClick={() =>
                    setOpened((held) => {
                      const next = new Set(held);
                      if (!next.delete(card.id)) next.add(card.id);
                      return next;
                    })
                  }
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  {open ? t`Hide` : t`Read`}
                </Button>
              )}
            </div>
            {open ? (
              <PluginCard
                approvals={row}
                card={card}
                containment={row.containment}
                difference={difference}
                marketplace={row.marketplace}
                onChanged={() => void cards.refetch()}
                plugin={card.id}
                signIns={row.sign_ins}
              />
            ) : null}
          </section>
        );
      })}
      {same > 0 ? (
        <p className="text-xs text-muted-foreground">
          {plural(same, {
            one: '# other plugin stays as it is.',
            other: '# other plugins stay as they are.',
          })}
        </p>
      ) : null}
      {cards.data.length === 0 ? (
        <p>{t`${ph({ name })} has no plugins with anything to read here.`}</p>
      ) : null}
    </div>
  );
}
