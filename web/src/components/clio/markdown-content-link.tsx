import { useContext, useMemo, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import type { ExtraProps } from 'streamdown';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { useScienceLog } from '@/hooks/use-science-log';
import {
  CONTENT_REFERENCE_PATH,
  isMarkdownContentReference,
  parseMarkdownContentReference,
} from '@/lib/markdown-content-reference';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { cn } from '@clio/view-kit/react/cn';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings, useHasConnection } from '@/providers/connection-provider';
import { PresentationNavigation } from './presentation-navigation';
import { buildStudyView } from './science-study-view';
import { ScopedDocumentNavigation, SCOPED_DOCUMENT_LINK } from './scoped-document-navigation';
import { SourceCitation } from './source-citation';
import { messageSearchHash } from '@/lib/search-matches';
import { t, ph } from '@lingui/core/macro';

type ContentLinkProps = ComponentProps<'a'> & ExtraProps & { presentation?: 'citation' | 'source' };

const RAW_ENTRY_ID = /^(?:e|entry)_[0-9a-z_-]+$/iu;

function ScienceEntryCitationChip({
  entryId,
  studyId,
  rawText,
  children,
  className,
  onOpen,
  sessionId,
}: {
  entryId: string;
  studyId?: string;
  rawText?: string;
  children: ReactNode;
  className?: string;
  onOpen?: (entryId: string, studyId?: string) => void;
  sessionId?: string;
}) {
  const hasConnection = useHasConnection();
  const log = useScienceLog(sessionId ?? '', hasConnection && Boolean(sessionId));
  const studyView = useMemo(
    () => (log.data?.in_study ? buildStudyView(log.data) : undefined),
    [log.data],
  );
  const trimmed = rawText?.trim() ?? '';
  const looksRaw = !trimmed || RAW_ENTRY_ID.test(trimmed);
  const resolvedName = studyView?.nameOf(entryId);
  const safeName = resolvedName && !RAW_ENTRY_ID.test(resolvedName) ? resolvedName : undefined;
  const display = looksRaw ? (safeName ?? t`Study entry`) : children;
  const chipClass = cn(
    'inline-flex items-center gap-1 rounded border border-border bg-muted/60 px-1.5 py-0.5 align-baseline text-caption font-medium text-muted-foreground transition-colors',
    onOpen &&
      'cursor-pointer hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
    className,
  );
  if (!onOpen) {
    return (
      <span
        aria-disabled="true"
        className={chipClass}
        data-hint={t`Science log unavailable in this view`}
        data-science-entry-chip=""
      >
        {display}
      </span>
    );
  }
  return (
    <button
      className={chipClass}
      data-hint={safeName ?? t`Open in science log`}
      data-science-entry-chip=""
      onClick={() => onOpen(entryId, studyId)}
      type="button"
    >
      {display}
    </button>
  );
}

function ConnectedMemorySourceLink({
  from,
  to,
  ...props
}: ComponentProps<typeof Link> & { from: string }) {
  const { settings } = useConnectionSettings();
  return (
    <Link
      {...props}
      state={{ from, endpoint: settings.endpoint, scope: connectionScope(settings) }}
      to={to}
    />
  );
}

function MemorySourceLink({ to, ...props }: ComponentProps<typeof Link>) {
  const location = useLocation();
  const hasConnection = useHasConnection();
  return hasConnection ? (
    <ConnectedMemorySourceLink from={location.pathname} to={to} {...props} />
  ) : (
    <Link {...props} to={to} />
  );
}

