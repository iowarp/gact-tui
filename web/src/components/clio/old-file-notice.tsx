import type { DocumentLoss } from '@clio/core/v3';
import { t, ph } from '@lingui/core/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useContext } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { copyFailure, lossSummary, makeCopyLabel, oldFileLine } from '@/lib/modern-copy';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { PresentationNavigation } from './presentation-navigation';

const ROW =
  'flex shrink-0 gap-x-2 gap-y-1 border-b bg-muted/40 px-3 py-1 text-meta text-foreground/90';

/**
 * Above the pages of a file of a format that is only read: what it is, and the one way to change
 * it. The copy opens at once; the old file stays as it is.
 */
export function OldFileNotice({
  workspaceId,
  path,
  sessionId,
}: {
  workspaceId: string;
  /** The old file, in the workspace. */
  path: string;
  /** The conversation it is open in; none outside any. */
  sessionId?: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigation = useContext(PresentationNavigation);
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const open = navigation?.onOpenFile;
  const copy = useMutation({
    mutationFn: () => repository.createModernCopy(workspaceId, path, sessionId),
    onSuccess: (made) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFiles(scope, workspaceId) });
      if (made.unrecorded)
        toast.warning(t`The copy is saved, but its history could not be recorded.`);
      if (open) open(made.path);
      else toast.success(t`${ph({ name: made.name })} is saved beside the old file.`);
    },
    onError: (error: Error) => {
      const { title, detail } = copyFailure(error);
      toast.error(title, { description: detail });
    },
  });
  return (
    <div className={`${ROW} flex-wrap items-center`} data-slot="old-file" role="note">
      <InfoIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <p className="m-0 min-w-[12rem] flex-1 [overflow-wrap:anywhere]">{oldFileLine(path)}</p>
      <Button
        aria-busy={copy.isPending}
        className="shrink-0"
        disabled={copy.isPending}
        onClick={() => copy.mutate()}
        size="xs"
        variant="outline"
      >
        {copy.isPending ? t`Making the copy…` : makeCopyLabel(path)}
      </Button>
    </div>
  );
}

/** Above a copy just made of an old file: what of that file is not in it. Nothing when all is. */
export function CopyLossesNotice({
  madeFrom,
  losses,
}: {
  madeFrom: string;
  losses: readonly DocumentLoss[];
}) {
  const summary = lossSummary(madeFrom, losses);
  if (!summary) return null;
  return (
    <div className={`${ROW} items-start`} data-slot="copy-losses" role="note">
      <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <p className="m-0 min-w-0 flex-1 [overflow-wrap:anywhere]">{summary}</p>
    </div>
  );
}
