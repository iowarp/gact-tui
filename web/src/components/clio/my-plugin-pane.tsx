import type { PluginFile } from '@clio/core/v3';
import {
  CopyIcon,
  FileCodeIcon,
  FolderOpenIcon,
  LayersIcon,
  MessageSquareIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Switch } from '@/components/ui/switch';
import { usePluginFileActions } from '@/hooks/use-my-plugins';
import { vocab } from '@/lib/brand-vocabulary';
import { copyAddress } from '@/lib/extension-library-entries';
import { DeleteIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  findingPlace,
  pluginFileDescription,
  pluginFileErrors,
  pluginFileStatus,
  pluginFileTitle,
  waitsForPerson,
} from '@/lib/my-plugins';
import { InstalledPluginCard } from './installed-plugin-card';
import { PluginCard } from './plugin-card';
import { PluginChanges } from './plugin-review-dialog';
import { PluginWindow } from './plugin-window';
import { DetailPane } from './primitives/detail-pane';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

const failed = (title: string) => (error: Error) =>
  toast.error(title, { description: error.message });

/**
 * One of the person's plugin files: what is wrong with it, the version that waits for them, and
 * the one in use with what it can do, where it is used and what they set for it.
 */
export function MyPluginPane({
  file,
  workspaceId,
  onClose,
  onAskFix,
  onOpenFolder,
  className,
}: {
  file: PluginFile;
  /** The workspace its project is, for a project's plugin. */
  workspaceId: string;
  onClose: () => void;
  /** Put a request to mend it in the message box. */
  onAskFix: (text: string) => void;
  /** Show its folder in the computer's file manager; only where the app runs beside it. */
  onOpenFolder?: (path: string) => void;
  className?: string;
}) {
  const [asking, setAsking] = useState(false);
  const { remove } = usePluginFileActions(file, workspaceId);
  const title = pluginFileTitle(file);
  const status = pluginFileStatus(file);
  const description = pluginFileDescription(file);
  const [marketplace = '', plugin = ''] = splitReference(file.ref);
  const errors = pluginFileErrors(file);
  const notes = file.diagnostics.filter((row) => !errors.includes(row));
  const folder = file.path.replace(/[\\/][^\\/]*$/u, '');
  return (
    <DetailPane className={className} icon={<LayersIcon />} onClose={onClose} title={title}>
      <div className="grid min-w-0 gap-4 pt-1 text-menu" data-slot="my-plugin">
        <div className="grid min-w-0 gap-1">
          <StatusIndicator label={status.label} tone={status.tone} wrap />
          {description ? <p className="break-words text-muted-foreground">{description}</p> : null}
        </div>

        {errors.length ? (
          <section
            aria-label={t`What is wrong with it`}
            className="grid min-w-0 gap-2 rounded-md border border-destructive/40 p-2.5"
            data-slot="my-plugin-problems"
          >
            <ul className="grid min-w-0 gap-2">
              {errors.map((row, index) => (
                <li className="flex min-w-0 items-start gap-2" key={`${row.code}:${index}`}>
                  <TriangleAlertIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-destructive"
                  />
                  <span className="grid min-w-0 gap-0.5 break-words">
                    {findingPlace(row) ? (
                      <span className="font-medium">{findingPlace(row)}</span>
                    ) : null}
                    <span>{row.message}</span>
                    {row.fix ? <span className="text-muted-foreground">{row.fix}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            <Button
              className="justify-self-start"
              onClick={() => onAskFix(fixRequest(title, file))}
              size="sm"
              type="button"
              variant="outline"
            >
              <MessageSquareIcon aria-hidden="true" />
              {t`Ask ${agent} to fix it`}
            </Button>
          </section>
        ) : null}

        {file.waiting ? <Waiting file={file} title={title} workspaceId={workspaceId} /> : null}

        {file.running ? (
          <section className="grid min-w-0 gap-3">
            {file.waiting ? (
              <h2 className="font-medium text-foreground">{t`The version in use`}</h2>
            ) : null}
            <InstalledPluginCard
              marketplace={marketplace}
              plugin={plugin}
              workspaceId={workspaceId}
            />
            <KeepApplying file={file} workspaceId={workspaceId} />
          </section>
        ) : null}

        {notes.length ? (
          <section className="grid gap-1" aria-label={t`Notes`}>
            {notes.map((row, index) => (
              <p className="break-words text-muted-foreground" key={`${row.code}:${index}`}>
                {[findingPlace(row), row.message, row.fix].filter(Boolean).join(' ')}
              </p>
            ))}
          </section>
        ) : null}

        <section
          aria-label={t`Its file`}
          className="grid min-w-0 gap-2 border-t border-border pt-3"
        >
          <p className="min-w-0 font-mono text-xs break-all text-muted-foreground">{file.path}</p>
          <div className="flex flex-wrap gap-1.5">
            {onOpenFolder ? (
              <Button
                onClick={() => onOpenFolder(folder)}
                size="xs"
                type="button"
                variant="outline"
              >
                <FolderOpenIcon aria-hidden="true" />
                {t`Open its folder`}
              </Button>
            ) : null}
            <Button
              onClick={() => copyAddress(file.path)}
              size="xs"
              type="button"
              variant="outline"
            >
              <CopyIcon aria-hidden="true" />
              {t`Copy its path`}
            </Button>
            <Button onClick={() => setAsking(true)} size="xs" type="button" variant="outline">
              <DeleteIcon aria-hidden="true" />
              {t`Remove…`}
            </Button>
          </div>
        </section>
      </div>
      <DialogFrame
        alert
        confirm={{
          label: t`Delete the file`,
          pending: remove.isPending,
          pendingLabel: t`Deleting…`,
          tone: 'destructive',
          onConfirm: () =>
            remove.mutate(undefined, {
              onSuccess: () => {
                toast.success(t`${title} was removed`);
                setAsking(false);
                onClose();
              },
              onError: failed(t`${title} was not removed`),
            }),
        }}
        description={
          file.place === 'project'
            ? t`Its file is deleted from the project’s folder, for everyone who shares it. The project’s conversations go on without it from their next message.`
            : t`Its file is deleted, with the settings and secrets you gave it. Your conversations go on without it from their next message.`
        }
        onOpenChange={setAsking}
        open={asking}
        title={t`Remove ${title}?`}
      >
        <p className="font-mono text-xs break-all text-muted-foreground">{file.path}</p>
      </DialogFrame>
    </DetailPane>
  );
}

const splitReference = (ref: string): [string, string] => {
  const at = ref.indexOf('/');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

/** What a person would write to have a mistake mended. It is sent to the agent, in English. */
function fixRequest(title: string, file: PluginFile): string {
  const wrong = pluginFileErrors(file)
    .map((row) => {
      const at = row.file ? `${row.file}${row.line ? `, line ${row.line}` : ''}: ` : '';
      return `- ${at}${row.message}`;
    })
    .join('\n');
  // i18n-ignore: text sent to the agent
  return `Please fix my plugin ${title} (${file.path}). This is wrong with it:\n${wrong}`;
}

/** The version that waits: what it changes or can do, and the answer. */
function Waiting({
  file,
  title,
  workspaceId,
}: {
  file: PluginFile;
  title: string;
  workspaceId: string;
}) {
  const heading = useId();
  const [reading, setReading] = useState(false);
  const { accept, decline } = usePluginFileActions(file, workspaceId);
  const waiting = file.waiting!;
  const asked = waitsForPerson(file);
  const busy = accept.isPending || decline.isPending;
  const query = new URLSearchParams({
    ref: file.ref,
    ...(file.place === 'project' ? { workspace_id: workspaceId } : {}),
  });
  const take = (keep: boolean) =>
    accept.mutate(keep, {
      onSuccess: () => toast.success(t`${title} is used from the next message`),
      onError: failed(t`It was not accepted`),
    });
  const answers = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button disabled={busy} onClick={() => take(false)} size="sm" type="button">
        {accept.isPending ? t`Accepting…` : asked ? t`Accept` : t`Use it after all`}
      </Button>
      {waiting.can_keep_applying && !file.keep_applying ? (
        <Button
          data-hint={t`Accepts this version, and later edits to its code without asking again. You are still asked when what it can do changes.`}
          disabled={busy}
          onClick={() => take(true)}
          size="sm"
          type="button"
          variant="outline"
        >
          {t`Accept future edits too`}
        </Button>
      ) : null}
      {asked ? (
        <Button
          disabled={busy}
          onClick={() => decline.mutate(undefined, { onError: failed(t`It was not declined`) })}
          size="sm"
          type="button"
          variant="outline"
        >
          {t`Decline`}
        </Button>
      ) : null}
    </div>
  );
  return (
    <section
      aria-labelledby={heading}
      className="grid min-w-0 gap-3 rounded-md border border-border p-3"
      data-slot="my-plugin-waiting"
    >
      <div className="grid gap-0.5">
        <h2 className="font-medium text-foreground" id={heading}>
          {asked
            ? file.running
              ? t`A change waits for you`
              : t`It waits for you`
            : file.running
              ? t`Its file holds another version`
              : t`You declined it`}
        </h2>
        <p className="text-muted-foreground">
          {asked
            ? file.running
              ? t`The version from before is in use until you accept this one.`
              : t`No line of it runs until you accept it.`
            : t`You are not asked about this version again. A new change to its file is asked about.`}
        </p>
      </div>
      <PluginCard
        approvals={file}
        card={waiting.card}
        codeChanged={waiting.code_changed}
        difference={waiting.difference}
        marketplace={splitReference(file.ref)[0]}
        onChanged={() => undefined}
        npm={waiting.npm}
        packages={waiting.packages}
        plugin={file.plugin}
        signIns={[]}
      />
      <Button
        className="justify-self-start"
        onClick={() => setReading(true)}
        size="xs"
        type="button"
        variant="outline"
      >
        <FileCodeIcon aria-hidden="true" />
        {file.running ? t`See what changed` : t`See its code`}
      </Button>
      {answers}
      <PluginWindow
        description={file.path}
        footer={<div className="pt-3">{answers}</div>}
        onOpenChange={setReading}
        open={reading}
        size="files"
        title={file.running ? t`What changed in ${title}` : t`The code of ${title}`}
      >
        {reading ? <PluginChanges changesUrl={`/v1/plugins/mine/changes?${query}`} /> : null}
      </PluginWindow>
    </section>
  );
}

/** "Accept future edits too", for a plugin in use. */
function KeepApplying({ file, workspaceId }: { file: PluginFile; workspaceId: string }) {
  const id = useId();
  const { keepApplying } = usePluginFileActions(file, workspaceId);
  if (!file.can_keep_applying && !file.keep_applying) return null;
  return (
    <div className="grid min-w-0 gap-1" data-slot="plugin-keep-applying">
      <div className="flex min-w-0 items-center gap-2">
        <label className="min-w-0 flex-1 font-medium" htmlFor={id}>
          {t`Accept future edits`}
        </label>
        <Switch
          aria-describedby={`${id}-hint`}
          checked={file.keep_applying}
          disabled={keepApplying.isPending}
          id={id}
          onCheckedChange={(on) =>
            keepApplying.mutate(on, { onError: failed(t`It was not changed`) })
          }
        />
      </div>
      <p className="text-xs text-muted-foreground" id={`${id}-hint`}>
        {t`A saved edit to its code is used from the next message without asking. You are still asked when what it can do changes.`}
      </p>
    </div>
  );
}
