import type { PluginAppliesTo, PluginFile, PluginScopeChange } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { recentSessionsWith } from '@/lib/session-pages';
import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import { useConnectionSettings } from '@/providers/connection-provider';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { t } from '@lingui/core/macro';

const LABELS: Record<PluginAppliesTo, string> = {
  here: t`Only the conversations below`,
  workspace: t`The conversations of a workspace`,
  every_conversation: t`All your conversations`,
};

/** Where the plugin is used now, as one sentence. */
function usedSentence({ applies_to: at }: PluginFile): string {
  if (at === 'every_conversation') return t`It is used in all your conversations.`;
  if (at === 'workspace') {
    return t`It is used in its workspace’s conversations. Its file is in the workspace’s folder.`;
  }
  return t`It is used only in the conversations it was added to. In another one, ask for it by name.`;
}

/**
 * Where one of the person's plugins is used, and changing it: all their conversations, a
 * project's, or the ones listed here.
 */
export function InstalledPluginScope({
  file,
  onChanged,
  workspaceId,
}: {
  file: PluginFile;
  onChanged: () => Promise<void>;
  /** The workspace a project's plugin is reached through; without it, the one that is open. */
  workspaceId?: string;
}) {
  const id = useId();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const params = useParams();
  const open = workspaceId || (params['workspaceId'] ?? '');
  const { ref, applies_to: current, place } = file;
  const users = useQuery({
    queryKey: queryKeys.key(
      'plugin-conversations',
      settings.endpoint,
      connectionScope(settings),
      ref,
    ),
    queryFn: ({ signal }) => repository.pluginConversations(ref, signal),
    enabled: current === 'here',
  });
  const workspaces = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
  });
  // A project's plugins are read on the computer the service runs on, and the workspace of
  // conversations without a folder is no project.
  const projects = (workspaces.data ?? []).filter(
    ({ connection_id: at, id: own }) => at === 'local' && own !== DEFAULT_WORKSPACE_ID,
  );
  const [picked, setPicked] = useState('');
  const project = picked || (projects.find((row) => row.id === open) ?? projects[0])?.id || '';
  /** A project's plugin is reached through its workspace. */
  const its = place === 'project' ? open : '';
  const change = useMutation({
    mutationFn: (asked: Omit<PluginScopeChange, 'ref' | 'workspace_id'>) => {
      const workspace = its || (asked.applies_to === 'workspace' ? project : '');
      return repository.changePluginScope({
        ref,
        ...(workspace ? { workspace_id: workspace } : {}),
        ...asked,
      });
    },
    onSuccess: async (now) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.key('plugin-conversations', settings.endpoint),
      });
      await onChanged();
      toast.success(
        now.ref === ref || now.place !== 'project'
          ? usedSentence(now)
          : t`Its file is in the workspace’s folder now, and the workspace’s conversations use it. You find it with the agent of one of them.`,
      );
    },
    onError: (error) =>
      toast.error(t`Where it is used was not changed`, { description: error.message }),
  });
  const offered = (['here', 'workspace', 'every_conversation'] as const).filter(
    // Without a workspace on the service's computer there is no project to give it to.
    (to) => (to === 'workspace' ? place === 'project' || projects.length > 0 : true),
  );
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="grid min-w-0 gap-2 text-menu"
      data-slot="plugin-scope"
    >
      <div className="grid gap-0.5">
        <h3 className="font-medium text-foreground" id={`${id}-title`}>
          {t`Where it is used`}
        </h3>
        <p className="text-muted-foreground">{usedSentence(file)}</p>
      </div>
      <RadioGroup
        aria-labelledby={`${id}-title`}
        className="gap-1.5"
        disabled={change.isPending}
        onValueChange={(to) => change.mutate({ applies_to: to as PluginAppliesTo })}
        value={current}
      >
        {offered.map((to) => (
          <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1" key={to}>
            <label className="flex cursor-pointer items-center gap-2">
              <RadioGroupItem value={to} />
              {LABELS[to]}
            </label>
            {to === 'workspace' && place !== 'project' && projects.length > 1 ? (
              <Select disabled={change.isPending} onValueChange={setPicked} value={project}>
                <SelectTrigger aria-label={t`Project`} size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {workspaceName(row)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        ))}
      </RadioGroup>
      {current === 'here' ? (
        <Users
          disabled={change.isPending}
          error={users.error}
          loading={users.isPending}
          onAdd={(session) => change.mutate({ add: [session] })}
          onRemove={(session) => change.mutate({ remove: [session] })}
          onRetry={() => void users.refetch()}
          rows={users.data ?? []}
          workspaceId={its}
        />
      ) : null}
    </section>
  );
}

function Users({
  rows,
  workspaceId,
  loading,
  error,
  disabled,
  onAdd,
  onRemove,
  onRetry,
}: {
  rows: readonly { id: string; title: string; made_here: boolean }[];
  /** Only conversations of this workspace can use it; empty: any can. */
  workspaceId: string;
  loading: boolean;
  error: Error | null;
  disabled: boolean;
  onAdd: (session: string) => void;
  onRemove: (session: string) => void;
  onRetry: () => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const recent = useQuery({
    queryKey: queryKeys.key(
      'plugin-conversations',
      settings.endpoint,
      connectionScope(settings),
      'recent',
      workspaceId,
    ),
    queryFn: ({ signal }) => recentSessionsWith(repository, { workspaceId }, signal),
  });
  if (error) {
    return (
      <div role="alert">
        <p className="text-destructive">{t`The conversations that use it could not be read.`}</p>
        <TechnicalDetails title={t`Technical details`}>
          <p className="break-words">{error.message}</p>
        </TechnicalDetails>
        <Button onClick={onRetry} size="xs" type="button" variant="outline">
          {t`Try again`}
        </Button>
      </div>
    );
  }
  if (loading) return <p className="text-muted-foreground">{t`Reading its conversations…`}</p>;
  const has = new Set(rows.map(({ id }) => id));
  const others = (recent.data ?? []).filter(({ id }) => !has.has(id));
  return (
    <div className="grid min-w-0 gap-1.5 border-l pl-3">
      {rows.length ? (
        <ul aria-label={t`Conversations that use it`} className="grid min-w-0 gap-1">
          {rows.map((row) => {
            const title = row.title || t`Untitled conversation`;
            return (
              <li className="flex min-w-0 items-center gap-2" key={row.id}>
                <span className="min-w-0 flex-1 truncate" data-hint={title}>
                  {row.made_here ? t`${title} (made here)` : title}
                </span>
                <Button
                  aria-label={t`Stop using it in ${title}`}
                  disabled={disabled}
                  onClick={() => onRemove(row.id)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  {t`Remove`}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t`No conversation uses it.`}</p>
      )}
      {others.length ? (
        <Select disabled={disabled} onValueChange={onAdd} value="">
          <SelectTrigger aria-label={t`Add a conversation`} className="w-fit max-w-full" size="sm">
            <SelectValue placeholder={t`Add a conversation`} />
          </SelectTrigger>
          <SelectContent>
            {others.map((row) => (
              <SelectItem key={row.id} value={row.id}>
                {row.title || t`Untitled conversation`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  );
}
