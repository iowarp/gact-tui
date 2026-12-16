import { t } from '@lingui/core/macro';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { HistoryIcon } from 'lucide-react';
import { ClioConversation } from '@/components/clio/conversation';
import { DialogFrame } from '@/components/clio/primitives/dialog-frame';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { StateView } from '@/components/clio/primitives/state-view';
import { formatDateTime } from '@/components/clio/settings-schedule-time';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { hydrateCodeConversation, projectCodeConversation } from './code-conversation-adapter';

const EMPTY = {};

function ArchiveTime({ id }: { id: string }) {
  const { settings } = useConnectionSettings();
  const repo = useRepository();
  const { data, error } = useQuery({
    queryKey: ['archive-session-record', settings.endpoint, id],
    queryFn: ({ signal }) => repo.sessionRecord(id, signal),
    staleTime: Infinity,
    retry: false,
  });
  return (
    <span className="text-meta font-normal text-muted-foreground" data-hint={error?.message}>
      {data ? formatDateTime(data.updated_at) : error ? t`Date unavailable` : t`Loading…`}
    </span>
  );
}

export function CodeArchives({ ids }: { ids: string[] }) {
  const [id, open] = useState('');
  const { settings } = useConnectionSettings();
  const repo = useRepository();
  const history = useQuery({
    queryKey: queryKeys.transcript(settings.endpoint, id, 'archive'),
    queryFn: ({ signal }) => repo.transcript(id, signal),
    enabled: Boolean(id),
    select: (res) => projectCodeConversation(hydrateCodeConversation(id, res.messages)),
  });
  const label = t`Archived continuations`;
  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <IconButton icon={<HistoryIcon />} label={label} />
        </PopoverTrigger>
        <PopoverContent align="end" className="max-h-72 w-60 gap-0.5 overflow-y-auto p-1.5">
          <h2 className="px-2 py-1.5 text-meta font-semibold">{label}</h2>
          {ids.map((archive, i) => (
            <Button
              key={archive}
              className="h-auto w-full shrink-0 flex-col items-start gap-0.5 px-2 py-1.5"
              onClick={() => open(archive)}
              variant="ghost"
              type="button"
            >
              {t`Continuation ${i + 1}`}
              <ArchiveTime id={archive} />
            </Button>
          ))}
        </PopoverContent>
      </Popover>
      {id ? (
        <DialogFrame
          description={t`Read-only history from before the rewind.`}
          narrow="window"
          onOpenChange={() => open('')}
          open
          title={t`Archived continuation ${ids.indexOf(id) + 1}`}
        >
          <div className="h-[55dvh] min-h-0">
            {history.data?.messages.length === 0 && !history.error ? (
              <StateView
                className="h-full"
                kind="empty"
                title={t`No messages in this continuation`}
              />
            ) : (
              <ClioConversation
                artifacts={EMPTY}
                awaitingFirstPage={history.isPending}
                compactions={history.data?.compactions}
                error={history.error?.message}
                interactions={history.data?.interactions}
                messages={history.data?.messages ?? []}
                onReload={() => void history.refetch()}
                sessionId={id}
                subagents={history.data?.subagents ?? EMPTY}
                surfaces={EMPTY}
                tasks={EMPTY}
                tools={history.data?.tools ?? EMPTY}
              />
            )}
          </div>
        </DialogFrame>
      ) : null}
    </>
  );
}
