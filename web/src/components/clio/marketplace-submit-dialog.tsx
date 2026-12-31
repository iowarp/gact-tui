import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TransportError,
  type MarketplaceSubmissionIssue,
  type MarketplaceSubmissionRecord,
} from '@clio/core/v3';
import { GitPullRequestIcon, UploadCloudIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { Textarea } from '@/components/ui/textarea';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { vocab } from '@/lib/brand-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { GitHubPublish } from './marketplace-github-publish';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { KeyValueGrid } from './primitives/key-value-grid';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { SettingsGroupLabel } from './settings-row';
import { ph, t } from '@lingui/core/macro';

interface SubmissionFailure {
  code: string;
  message: string;
  issues: MarketplaceSubmissionIssue[];
}

function submissionFailure(error: unknown): SubmissionFailure {
  if (error instanceof TransportError) {
    const details = (error.details ?? {}) as {
      validation?: { errors?: MarketplaceSubmissionIssue[] };
    };
    const issues = Array.isArray(details.validation?.errors) ? details.validation.errors : [];
    return {
      code: error.code ?? '',
      message: error.message,
      issues,
    };
  }
  return {
    code: '',
    message: error instanceof Error ? error.message : t`Could not submit plugin.`,
    issues: [],
  };
}

function prPresentation(pr: MarketplaceSubmissionRecord): { tone: StatusTone; label: string } {
  if (pr.merged || pr.state === 'merged') {
    return { tone: 'success', label: t`Merged` };
  }
  if (pr.state === 'closed') {
    return { tone: 'stopped', label: t`Closed` };
  }
  if (pr.draft) {
    return { tone: 'waiting', label: t`Draft pull request` };
  }
  return { tone: 'info', label: t`Open` };
}

function formatIssue(issue: MarketplaceSubmissionIssue): string {
  if (!issue.path || issue.message.startsWith(issue.path)) return issue.message;
  return `${issue.path}: ${issue.message}`;
}

/** Pull request summary card showing the live link, status badge, and target branch. */
function PullRequestCard({
  submission,
  refreshing,
  onRefresh,
}: {
  submission: MarketplaceSubmissionRecord;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const presentation = prPresentation(submission);
  return (
    <div
      className="grid min-w-0 grid-cols-1 gap-2.5 rounded-md border border-border p-3"
      data-slot="marketplace-pr-card"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <StatusIndicator label={presentation.label} tone={presentation.tone} wrap />
        <Button className="shrink-0" disabled={refreshing} size="sm" variant="ghost" onClick={onRefresh}>
          <RefreshIcon aria-hidden="true" className="size-3.5" />
          {refreshing ? t`Refreshing…` : t`Refresh status`}
        </Button>
      </div>
      <div className="min-w-0 text-ui [overflow-wrap:anywhere]">
        <ExternalLink
          className="font-medium underline underline-offset-4"
          href={submission.pr_url}
        >
          {t`Pull request #${ph({ number: submission.pr_number })}`}
        </ExternalLink>
        {submission.title ? (
          <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {submission.title}
          </p>
        ) : null}
      </div>
      <KeyValueGrid
        items={[
          {
            label: t`Target`,
            value: `${submission.target_repo} (${submission.base_branch})`,
            mono: true,
            wrap: true,
          },
          {
            label: t`Branch`,
            value: `${submission.fork_repo}:${submission.head_branch}`,
            mono: true,
            wrap: true,
          },
          ...(submission.version
            ? [{ label: t`Version`, value: submission.version, wrap: true }]
            : []),
        ]}
      />
      {submission.refresh_error ? (
        <p className="min-w-0 text-xs text-destructive [overflow-wrap:anywhere]" role="alert">
          {submission.refresh_error}
        </p>
      ) : null}
    </div>
  );
}

/** Shared private-publish dialog opened from a private plugin's detail pane. */
export function PrivatePluginPublishDialog({ onClose }: { onClose: () => void }) {
  return (
    <DialogFrame
      cancelLabel={t`Close`}
      description={t`Publish your private plugins and agents to a GitHub repository you control, using your ${ph({ agent: vocab.agent })} GitHub sign-in.`}
      onOpenChange={(open) => (open ? undefined : onClose())}
      open
      title={t`Publish to your GitHub repository`}
    >
      <GitHubPublish hasLocalItems />
    </DialogFrame>
  );
}

/**
 * Shared public-marketplace submission dialog: runs standalone & marketplace CI checks,
 * lets the person edit CLIO's drafted pull request title and description, requires explicit
 * approval, opens the PR from the person's own GitHub account, and shows live PR status.
 */
export function MarketplaceSubmitDialog({
  pluginId,
  onClose,
}: {
  pluginId: string;
  onClose: () => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const titleId = useId();
  const bodyId = useId();
  const approveId = useId();
  const submissionKey = queryKeys.key(
    'agents',
    settings.endpoint,
    'marketplace-submission',
    connectionScope(settings),
    pluginId,
  );
  const status = useQuery({
    queryKey: submissionKey,
    queryFn: ({ signal }) =>
      repository.marketplaceSubmissionStatus(pluginId, { refresh: true }, signal),
    retry: false,
  });

  const [typedTitle, setTypedTitle] = useState<string>();
  const [typedBody, setTypedBody] = useState<string>();
  const [approved, setApproved] = useState(false);
  const [submitted, setSubmitted] = useState<MarketplaceSubmissionRecord>();

  const data = status.data;
  const title = typedTitle ?? data?.draft.title ?? '';
  const body = typedBody ?? data?.draft.body ?? '';

  const submit = useMutation({
    mutationFn: () =>
      repository.submitPluginToMarketplace(pluginId, {
        title: title.trim(),
        body: body.trim(),
        approved,
      }),
    onSuccess: async (result) => {
      setSubmitted(result.submission);
      setApproved(false);
      await queryClient.invalidateQueries({ queryKey: submissionKey });
    },
  });

  const failure = submit.error ? submissionFailure(submit.error) : undefined;
  const activePr = submitted ?? data?.submission ?? null;
  const targetRepo = data?.target_repo ?? 'iowarp/clio-agent-marketplace';
  const targetBranch = data?.target_branch ?? 'develop';

  const validationOk = Boolean(data?.validation.ok);
  const nameTaken = data?.name_available === false;
  const checksPassed = validationOk && !nameTaken;
  const canSubmit = Boolean(
    data &&
      data.github.signed_in &&
      checksPassed &&
      title.trim() &&
      body.trim() &&
      approved &&
      !submit.isPending,
  );

  return (
    <DialogFrame
      cancelLabel={t`Close`}
      confirm={
        submitted
          ? undefined
          : {
              label: t`Open pull request`,
              pending: submit.isPending,
              pendingLabel: t`Opening pull request…`,
              disabled: !canSubmit,
              keyboard: false,
              onConfirm: () => submit.mutate(),
            }
      }
      description={t`Check that this plugin stands on its own, review the pull request draft, and submit it to ${ph({ repo: targetRepo })} (${ph({ branch: targetBranch })}) from your GitHub account.`}
      onOpenChange={(open) => (open ? undefined : onClose())}
      open
      title={t`Submit ${ph({ plugin: pluginId })} to the public marketplace`}
    >
      <div className="clio-scrollbar -mx-0.5 grid max-h-[58dvh] min-w-0 grid-cols-1 gap-4 overflow-x-hidden overflow-y-auto px-0.5 pr-1.5">
        {status.isPending ? (
          <StateView
            kind="loading"
            size="row"
            title={t`Checking plugin and GitHub account…`}
          />
        ) : null}

        {status.isError ? (
          <StateView
            action={{ label: t`Retry`, onClick: () => void status.refetch() }}
            kind="error"
            size="row"
            title={
              status.error instanceof Error
                ? status.error.message
                : t`Could not load submission checks.`
            }
          />
        ) : null}

        {data ? (
          <>
            <section className="grid min-w-0 grid-cols-1 gap-2">
              {data.github.signed_in ? (
                <StatusIndicator
                  label={
                    data.github.account_name
                      ? t`Signed in to GitHub as ${ph({ account: data.github.account_name })}`
                      : t`Signed in to GitHub`
                  }
                  tone="success"
                  wrap
                />
              ) : (
                <div
                  className="grid min-w-0 grid-cols-1 justify-items-start gap-2 rounded-md border border-border p-3"
                  role="alert"
                >
                  <StatusIndicator label={t`GitHub sign-in required`} tone="warning" wrap />
                  <p className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                    {t`Sign in to GitHub once in ${ph({ agent: vocab.agent })} Settings so it can fork ${ph({ repo: targetRepo })} and open the pull request from your account.`}
                  </p>
                  <Button size="sm" variant="outline" onClick={() => void status.refetch()}>
                    {t`Check sign-in`}
                  </Button>
                </div>
              )}
            </section>

            {activePr ? (
              <PullRequestCard
                onRefresh={() => void status.refetch()}
                refreshing={status.isFetching}
                submission={activePr}
              />
            ) : null}

            {!submitted ? (
              <>
                <section className="grid min-w-0 grid-cols-1 gap-2 rounded-md border border-border p-3">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <StatusIndicator
                      className="min-w-0 flex-1"
                      label={
                        checksPassed
                          ? t`Standalone and marketplace checks passed`
                          : t`Checks found issues to fix before submitting`
                      }
                      tone={checksPassed ? 'success' : 'error'}
                      wrap
                    />
                    <Button
                      className="shrink-0"
                      disabled={status.isFetching}
                      size="sm"
                      variant="ghost"
                      onClick={() => void status.refetch()}
                    >
                      <RefreshIcon aria-hidden="true" className="size-3.5" />
                      {t`Re-check`}
                    </Button>
                  </div>

                  {data.validation.own_skills.length > 0 ||
                  data.validation.declared_requires.length > 0 ? (
                    <KeyValueGrid
                      items={[
                        ...(data.validation.own_skills.length > 0
                          ? [
                              {
                                label: t`Plugin skills`,
                                value: data.validation.own_skills.join(', '),
                                mono: true,
                                wrap: true,
                              },
                            ]
                          : []),
                        ...(data.validation.declared_requires.length > 0
                          ? [
                              {
                                label: t`Declared dependencies`,
                                value: data.validation.declared_requires.join(', '),
                                mono: true,
                                wrap: true,
                              },
                            ]
                          : []),
                      ]}
                    />
                  ) : null}

                  {nameTaken ? (
                    <p
                      className="min-w-0 text-xs leading-5 text-destructive [overflow-wrap:anywhere]"
                      role="alert"
                    >
                      {data.name_check_error ||
                        t`A plugin named "${ph({ plugin: pluginId })}" already exists in ${ph({ repo: targetRepo })}.`}
                    </p>
                  ) : data.name_check_error ? (
                    <p
                      className="min-w-0 text-xs leading-5 text-warning [overflow-wrap:anywhere]"
                      role="status"
                    >
                      {data.name_check_error}
                    </p>
                  ) : null}

                  {data.validation.errors.length > 0 ? (
                    <ul
                      className="grid min-w-0 grid-cols-1 gap-1.5 pl-4 text-xs leading-5 text-destructive list-disc [overflow-wrap:anywhere]"
                      role="alert"
                    >
                      {data.validation.errors.map((issue, idx) => (
                        <li className="min-w-0" key={`${issue.code}-${idx}`}>
                          {formatIssue(issue)}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {data.validation.warnings.length > 0 ? (
                    <ul className="grid min-w-0 grid-cols-1 gap-1 pl-4 text-xs leading-5 text-muted-foreground list-disc [overflow-wrap:anywhere]">
                      {data.validation.warnings.map((issue, idx) => (
                        <li className="min-w-0" key={`${issue.code}-${idx}`}>
                          {formatIssue(issue)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>

                <section className="grid min-w-0 grid-cols-1 gap-3">
                  <div className="grid min-w-0 grid-cols-1 gap-1.5">
                    <Label
                      className="min-w-0 leading-snug whitespace-normal [overflow-wrap:anywhere]"
                      htmlFor={titleId}
                    >
                      {t`Pull request title`}
                    </Label>
                    <Input
                      id={titleId}
                      value={title}
                      onChange={(event) => {
                        setTypedTitle(event.target.value);
                        submit.reset();
                      }}
                    />
                  </div>
                  <div className="grid min-w-0 grid-cols-1 gap-1.5">
                    <Label
                      className="min-w-0 leading-snug whitespace-normal [overflow-wrap:anywhere]"
                      htmlFor={bodyId}
                    >
                      {t`Pull request description`}
                    </Label>
                    <Textarea
                      className="min-h-36 min-w-0 font-mono text-xs leading-5 [overflow-wrap:anywhere]"
                      id={bodyId}
                      rows={8}
                      value={body}
                      onChange={(event) => {
                        setTypedBody(event.target.value);
                        submit.reset();
                      }}
                    />
                  </div>
                </section>

                <label
                  className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-ui"
                  htmlFor={approveId}
                >
                  <Checkbox
                    checked={approved}
                    className="mt-0.5 shrink-0"
                    id={approveId}
                    onCheckedChange={(checked) => setApproved(checked === true)}
                  />
                  <span className="min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]">
                    {t`I reviewed this plugin and pull request description and approve opening a pull request to ${ph({ repo: targetRepo })} from my GitHub account.`}
                  </span>
                </label>

                {failure ? (
                  <div
                    className="grid min-w-0 grid-cols-1 gap-2 rounded-md border border-destructive/40 p-3 text-xs leading-5 text-destructive [overflow-wrap:anywhere]"
                    role="alert"
                  >
                    <p className="min-w-0 font-medium">{failure.message}</p>
                    {failure.issues.length > 0 ? (
                      <ul className="grid min-w-0 grid-cols-1 gap-1 pl-4 list-disc">
                        {failure.issues.map((issue, idx) => (
                          <li className="min-w-0" key={`${issue.code}-${idx}`}>
                            {formatIssue(issue)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </DialogFrame>
  );
}

/**
 * Release controls shown inside a private plugin's detail pane: publish to your own
 * GitHub repository, or submit the plugin as a pull request to the public marketplace.
 */
export function PrivatePluginReleaseSection({ pluginId }: { pluginId: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [publishOpen, setPublishOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);

  const publishKey = queryKeys.key(
    'agents',
    settings.endpoint,
    'local-publish',
    connectionScope(settings),
  );
  const submissionKey = queryKeys.key(
    'agents',
    settings.endpoint,
    'marketplace-submission',
    connectionScope(settings),
    pluginId,
  );

  const publishStatus = useQuery({
    queryKey: publishKey,
    queryFn: ({ signal }) => repository.localPublishStatus(signal),
    retry: false,
  });
  const submissionStatus = useQuery({
    queryKey: submissionKey,
    queryFn: ({ signal }) =>
      repository.marketplaceSubmissionStatus(pluginId, { refresh: true }, signal),
    retry: false,
  });

  const last = publishStatus.data?.last;
  const submission = submissionStatus.data?.submission ?? null;

  return (
    <div className="mt-4 grid min-w-0 grid-cols-1 gap-3" data-slot="private-plugin-release">
      <SettingsGroupLabel>{t`Publish and share`}</SettingsGroupLabel>

      <section className="grid min-w-0 grid-cols-1 gap-2 rounded-md border border-border p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 text-ui font-medium [overflow-wrap:anywhere]">
            {t`Publish to your GitHub repository`}
          </h3>
          <Button className="shrink-0" size="sm" variant="outline" onClick={() => setPublishOpen(true)}>
            <UploadCloudIcon aria-hidden="true" className="size-3.5" />
            {t`Publish to GitHub…`}
          </Button>
        </div>
        <p className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {last
            ? publishStatus.data?.changed_since
              ? t`Changed since you last published to ${ph({ repository: last.repository })}.`
              : t`Published to ${ph({ repository: last.repository })}. Add its URL from Marketplaces to load it in another ${ph({ agent: vocab.agent })} home.`
            : t`Push your private marketplace to a GitHub repository so you can install and load this plugin in another session or ${ph({ agent: vocab.agent })} home.`}
        </p>
      </section>

      <section className="grid min-w-0 grid-cols-1 gap-2.5 rounded-md border border-border p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 text-ui font-medium [overflow-wrap:anywhere]">
            {t`Submit to the public marketplace`}
          </h3>
          <Button className="shrink-0" size="sm" variant="outline" onClick={() => setSubmitOpen(true)}>
            <GitPullRequestIcon aria-hidden="true" className="size-3.5" />
            {submission ? t`Review submission…` : t`Submit to public marketplace…`}
          </Button>
        </div>
        {submission ? (
          <PullRequestCard
            onRefresh={() => void submissionStatus.refetch()}
            refreshing={submissionStatus.isFetching}
            submission={submission}
          />
        ) : (
          <p className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {t`Validate that this plugin stands on its own and open a pull request to iowarp/clio-agent-marketplace from your GitHub account.`}
          </p>
        )}
      </section>

      {publishOpen ? <PrivatePluginPublishDialog onClose={() => setPublishOpen(false)} /> : null}
      {submitOpen ? (
        <MarketplaceSubmitDialog onClose={() => setSubmitOpen(false)} pluginId={pluginId} />
      ) : null}
    </div>
  );
}