function decoded(uri: string): string {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

/** Open explicit source citations in the same workbench as tool-result file links. */
export function MarkdownContentLink({
  href,
  className,
  children,
  node: _node,
  presentation = 'citation',
  title: linkTitle,
  ...rest
}: ContentLinkProps) {
  // A markdown link title (`[text](url "title")`) is the shared hover hint, not a native one.
  const props = { ...rest, ...hintProps(linkTitle) };
  const navigation = useContext(PresentationNavigation);
  const bundle = useContext(ScopedDocumentNavigation);
  const inRouter = useInRouterContext();
  const style = cn(
    presentation === 'citation' && 'wrap-anywhere font-medium text-link no-underline',
    className,
  );
  const parts = Array.isArray(children) ? children : [children];
  const text = parts.every((part) => typeof part === 'string' || typeof part === 'number')
    ? parts.join('')
    : undefined;
  const numbered = text !== undefined && /^\d+$/u.test(text);
  const label = numbered ? undefined : text;
  const linkText = numbered ? `[${text}]` : children;
  const cite = (link: ReactElement<ComponentProps<'a'>>, title: string, detail: string) =>
    presentation === 'source' ? (
      link
    ) : (
      <SourceCitation href={href ?? ''} title={title} detail={detail}>
        {link}
      </SourceCitation>
    );
  if (!href) return <a {...props}>{children}</a>;
  if (href.startsWith(SCOPED_DOCUMENT_LINK)) {
    const path = decoded(href.slice(SCOPED_DOCUMENT_LINK.length));
    return bundle?.files.includes(path) ? (
      <a
        {...props}
        className={style}
        href="#"
        target={undefined}
        onClick={(event) => {
          event.preventDefault();
          bundle.open(path);
        }}
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    );
  }
  const uri = href.startsWith(CONTENT_REFERENCE_PATH)
    ? decoded(href.slice(CONTENT_REFERENCE_PATH.length))
    : isMarkdownContentReference(href)
      ? href
      : undefined;
  if (uri === undefined) {
    if (href.startsWith('#')) {
      return (
        <a {...props} className={style} href={href} target={undefined}>
          {children}
        </a>
      );
    }
    if (/^\/workspaces\/[^/?#]+\/sessions\/[^/?#]+(?:#message-[^/?#]+)?$/u.test(href)) {
      return inRouter ? (
        cite(
          <Link {...props} className={style} to={href} target={undefined}>
            {linkText}
          </Link>,
          label ?? t`Conversation`,
          href,
        )
      ) : (
        <span
          aria-disabled="true"
          className={className}
          data-hint={presentation === 'source' ? undefined : t`Conversation navigation unavailable`}
        >
          {children}
        </span>
      );
    }
    // A web link opens like every link (`openLink`): in the conversation's Browser, so
    // the agent can see the page the person is reading; Shift, Ctrl or Cmd opens a new tab.
    const external = (
      <ExternalLink
        {...props}
        className={style}
        href={href}
        suppressTitle={presentation === 'source'}
      >
        {linkText}
      </ExternalLink>
    );
    if (!/^https?:\/\//iu.test(href)) return external;
    let host: string;
    try {
      host = new URL(href).hostname;
    } catch {
      return external;
    }
    return cite(external, label ?? host, href);
  }
  const reference = parseMarkdownContentReference(uri);
  if (reference?.kind === 'science-entry') {
    return (
      <ScienceEntryCitationChip
        className={className}
        entryId={reference.entryId}
        onOpen={navigation?.onOpenScienceEntry}
        rawText={text}
        sessionId={navigation?.sessionId}
        studyId={reference.studyId}
      >
        {children}
      </ScienceEntryCitationChip>
    );
  }
  let open: (() => void) | undefined;
  let title = label ?? t`Source`;
  let detail = '';
  if (
    reference?.kind === 'file' &&
    (navigation?.onOpenFileReference ||
      (!reference.workspaceId &&
        !reference.line &&
        !reference.find &&
        !reference.locator &&
        navigation?.onOpenFile))
  ) {
    open = () =>
      navigation.onOpenFileReference
        ? navigation.onOpenFileReference(reference.path, {
            workspaceId: reference.workspaceId,
            line: reference.line,
            find: reference.find,
            locator: reference.locator,
          })
        : navigation.onOpenFile?.(reference.path);
    title = label ?? reference.path.split(/[\\/]/u).at(-1) ?? t`Workspace file`;
    detail = reference.locator ? `${reference.path} › ${reference.locator}` : reference.path;
  } else if (reference?.kind === 'artifact' && navigation?.onOpenArtifact) {
    const artifacts = Object.values(navigation.artifacts);
    const exact = artifacts.find(
      (item) =>
        item.uri === reference.uri ||
        reference.uri === `artifact://${item.id}` ||
        reference.uri === `artifact:${item.id}`,
    );
    const matches = artifacts.filter((item) => decoded(item.uri) === decoded(reference.uri));
    const artifact = exact ?? (matches.length === 1 ? matches[0] : undefined);
    if (artifact) {
      open = () => navigation.onOpenArtifact?.(artifact);
      title = artifact.name;
      detail = t`Saved artifact, version ${ph({ version: artifact.version ?? '' })}`;
    }
  } else if (reference?.kind === 'resource' && navigation?.onOpenResource) {
    const resource = navigation.resources?.[reference.id];
    if (resource && (!reference.workspaceId || resource.workspace_id === reference.workspaceId)) {
      open = () => navigation.onOpenResource?.(resource);
      title = resource.name;
      detail = t`Registered workspace resource`;
    }
  } else if (reference?.kind === 'memory' && inRouter) {
    const params = new URLSearchParams(
      reference.fact ? { doc: reference.name, fact: reference.fact } : { doc: reference.name },
    );
    const route = `/settings/memory?${params}`;
    return cite(
      <MemorySourceLink {...props} className={style} to={route} target={undefined}>
        {linkText}
      </MemorySourceLink>,
      label ?? t`Memory`,
      t`Open in memory`,
    );
  } else if (reference?.kind === 'session' && inRouter) {
    const route =
      `/workspaces/${encodeURIComponent(reference.workspaceId)}/sessions/${encodeURIComponent(reference.sessionId)}` +
      (reference.messageId
        ? messageSearchHash(reference.messageId, reference.partId, reference.find)
        : '');
    return cite(
      <Link {...props} className={style} to={route} target={undefined}>
        {linkText}
      </Link>,
      label ?? t`Conversation`,
      reference.messageId ? t`Referenced conversation message` : t`Conversation`,
    );
  }
  if (!open) {
    return (
      <span
        aria-disabled="true"
        className={className}
        data-hint={presentation === 'source' ? undefined : t`Source unavailable in this conversation`}
      >
        {children}
      </span>
    );
  }
  return cite(
    <a
      {...props}
      className={style}
      href={uri}
      target={undefined}
      onClick={(event) => {
        event.preventDefault();
        open();
      }}
      data-hint={
        presentation === 'source' ? undefined : reference?.kind === 'file' ? reference.path : undefined
      }
    >
      {linkText}
    </a>,
    title,
    detail,
  );
}
