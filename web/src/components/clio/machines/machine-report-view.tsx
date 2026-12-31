import { brand } from '@brand';
import { useQuery } from '@tanstack/react-query';
import { CheckIcon, CopyIcon, ExternalLinkIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useRepository } from '@/hooks/use-repository';
import { copyText } from '@clio/view-kit/react/clipboard';
import { createRepository, type ConnectionSettings } from '@/lib/connection';
import { connectionScope } from '@/lib/connection-scope';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { openLink } from '@/lib/open-link';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { machineIdentity } from './machine-identity';
import { MachineViewHeader, MACHINE_VIEW_BODY } from './machine-panel-parts';
import { ph, t } from '@lingui/core/macro';

const REPORT_LINES = 500;
const RECENT_CONVERSATIONS = 30;
const NO_CONVERSATION = '__none__';
/** Room the report leaves in an issue link; browsers and GitHub cut longer URLs. */
const ISSUE_BODY_LIMIT = 6000;

/** Where an issue about the agent is filed: its releases' repository. */
function newIssueUrl(): string | undefined {
  const releases = brand.agentReleaseUrl;
  if (!releases) return undefined;
  const repository = releases.replace(/\/releases\/?$/, '');
  return repository === releases ? undefined : `${repository}/issues/new`;
}

/**
 * Report a problem about one machine: a title, what happened, optionally one
 * conversation, and the agent's own report attached, ready to copy or to open
 * as an issue with the person's account.
 */
