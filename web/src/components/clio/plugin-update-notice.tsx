import type { PluginFileUpdate } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { AppWindowIcon, FileDiffIcon, PencilLineIcon, Undo2Icon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { viewPlace, viewTitle } from '@/lib/plugin-card-text';
import {
  expectPluginUpdate,
  openPluginTabHere,
  settlePluginUpdate,
  usePluginMistakes,
  usePluginUpdates,
} from '@/lib/plugin-updates';
import { PluginMistakeNotice } from './plugin-mistake-notice';
import { PluginChanges } from './plugin-review-dialog';
import { PluginWindow } from './plugin-window';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { useLiveStore } from '@/store/live-store';
import { t } from '@lingui/core/macro';

/**
 * A plugin of the conversation changed and is used in its new version, or one joined with a view:
 * said once above the message box, with what changed and the way back, and where its views are.
 * So is a plugin file with a mistake, for as long as it has one.
 */
export function PluginUpdateNotices({ sessionId }: { sessionId: string }) {
  const updates = usePluginUpdates(sessionId);
  const workspace = useLiveStore((state) => state.entities.sessions[sessionId]?.workspace_id);
  const mistakes = usePluginMistakes(sessionId);
  return (
    <>
      {updates.map((update) => (
        <PluginUpdateNotice
          key={update.ref}
          sessionId={sessionId}
          update={update}
          workspaceId={workspace}
        />
      ))}
      {mistakes.map((mistake) => (
        <PluginMistakeNotice key={mistake.ref} mistake={mistake} sessionId={sessionId} />
      ))}
    </>
  );
}

function PluginUpdateNotice({
  sessionId,
  update,
  workspaceId,
}: {
  sessionId: string;
  update: PluginFileUpdate;
  workspaceId?: string;
}) {
  const repository = useRepository();
  const [open, setOpen] = useState(false);
  const { ref, views } = update;
  const changed = update.kind === 'changed';
  const title = update.title || ref.slice(ref.lastIndexOf('/') + 1);
  const file = { ref, ...(workspaceId ? { workspace_id: workspaceId } : {}) };
  const undo = useMutation({
    mutationFn: () => repository.undoPluginFile(file),
    // The service tells of the way back as it does of any change, perhaps before it answers.
    onMutate: () => expectPluginUpdate(sessionId, ref, true),
    onError: () => expectPluginUpdate(sessionId, ref, false),
    onSuccess: () => settlePluginUpdate(sessionId, ref),
  });
  const Icon = changed ? PencilLineIcon : AppWindowIcon;
  const said = undo.isError
    ? t`${title} could not go back: ${undo.error.message}`
    : [
        changed
          ? t`${title} changed. The new version is used from now on.`
          : t`${title} is used from now on.`,
        ...views.map((view) => viewPlace(view, update.opens)),
      ].join(' ');
  return (
    <section
      aria-label={changed ? t`${title} changed` : t`${title} was added`}
      className="mx-auto mb-2 flex w-full max-w-4xl min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-border bg-card px-3 py-2 text-menu"
      data-slot="plugin-update-notice"
      role="status"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-60">{said}</p>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        {views
          .filter(({ view }) => view === 'tab')
          .map((view) => {
            const tab = viewTitle(view);
            return (
              <Button
                key={view.name}
                onClick={() => {
                  openPluginTabHere(sessionId, ref, view.name);
                  if (!changed) settlePluginUpdate(sessionId, ref);
                }}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`Open ${tab}`}
              </Button>
            );
          })}
        {changed ? (
          <Button onClick={() => setOpen(true)} size="xs" type="button" variant="ghost">
            <FileDiffIcon aria-hidden="true" />
            {t`See what changed`}
          </Button>
        ) : null}
        {changed && update.can_undo ? (
          <Button
            disabled={undo.isPending}
            onClick={() => undo.mutate()}
            size="xs"
            type="button"
            variant="outline"
          >
            <Undo2Icon aria-hidden="true" />
            {t`Undo`}
          </Button>
        ) : null}
        <IconButton
          icon={<CloseIcon aria-hidden="true" />}
          label={t`Dismiss`}
          onClick={() => settlePluginUpdate(sessionId, ref)}
          size="sm"
        />
      </div>
      <PluginWindow
        description={t`The version that is used now, against the one before.`}
        onOpenChange={setOpen}
        open={open}
        size="files"
        title={t`What changed in ${title}`}
      >
        {open ? (
          <PluginChanges
            changesUrl={`/v1/plugins/mine/changes?${new URLSearchParams({ ...file, applied: 'true' })}`}
          />
        ) : null}
      </PluginWindow>
    </section>
  );
}
