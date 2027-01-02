import type { PluginExample, PluginFile, Workspace } from '@clio/core/v3';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AppWindowIcon,
  FileSearchIcon,
  HandIcon,
  LayersIcon,
  PackageIcon,
  WrenchIcon,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState } from 'react';
import { Input } from '@clio/view-kit/react/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { usePluginFilesChanged } from '@/hooks/use-my-plugins';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { identifierInputProps } from '@clio/view-kit/react/identifier-input';
import { pluginIdFrom } from '@/lib/my-plugins';
import { workspaceName } from '@/lib/workspace-labels';
import { useConnectionSettings } from '@/providers/connection-provider';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { StateView } from '@clio/view-kit/react/state-view';
import { t } from '@lingui/core/macro';

/** What each example is, for a person; a service with others shows their own words. */
const EXAMPLES: Record<string, { icon: LucideIcon; title: string; description: string }> = {
  tab: {
    icon: AppWindowIcon,
    title: t`A tab`,
    description: t`Keeps notes of a conversation and shows them in a tab beside it.`,
  },
  npm: {
    icon: PackageIcon,
    title: t`A tab with a library`,
    description: t`Its page imports a package from npm: here it sets formulas.`,
  },
  viewer: {
    icon: FileSearchIcon,
    title: t`A viewer`,
    description: t`Opens a type of file, here a table that can be sorted by any column.`,
  },
  tool: {
    icon: WrenchIcon,
    title: t`A tool`,
    description: t`A computation the agent can call, done the same way every time.`,
  },
  behavior: {
    icon: HandIcon,
    title: t`A behavior`,
    description: t`Does something by itself: here it asks before a command that deletes files.`,
  },
};

const MINE = 'mine';

/** A new plugin file that starts as one of the examples: what it is, its name and its place. */
export function MyPluginStartDialog({
  projects,
  project,
  onClose,
  onStarted,
}: {
  projects: readonly Workspace[];
  /** The project the list shows. */
  project: string;
  onClose: () => void;
  onStarted: (file: PluginFile, workspaceId: string) => void;
}) {
  const id = useId();
  const repository = useRepository();
  const changed = usePluginFilesChanged();
  const { settings } = useConnectionSettings();
  const [picked, setPicked] = useState('');
  const [typed, setTyped] = useState('');
  const [type, setType] = useState('');
  const [place, setPlace] = useState(MINE);
  const examples = useQuery({
    queryKey: ['plugin-examples', connectionScope(settings)],
    queryFn: ({ signal }) => repository.pluginExamples(signal),
  });
  const rows = examples.data ?? [];
  const example = rows.find((row) => row.id === picked) ?? rows[0];
  const name = pluginIdFrom(typed);
  const start = useMutation({
    mutationFn: (chosen: PluginExample) =>
      repository.startPluginFile({
        name,
        example: chosen.id,
        ...(chosen.file_type && type.trim() ? { file_type: type.trim() } : {}),
        ...(place === MINE ? {} : { workspace_id: place }),
      }),
    onSuccess: async (file) => {
      await changed();
      onStarted(file, place === MINE ? '' : place);
    },
  });
  const places = project
    ? [...projects].sort((a, b) => Number(b.id === project) - Number(a.id === project))
    : projects;
  return (
    <DialogFrame
      bodyInset="edge"
      confirm={{
        label: t`Create it`,
        disabled: !example || !name,
        pending: start.isPending,
        pendingLabel: t`Creating…`,
        onConfirm: () => example && start.mutate(example),
      }}
      description={t`It is written as a file you can change, and runs once you accept it.`}
      icon={<LayersIcon />}
      onOpenChange={(open) => (open ? undefined : onClose())}
      open
      title={t`Start a plugin from an example`}
    >
      {examples.isPending ? (
        <StateView kind="loading" size="row" title={t`Reading the examples…`} />
      ) : null}
      {examples.isError ? (
        <StateView
          action={{ label: t`Try again`, onClick: () => void examples.refetch() }}
          detail={examples.error.message}
          kind="error"
          size="row"
          title={t`The examples could not be read`}
        />
      ) : null}
      {example ? (
        <div className="grid min-w-0 gap-4 text-menu">
          <RadioGroup
            aria-label={t`What it starts as`}
            className="gap-1"
            onValueChange={setPicked}
            value={example.id}
          >
            {rows.map((row) => {
              const known = EXAMPLES[row.id];
              const Icon = known?.icon ?? LayersIcon;
              return (
                <label
                  className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md border border-transparent p-2 hover:bg-hover has-data-[state=checked]:border-border has-data-[state=checked]:bg-muted"
                  key={row.id}
                >
                  <RadioGroupItem className="mt-0.5" value={row.id} />
                  <Icon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="font-medium">{known?.title ?? row.id}</span>
                    <span className="break-words text-muted-foreground">
                      {known?.description ?? row.description}
                    </span>
                  </span>
                </label>
              );
            })}
          </RadioGroup>
          <div className="grid gap-1">
            <label className="font-medium" htmlFor={`${id}-name`}>
              {t`Its name`}
            </label>
            <Input
              aria-describedby={`${id}-name-hint`}
              data-initial-focus=""
              id={`${id}-name`}
              onChange={(event) => setTyped(event.target.value)}
              value={typed}
              {...identifierInputProps}
            />
            <p className="text-xs text-muted-foreground" id={`${id}-name-hint`}>
              {name && name !== typed ? t`Saved as ${name}.` : t`Such as lab-notes.`}
            </p>
          </div>
          {example.file_type ? (
            <div className="grid gap-1">
              <label className="font-medium" htmlFor={`${id}-type`}>
                {t`The type of file it opens`}
              </label>
              <Input
                id={`${id}-type`}
                onChange={(event) => setType(event.target.value)}
                // i18n-ignore: an example value in the field's own syntax, not words
                placeholder=".csv"
                value={type}
                {...identifierInputProps}
              />
            </div>
          ) : null}
          {places.length ? (
            <div className="grid gap-1">
              <label className="font-medium" htmlFor={`${id}-place`}>
                {t`Where it is saved`}
              </label>
              <Select onValueChange={setPlace} value={place}>
                <SelectTrigger className="w-full" id={`${id}-place`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={MINE}>{t`With my plugins`}</SelectItem>
                  {places.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {t`In the project ${workspaceName(row)}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {start.isError ? (
            <p className="break-words text-destructive" role="alert">
              {t`It was not created: ${start.error.message}`}
            </p>
          ) : null}
        </div>
      ) : null}
    </DialogFrame>
  );
}
