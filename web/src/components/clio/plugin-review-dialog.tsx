import type { PluginQuestion, PluginReview } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import {
  CodeIcon,
  FileTextIcon,
  FileWarningIcon,
  GlobeIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TerminalIcon,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { pluginOrigin, pluginReachLabel, pluginTitle } from '@/lib/plugin-question';
import { useConnectionSettings } from '@/providers/connection-provider';
import { DiffLines } from './diff-lines';
import { PluginFlowShape } from './plugin-flow-shape';
import { TechnicalDetails } from './technical-details';
import { t, ph, plural } from '@lingui/core/macro';

const { agent } = vocab;

const REACH_ICONS: Record<string, LucideIcon> = {
  files: FileTextIcon,
  network: GlobeIcon,
  commands: TerminalIcon,
  'dynamic code': CodeIcon,
};

/** Whether the question names anywhere to read the plugin's code from. */
// oxlint-disable-next-line react/only-export-components
export const hasPluginCode = (question: PluginQuestion): boolean =>
  Boolean(question.review_url || question.changes_url);

/**
 * The code behind a question about a plugin: for a change, the text of what it changes; for a
 * new plugin, its flows drawn, what its code does by itself and its files. Read from the
 * plugin's files without running them, only while open.
 */
export function PluginCodeDialog({
  question,
  open,
  onOpenChange,
}: {
  question: PluginQuestion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const plugin = pluginTitle(question);
  // A project's file has no review of its own; its first version is all new text.
  const change = question.changes_url && (question.difference || !question.review_url);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="top-[calc(50%+var(--app-banner-offset,0px)/2)] max-h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] w-[calc(100vw-2rem)] -translate-y-1/2 overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="min-w-0">
          <DialogTitle className="break-words">
            {question.difference ? t`What changed in ${plugin}` : t`The code of ${plugin}`}
          </DialogTitle>
          <DialogDescription>{pluginOrigin(question)}</DialogDescription>
        </DialogHeader>
        {open ? (
          change ? (
            <PluginChanges changesUrl={question.changes_url} />
          ) : (
            <PluginReviewBody question={question} />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Reading, or why it could not be read. */
function Unread({
  error,
  onRetry,
}: {
  error: Error | null;
  onRetry: () => void;
}) {
  if (!error) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Spinner aria-hidden="true" />
        {t`Reading the plugin…`}
      </p>
    );
  }
  return (
    <div className="grid gap-2" role="alert">
      <p className="flex items-start gap-2 text-sm text-destructive">
        <ShieldAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t`The plugin's code could not be loaded, so it can't be checked here.`}
      </p>
      <TechnicalDetails className="text-xs text-muted-foreground" title={t`Technical details`}>
        <p className="break-words">{error.message}</p>
      </TechnicalDetails>
      <Button
        className="justify-self-start"
        onClick={onRetry}
        size="sm"
        type="button"
        variant="outline"
      >
        {t`Try again`}
      </Button>
    </div>
  );
}

/** The text of a change, file by file, as one diff. */
export function PluginChanges({ changesUrl }: { changesUrl: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const changes = useQuery({
    queryKey: ['plugin-changes', connectionScope(settings), changesUrl],
    queryFn: ({ signal }) => repository.pluginFileChanges(changesUrl, signal),
  });
  if (!changes.data) {
    return <Unread error={changes.error} onRetry={() => void changes.refetch()} />;
  }
  const { added, changed, removed, unified, unified_truncated: cut } = changes.data;
  const files = [
    { heading: t`New files`, paths: added },
    { heading: t`Changed files`, paths: changed },
    { heading: t`Files that are gone`, paths: removed },
  ].filter(({ paths }) => paths.length > 0);
  return (
    <div className="grid min-w-0 gap-3 text-sm" data-slot="plugin-changes">
      {files.map(({ heading, paths }) => (
        <section aria-label={heading} className="grid min-w-0 gap-0.5" key={heading}>
          <h3 className="font-medium">{heading}</h3>
          <ul className="grid gap-0.5 font-mono text-xs">
            {paths.map((path) => (
              <li className="break-all" key={path}>
                {path}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {unified ? (
        <DiffLines
          className="h-[min(24rem,50dvh)] rounded-md border border-border"
          unified={unified}
        />
      ) : (
        <p className="text-muted-foreground">{t`No text changed.`}</p>
      )}
      {cut > 0 ? (
        <p className="text-muted-foreground">
          {plural(cut, {
            one: 'The text is long: # character is left out here.',
            other: 'The text is long: # characters are left out here.',
          })}
        </p>
      ) : null}
    </div>
  );
}

function PluginReviewBody({ question }: { question: PluginQuestion }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const review = useQuery({
    queryKey: ['plugin-review', connectionScope(settings), question.review_url],
    queryFn: ({ signal }) => repository.pluginReview(question.review_url, signal),
  });
  if (!review.data) {
    return <Unread error={review.error} onRetry={() => void review.refetch()} />;
  }
  return (
    <PluginReviewContent focus={question.flow} focusFile={question.file} plugin={review.data} />
  );
}

/** What its code does by itself, and the code: the diagrams first, the files last. */
function PluginReviewContent({
  plugin,
  focus,
  focusFile,
}: {
  plugin: PluginReview;
  focus: string;
  /** The file the person opened the review from; its code is listed first. */
  focusFile: string;
}) {
  // The flow this question is about leads; the plugin's other flows follow.
  const flows = [...plugin.flows].sort(
    (left, right) => Number(right.id === focus) - Number(left.id === focus),
  );
  return (
    <div className="grid min-w-0 gap-5" data-slot="plugin-review">
      <PluginChanged plugin={plugin} />
      {flows.length ? (
        <section aria-label={t`Its flows`} className="grid min-w-0 gap-4">
          {flows.map((flow) => (
            <div className="grid min-w-0 gap-1.5" data-slot="plugin-review-flow" key={flow.id}>
              <div className="min-w-0">
                <h3 className="text-sm font-medium">{t`Flow ${ph({ id: flow.id })}`}</h3>
                {flow.description ? (
                  <p className="break-words text-xs text-muted-foreground">{flow.description}</p>
                ) : null}
              </div>
              <PluginFlowShape label={flow.id} source={flow.shape} />
            </div>
          ))}
        </section>
      ) : null}
      <PluginReach plugin={plugin} />
      <PluginCode focusFile={focusFile} plugin={plugin} />
    </div>
  );
}

/** What changed in its code since the version the person trusted. */
function PluginChanged({ plugin }: { plugin: PluginReview }) {
  const changed = plugin.changed_since_trusted;
  if (!changed || changed.length === 0) return null;
  return (
    <section aria-label={t`Changed since you trusted it`} className="grid min-w-0 gap-1.5">
      <h3 className="text-sm font-medium">{t`Changed since you trusted it`}</h3>
      <ul className="grid gap-1">
        {changed.map((path) => (
          <li className="break-all font-mono text-xs" key={path}>
            {path}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PluginReach({ plugin }: { plugin: PluginReview }) {
  const items: Array<{ key: string; Icon: LucideIcon; text: string }> = plugin.reach.map(
    (reach) => ({
      key: reach,
      Icon: REACH_ICONS[reach] ?? ShieldAlertIcon,
      text: pluginReachLabel(reach),
    }),
  );
  // Code that could not be read is code whose reach is unknown.
  if (plugin.unreadable.length > 0) {
    items.push({
      key: '$unreadable',
      Icon: FileWarningIcon,
      text: t`Some of its files could not be read (${ph({ files: plugin.unreadable.join(', ') })}), so what they do can't be read from the code`,
    });
  }
  return (
    <section aria-label={t`What its code does by itself`} className="grid min-w-0 gap-1.5">
      <h3 className="text-sm font-medium">{t`What its code does by itself`}</h3>
      {items.length === 0 ? (
        <p className="flex items-start gap-2 text-sm">
          <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <span>
            {t`Works only through ${agent}'s agents: it does not open files, use the network or run commands itself.`}
          </span>
        </p>
      ) : (
        <ul className="grid gap-1">
          {items.map(({ key, Icon, text }) => (
            <li className="flex items-start gap-2 text-sm text-warning" key={key}>
              <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">{text}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t`Read from its code.`}</p>
    </section>
  );
}

function PluginCode({ plugin, focusFile }: { plugin: PluginReview; focusFile: string }) {
  const files = Object.entries(plugin.files).sort(
    ([left], [right]) => Number(right === focusFile) - Number(left === focusFile),
  );
  return (
    <TechnicalDetails
      className="text-xs"
      contentClassName="mt-2 grid min-w-0 gap-3"
      title={t`Show the code`}
    >
      {files.length === 0 ? (
        <p className="text-muted-foreground">{t`No code was included with this review.`}</p>
      ) : (
        files.map(([path, text]) => (
          <figure className="m-0 grid min-w-0 gap-1" key={path}>
            <figcaption className="break-all font-mono text-muted-foreground">{path}</figcaption>
            <pre className="clio-scrollbar max-h-72 overflow-auto whitespace-pre rounded-md bg-muted/60 p-2 font-mono text-xs">
              {text}
            </pre>
          </figure>
        ))
      )}
      {plugin.files_truncated ? (
        <p className="text-muted-foreground">
          {t`The code is long, so only its beginning is shown here.`}
        </p>
      ) : null}
    </TechnicalDetails>
  );
}
