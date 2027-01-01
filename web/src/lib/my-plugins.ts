import type { PluginFile } from '@clio/core/v3';
import type { StatusTone } from '@clio/view-kit/react/status-indicator';
import { t } from '@lingui/core/macro';

/** What is wrong with one of the person's plugin files. */
export type PluginFileFinding = PluginFile['diagnostics'][number];

/** The author's title, from the version that runs or else the one that waits. */
export function pluginFileTitle(file: PluginFile): string {
  return file.card?.title || file.waiting?.card?.title || file.plugin;
}

export function pluginFileDescription(file: PluginFile): string {
  return (
    file.running?.description || file.card?.description || file.waiting?.card?.description || ''
  );
}

/** The mistakes; what is only worth knowing is not among them. */
export function pluginFileErrors(file: PluginFile): PluginFileFinding[] {
  return file.diagnostics.filter(({ severity }) => severity === 'error');
}

/** A version the person is to decide about: not one they said no to, or went back from. */
export function waitsForPerson(file: PluginFile): boolean {
  return Boolean(file.waiting && !file.waiting.set_aside);
}

/** The same in the few words a list has room for. */
export function pluginFileShortStatus(file: PluginFile): { tone: StatusTone; label: string } {
  const { tone, label } = pluginFileStatus(file);
  if (tone === 'error') return { tone, label: t`Has a problem` };
  if (file.running && file.waiting)
    return { tone, label: waitsForPerson(file) ? t`A change waits` : t`Earlier version` };
  return { tone, label };
}

/** What became of a plugin file. */
export function pluginFileStatus(file: PluginFile): { tone: StatusTone; label: string } {
  if (pluginFileErrors(file).length) {
    return file.running
      ? { tone: 'error', label: t`Has a problem, the version from before is in use` }
      : { tone: 'error', label: t`Has a problem, not in use` };
  }
  if (waitsForPerson(file)) {
    return file.running
      ? { tone: 'warning', label: t`In use, a change waits for you` }
      : { tone: 'warning', label: t`Waits for you` };
  }
  if (file.running) {
    return file.waiting
      ? { tone: 'success', label: t`In use, an earlier version than its file` }
      : { tone: 'success', label: t`In use` };
  }
  return file.waiting
    ? { tone: 'inactive', label: t`Declined` }
    : { tone: 'inactive', label: t`Not in use` };
}

/** Where a file is used now, as a few words of the list. */
export function pluginFileUse({ applies_to: at }: PluginFile): string {
  if (at === 'every_conversation') return t`All your conversations`;
  return at === 'workspace' ? t`The project’s conversations` : t`Chosen conversations`;
}

/** Where a problem is: the file, and the line in it. */
export function findingPlace({ file, line }: Pick<PluginFileFinding, 'file' | 'line'>): string {
  if (!file) return '';
  return line > 0 ? t`${file}, line ${line}` : file;
}

/** What a person typed as the name of a new plugin, as an id: "Lab notes" is `lab-notes`. */
export const pluginIdFrom = (typed: string): string =>
  typed
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '')
    .slice(0, 64);