export function MachineReportView({
  connection,
  current,
  onBack,
}: {
  connection: ConnectionSettings;
  current: boolean;
  onBack: () => void;
}) {
  const currentRepository = useRepository();
  const { resolveConnection } = useConnectionSettings();
  const scope = connectionScope(connection);
  const identity = machineIdentity(connection);
  const [title, setTitle] = useState('');
  const [happened, setHappened] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [includeMessages, setIncludeMessages] = useState(false);
  const [copied, setCopied] = useState(false);
  const titleId = useId();
  const happenedId = useId();
  const conversationFieldId = useId();
  const includeId = useId();
  const resolvedTarget = useQuery({
    enabled: !current,
    queryKey: ['problem-report', 'repository', scope] as const,
    queryFn: async () => {
      const resolved = await resolveConnection(connection);
      return {
        repository: createRepository(resolved),
        scope: connectionScope(resolved),
      };
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const target = current ? currentRepository : resolvedTarget.data?.repository;
  const targetScope = current ? scope : resolvedTarget.data?.scope;
  const client = inTauri() ? 'desktop' : 'web';
  const report = useQuery({
    enabled: Boolean(target && targetScope),
    queryKey: [
      'problem-report',
      targetScope ?? scope,
      conversationId,
      includeMessages,
      'machine',
    ] as const,
    queryFn: ({ signal }) =>
      target!.problemReport(
        {
          lines: REPORT_LINES,
          sessionId: conversationId || undefined,
          includeMessages,
          client,
        },
        signal,
      ),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const recent = useQuery({
    enabled: Boolean(target && targetScope),
    queryKey: ['problem-report', 'conversations', targetScope ?? scope, 'machine'] as const,
    queryFn: async ({ signal }) =>
      (await target!.sessionPage({ limit: RECENT_CONVERSATIONS, kinds: ['conversation'] }, signal))
        .sessions,
    retry: false,
  });
  const reportFailed = (!current && resolvedTarget.isError) || report.isError;
  const reportLoading = !reportFailed && (!target || !targetScope || report.isPending);
  const reportText = !reportFailed && !reportLoading ? (report.data?.text ?? '') : '';
  const issueUrl = newIssueUrl();
  const composed = () => {
    const parts = [happened.trim(), reportText].filter(Boolean);
    return parts.join('\n\n');
  };
  const copy = async () => {
    if (reportLoading) return;
    try {
      await copyText([title.trim(), composed()].filter(Boolean).join('\n\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t`The report could not be copied.`);
    }
  };
  const openIssue = () => {
    if (!issueUrl || !title.trim() || reportLoading) return;
    const body = composed().slice(0, ISSUE_BODY_LIMIT);
    const query = new URLSearchParams({ title: title.trim(), body });
    openLink(`${issueUrl}?${query}`);
  };
  const where = identity.where;
  const issueUnavailable = !issueUrl
    ? t`This build has no issue tracker`
    : !title.trim()
      ? t`Add a title first`
      : reportLoading
        ? t`Preparing the report…`
        : undefined;
  const openButton = (
    <Button
      aria-disabled={issueUnavailable ? true : undefined}
      aria-description={issueUnavailable}
      className={cn('h-8 flex-1', issueUnavailable && 'cursor-not-allowed opacity-50')}
      onClick={issueUnavailable ? undefined : openIssue}
      size="sm"
      type="button"
    >
      <ExternalLinkIcon aria-hidden="true" />
      {t`Open issue`}
    </Button>
  );
  return (
    <>
      <MachineViewHeader onBack={onBack} title={t`Report a problem`} />
      <div className={cn(MACHINE_VIEW_BODY, 'gap-3 px-3 py-3')} data-slot="machine-report">
        <p className="truncate text-caption text-muted-foreground" data-truncation-scope="">
          {t`About ${ph({ where })}, agent ${ph({ agent: identity.agent })}`}
        </p>
        <div className="flex flex-col gap-1.5">
          <label className="text-caption font-medium text-foreground" htmlFor={titleId}>
            {t`Title`}
          </label>
          <Input
            autoFocus
            className="h-8 text-menu"
            id={titleId}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t`What went wrong, in a few words`}
            value={title}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-caption font-medium text-foreground" htmlFor={happenedId}>
            {t`What happened`}
          </label>
          <Textarea
            className="min-h-20 resize-none text-menu"
            id={happenedId}
            onChange={(event) => setHappened(event.target.value)}
            placeholder={t`What you did, what you expected and what you saw`}
            value={happened}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-caption font-medium text-foreground" htmlFor={conversationFieldId}>
            {t`About a conversation`}{' '}
            <span className="font-normal text-muted-foreground">{t`(optional)`}</span>
          </label>
          <Select
            onValueChange={(value) => {
              setConversationId(value === NO_CONVERSATION ? '' : value);
              setIncludeMessages(false);
            }}
            value={conversationId || NO_CONVERSATION}
          >
            <SelectTrigger className="h-8 w-full min-w-0 text-menu" id={conversationFieldId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="clio-scrollbar max-h-64">
              <SelectItem value={NO_CONVERSATION}>{t`No conversation`}</SelectItem>
              {(recent.data ?? []).map((session) => (
                <SelectItem key={session.id} value={session.id}>
                  <span className="block max-w-[300px] truncate">
                    {session.title.trim() || t`Untitled conversation`}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-start gap-2.5 pt-1">
            <Switch
              aria-describedby={`${includeId}-note`}
              checked={includeMessages}
              disabled={!conversationId}
              id={includeId}
              onCheckedChange={setIncludeMessages}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <label
                className={cn('text-menu text-foreground', !conversationId && 'opacity-50')}
                htmlFor={includeId}
              >
                {t`Include its messages`}
              </label>
              <p className="text-caption text-muted-foreground" id={`${includeId}-note`}>
                {includeMessages
                  ? t`What was written in it is included.`
                  : t`Off: only reply errors are included, never what was written.`}
              </p>
            </div>
          </div>
        </div>
        <p className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-caption text-muted-foreground">
          {reportFailed
            ? t`The agent's report could not be read; the issue holds only what you write.`
            : reportLoading
              ? t`Preparing the report…`
              : t`Attached: the agent's version, health checks and recent log, with passwords, keys and tokens removed.`}
        </p>
        <div className="flex gap-2">
          <Button
            className="h-8 flex-1"
            disabled={reportLoading || (!reportText && !title.trim() && !happened.trim())}
            onClick={() => void copy()}
            size="sm"
            type="button"
            variant="outline"
          >
            {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
            {copied ? t`Copied` : t`Copy report`}
          </Button>
          {issueUnavailable ? (
            <NamedTooltip label={issueUnavailable} side="top">
              {openButton}
            </NamedTooltip>
          ) : (
            openButton
          )}
        </div>
      </div>
    </>
  );
}
