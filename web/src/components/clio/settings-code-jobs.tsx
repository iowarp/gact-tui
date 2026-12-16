import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { useRepository } from '@/hooks/use-repository';
import { repositoryName } from '@/components/clio/code-child-facts';
import { listCodeSchedules } from '@/lib/code-schedules-api';
import { queryKeys } from '@/lib/query-keys';
import { ItemList } from './primitives/item-row';
import { StateView } from './primitives/state-view';
import { ScheduleRow } from './settings-schedule-row';
import { SettingsGroupLabel } from './settings-row';
import { t } from '@lingui/core/macro';

/**
 * Scheduled Code jobs belong to a repository, not a conversation: each run starts its own Code
 * thread. The service can only delete them; new jobs come from Code or the API.
 */
export function CodeJobSettings({ serviceTimezone }: { serviceTimezone: string }) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings, transport } = useCodeTransport();
  const key = queryKeys.codeSchedules(settings.endpoint);
  const jobs = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => listCodeSchedules(transport, signal),
  });
  const remove = useMutation({
    mutationFn: (id: string) => repository.deleteScheduledTurn(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      toast.success(t`Code job deleted`);
    },
    onError: () => toast.error(t`Code job was not deleted`),
  });
  const rows = jobs.data?.schedules ?? [];
  if (!jobs.error && !rows.length) return null;

  return (
    <>
      <SettingsGroupLabel>{t`Code jobs`}</SettingsGroupLabel>
      <ItemList label={t`Scheduled Code jobs`}>
        {jobs.error ? (
          <StateView
            action={{ label: t`Retry`, onClick: () => void jobs.refetch() }}
            kind="error"
            size="row"
            title={t`Code jobs could not be loaded`}
          />
        ) : null}
        {rows.map((job) => (
          <ScheduleRow
            busy={remove.isPending}
            key={job.id}
            onDelete={(item) => remove.mutate(item.id)}
            place={repositoryName(job.code.repo_path)}
            schedule={job}
            serviceTimezone={jobs.data?.cron_timezone || serviceTimezone}
          />
        ))}
      </ItemList>
    </>
  );
}
