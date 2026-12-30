import type { PluginFileChanges, PluginReview } from '@clio/core/v3';
import { diffRows } from '@/components/clio/diff-rows';

/** What a version did to a file of its plugin. */
export type PluginFileMark = 'new' | 'changed' | 'gone';

/** One file of a plugin as a question about it carries it, and what changed in it. */
export interface PluginCodeFile {
  /** Where the author has it. */
  path: string;
  /** Undefined: only its change was sent, or it is gone. */
  text?: string;
  mark?: PluginFileMark;
  /** CLIO made it from the author's files. */
  made?: true;
  /** Its own part of the change, as a unified diff. */
  diff?: string;
}

/** Where a packaged plugin keeps the files its author wrote. */
const SOURCE = 'ai.iowarp.clio/source/';

/** The change of each file in one diff over many, whose files come in this order. */
function diffsByFile({
  changed,
  added,
  removed,
  unified,
}: PluginFileChanges): ReadonlyMap<string, string> {
  const headers = [
    ...changed.map((path) => ({ path, header: `--- a/${path}\n+++ b/${path}\n@@ -` })),
    ...added.map((path) => ({ path, header: `--- /dev/null\n+++ b/${path}\n@@ -` })),
    ...removed.map((path) => ({ path, header: `--- a/${path}\n+++ /dev/null\n@@ -` })),
  ];
  const starts: { path: string; at: number }[] = [];
  for (const { path, header } of headers) {
    // A line of a file is always marked in a diff, so none of them can read as a header.
    const at = unified.indexOf(header, starts.at(-1)?.at ?? 0);
    if (at >= 0) starts.push({ path, at });
  }
  return new Map(
    starts.map(({ path, at }, index) => [path, unified.slice(at, starts[index + 1]?.at)]),
  );
}

/** The text of a new file, from the diff that adds it. */
const addedText = (diff: string): string =>
  diffRows(diff)
    .filter(({ kind }) => kind === 'addition')
    .map(({ text }) => `${text}\n`)
    .join('');

const isSource = (path: string) => path.startsWith(SOURCE);

/** The review's files by where the author has them, and the folder of the ones made from those. */
function reviewed(files: PluginReview['files'], made: string) {
  const paths = Object.keys(files);
  if (!paths.some(isSource)) return { texts: new Map(Object.entries(files)), folder: '' };
  let folder = `${made}/`;
  // The author's own folder of that name must not pass for it, or hide a file of it.
  while (paths.some((path) => path.startsWith(SOURCE + folder))) folder = `*${folder}`;
  const texts = new Map(
    Object.entries(files).map(([path, text]) => [
      isSource(path) ? path.slice(SOURCE.length) : folder + path,
      text,
    ]),
  );
  return { texts, folder };
}

const plainPath = (path: string) => (isSource(path) ? path.slice(SOURCE.length) : path);

/**
 * Every file of a plugin with what a change did to it: the files as the review read them, and
 * the change's own diff. Either may be missing: a project's file has no review, a new plugin
 * no change.
 */
export function pluginCodeFiles({
  review,
  changes,
  marks,
  made,
}: {
  review?: PluginReview;
  changes?: PluginFileChanges;
  /** The files a version changes, when the change itself has no text here. */
  marks?: Pick<PluginFileChanges, 'added' | 'changed' | 'removed'>;
  /** The folder the files made from the author's are listed in. */
  made: string;
}): PluginCodeFile[] {
  const { texts, folder } = reviewed(review?.files ?? {}, made);
  const diffs = changes ? diffsByFile(changes) : new Map<string, string>();
  const marked = new Map<string, PluginFileMark>();
  const touched = marks ?? changes;
  for (const path of touched?.added ?? []) marked.set(plainPath(path), 'new');
  for (const path of touched?.changed ?? []) marked.set(plainPath(path), 'changed');
  for (const path of touched?.removed ?? []) marked.set(plainPath(path), 'gone');
  const paths = [...new Set([...texts.keys(), ...marked.keys()])];
  // Of a first version every file is new, which tells none of them apart.
  const first = [...marked.values()].every((mark) => mark === 'new') && !texts.size;
  return paths.map((path) => {
    const mark = marked.get(path);
    const diff = diffs.get(path);
    const text = texts.get(path) ?? (mark === 'new' && diff ? addedText(diff) : undefined);
    return {
      path,
      ...(text === undefined ? {} : { text }),
      ...(mark && !first ? { mark } : {}),
      ...(folder && path.startsWith(folder) ? { made: true as const } : {}),
      // All of a new file is new: it reads better as a file.
      ...(diff && mark !== 'new' ? { diff } : {}),
    };
  });
}

/** The file to open first: the one asked about, else what changed, else the plugin itself. */
export function firstPluginFile(
  files: readonly PluginCodeFile[],
  asked = '',
): PluginCodeFile | undefined {
  const named = asked
    ? files.find(({ path }) => path === asked || path.endsWith(`/${asked}`))
    : undefined;
  if (named) return named;
  const touched = files.filter(({ mark }) => mark);
  const among = touched.length ? touched : files;
  return (
    among.find(({ path }) => path === 'plugin.py') ??
    among.find(({ path }) => path.endsWith('.py')) ??
    among[0]
  );
}
