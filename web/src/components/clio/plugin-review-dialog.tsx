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
import type { ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Spinner } from '@clio/view-kit/react/spinner';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { pluginCodeFiles } from '@/lib/plugin-code-files';
import { pluginOrigin, pluginReachLabel, pluginTitle } from '@/lib/plugin-question';
import { useConnectionSettings } from '@/providers/connection-provider';
import { PluginCodeView } from './plugin-code-view';
import { PluginFlowShape } from './plugin-flow-shape';
import { viewEngine } from './plugin-view/view-engine';
import { PluginWindow } from './plugin-window';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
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
 * The code behind a question about a plugin: what its code does by itself, and its files beside
 * the one that is open. For a change, the files it touches are marked and open on their
 * difference. Read from the plugin's files without running them, only while open.
 */
export function PluginCodeDialog({
  question,
  footer,
  open,
  onOpenChange,
}: {
  question: PluginQuestion;
  /** The answers, so that the question can be answered from here. */
  footer: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const plugin = pluginTitle(question);
  return (
    <PluginWindow
      description={pluginOrigin(question)}
      footer={footer}
      onOpenChange={onOpenChange}
      open={open}
      size="files"
      title={question.difference ? t`What changed in ${plugin}` : t`The code of ${plugin}`}
    >
      {open ? <PluginQuestionCode question={question} /> : null}
    </PluginWindow>
  );
}

/** Reading, or why it could not be read. */
function Unread({ error, onRetry }: { error: Error | null; onRetry: () => void }) {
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

/** `version`: the question can come to be about another one while its window is open. */
function useChanges(url: string, enabled = true, version = '') {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: ['plugin-changes', connectionScope(settings), url, version],
    queryFn: ({ signal }) => repository.pluginFileChanges(url, signal),
    enabled,
  });
}

function PluginQuestionCode({ question }: { question: PluginQuestion }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const {
    review_url: reviewUrl,
    changes_url: changesUrl,
    version_id: version,
    plugin,
    difference,
  } = question;
  const review = useQuery({
    queryKey: ['plugin-review', connectionScope(settings), reviewUrl, plugin, version],
    queryFn: async ({ signal }) =>
      // Of a marketplace, this plugin's own files alone.
      repository.pluginReview(reviewUrl, signal, { engine: await viewEngine(), plugin }),
    enabled: Boolean(reviewUrl),
  });
  // A project's file has no review of its own: its first version is all new text.
  const wantsChanges = Boolean(changesUrl && (difference || !reviewUrl));
  const changes = useChanges(changesUrl, wantsChanges, version);
  const files = pluginCodeFiles({
    review: review.data,
    changes: changes.data,
    ...(difference ? { marks: question.files } : review.data ? { marks: since(review.data) } : {}),
    made: t`Made by ${agent} from its files`,
  });
  const missing =
    reviewUrl && !review.data ? review : wantsChanges && !changes.data ? changes : null;
  if (missing) return <Unread error={missing.error} onRetry={() => void missing.refetch()} />;
  // The flow this question is about leads; the plugin's other flows follow.
  const flows = difference
    ? []
    : [...(review.data?.flows ?? [])].sort(
        (left, right) => Number(right.id === question.flow) - Number(left.id === question.flow),
      );
  return (
    <>
      {review.data ? <PluginReach plugin={review.data} /> : null}
      {flows.length ? (
        <section aria-label={t`Its flows`} className="grid min-w-0 shrink-0 gap-4">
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
      <CodePane>
        <PluginCodeView asked={question.file} files={files} />
      </CodePane>
      <LeftOut cut={changes.data?.unified_truncated} review={review.data} />
    </>
  );
}

/** The files a new version of a plugin the person trusted before touches. */
const since = ({ changed_since_trusted: changed }: PluginReview) => ({
  added: [],
  changed: changed ?? [],
  removed: [],
});

/** The files keep a height worth reading in, whatever stands above them. */
function CodePane({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label={t`Its files`}
      className="flex min-h-[min(28rem,65dvh)] min-w-0 flex-1 flex-col"
    >
      {children}
    </section>
  );
}

function LeftOut({ review, cut = 0 }: { review?: PluginReview; cut?: number }) {
  return (
    <>
      {review?.files_truncated ? (
        <p className="shrink-0 text-xs text-muted-foreground">
          {t`The code is long, so only its beginning is shown here.`}
        </p>
      ) : null}
      {cut > 0 ? (
        <p className="shrink-0 text-xs text-muted-foreground">
          {plural(cut, {
            one: 'The text is long: # character is left out here.',
            other: 'The text is long: # characters are left out here.',
          })}
        </p>
      ) : null}
    </>
  );
}

/** What a version changed, file by file, where only the change itself is at hand. */
export function PluginChanges({ changesUrl }: { changesUrl: string }) {
  const changes = useChanges(changesUrl);
  const files = pluginCodeFiles({ changes: changes.data, made: '' });
  if (!changes.data) {
    return <Unread error={changes.error} onRetry={() => void changes.refetch()} />;
  }
  if (!files.length) return <p className="text-muted-foreground">{t`No text changed.`}</p>;
  return (
    <>
      <CodePane>
        <PluginCodeView files={files} />
      </CodePane>
      <LeftOut cut={changes.data.unified_truncated} />
    </>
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
    <section aria-label={t`What its code does by itself`} className="grid min-w-0 shrink-0 gap-1.5">
      <h3 className="text-sm font-medium">{t`What its code does by itself`}</h3>
      {items.length === 0 ? (
        <p className="flex items-start gap-2 text-sm">
          <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <span>{t`Its code does not open files, use the network or run commands by itself.`}</span>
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
