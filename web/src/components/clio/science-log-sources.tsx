import { parseCallReference, type ScienceEntry, type TransformFile } from '@clio/core/v3';
import { MessageSquareTextIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useTransformRecord } from '@/hooks/use-science-log';
import { vocab } from '@/lib/brand-vocabulary';
import { formatLocale } from '@clio/view-kit/react/locale-format';
import { lineage, sourceFiles, type LineageRow, type SourceFile } from './science-log-model';
import { humanizeToolName, summarizeCallAction } from './science-log-explorer';
import { t, ph } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

/** A file a study cites, as the surface can link it: a registered artifact or a path. */
export interface ScienceFileReference {
  artifactId?: string;
  path?: string;
}

/** How the log panel reaches the calls and files a study cites. */
export interface ScienceCallLinks {
  nameOf?: (entryId: string) => string;
  /** Scroll the transcript to one recorded call, in the session that made it. */
  onViewCall?: (sessionId: string, callId: string) => void;
  /** A link to a cited file, when this surface carries it (an export's included file). */
  fileHref?: (file: ScienceFileReference) => string | undefined;
  /** Branch titles by session id, to name the session that made a call. */
  titles: ReadonlyMap<string, string>;
}

function formatTime(timestamp: string): string {
  const time = new Date(timestamp);
  if (!timestamp || Number.isNaN(time.getTime())) return timestamp;
  return new Intl.DateTimeFormat(formatLocale(), {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(time);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="min-w-0 [overflow-wrap:anywhere]">
      <span className="text-muted-foreground">{label}: </span>
      {children}
    </p>
  );
}

function ViewCall({
  session,
  callId,
  links,
}: {
  session: string;
  callId: string;
  links: ScienceCallLinks;
}) {
  if (!links.onViewCall || !session || !callId) return null;
  return (
    <Button
      aria-label={t`View call ${callId} in transcript`}
      className="h-5 px-1.5 text-caption"
      onClick={() => links.onViewCall!(session, callId)}
      size="xs"
      type="button"
      variant="ghost"
    >
      <MessageSquareTextIcon aria-hidden="true" /> {t`View in transcript`}
    </Button>
  );
}

/** A cited file: its path (linked when the surface carries it) and its hash. */
function FileLine({
  label,
  file,
  links,
}: {
  label: string;
  file: { artifactId: string; path: string; sha256: string };
  links: ScienceCallLinks;
}) {
  const name = file.path || file.artifactId || t`unnamed file`;
  const href = links.fileHref?.({
    ...(file.artifactId ? { artifactId: file.artifactId } : {}),
    ...(file.path ? { path: file.path } : {}),
  });
  return (
    <li className="min-w-0 [overflow-wrap:anywhere]">
      <span className="text-muted-foreground">{label}: </span>
      {href ? (
        <a className="font-mono underline underline-offset-2" href={href}>
          {name}
        </a>
      ) : (
        <span className="font-mono">{name}</span>
      )}
      {file.sha256 ? (
        <span className="ml-1.5 font-mono text-muted-foreground" data-hint="SHA-256">
          {/* i18n-ignore: hash algorithm name */}
          sha256 {file.sha256}
        </span>
      ) : null}
    </li>
  );
}

const DIRECTION_LABEL: Record<SourceFile['direction'], string> = {
  used: t({ message: 'Read', context: 'past tense' }),
  generated: t`Wrote`,
  script: t`Script`,
};

function transformFile(file: TransformFile) {
  return {
    artifactId: file.artifact_id,
    path: file.path || file.name || file.external_ref,
    sha256: file.sha256,
  };
}

/**
 * What a cited call ran and where, from its record: the environment tier, the
 * script's hash, and (with `files`) its input and output files with hashes.
 * Read when shown.
 */
function CallRecord({
  callId,
  files,
  links,
}: {
  callId: string;
  files: boolean;
  links: ScienceCallLinks;
}) {
  const record = useTransformRecord(callId);
  if (record.isPending) return <p role="status">{t`Reading the call's record…`}</p>;
  if (record.error)
    return (
      <p className="text-muted-foreground">
        {t`The call's record is not available: ${ph({ message: record.error.message })}`}
      </p>
    );
  const { environment, instrument } = record.data;
  const versions = [
    environment.clio_version && `${vocab.agent} ${environment.clio_version}`,
    // i18n-ignore: product name and version
    environment.python_version && `Python ${environment.python_version}`,
    environment.image_digest && t`image ${ph({ digest: environment.image_digest })}`,
  ].filter(Boolean);
  return (
    <div className="grid min-w-0 gap-0.5" data-slot="science-call-record">
      <Fact label={t`Environment`}>
        {environment.tier || t`not recorded`}
        {versions.length ? (
          <span className="text-muted-foreground"> ({versions.join(', ')})</span>
        ) : null}
      </Fact>
      <Fact label={t`Script`}>
        {instrument.script_hash ? (
          <span className="font-mono">
            {/* i18n-ignore: hash algorithm name */}
            sha256 {instrument.script_hash}
          </span>
        ) : (
          t`no script recorded`
        )}
        {instrument.cmd ? (
          <span className="font-mono">{t`, run as ${ph({ command: instrument.cmd })}`}</span>
        ) : null}
      </Fact>
      {files ? (
        <ul className="grid min-w-0 gap-0.5">
          {record.data.used.map((file, index) => (
            <FileLine
              file={transformFile(file)}
              key={`used:${index}`}
              label={t`Input`}
              links={links}
            />
          ))}
          {record.data.generated.map((file, index) => (
            <FileLine
              file={transformFile(file)}
              key={`generated:${index}`}
              label={t`Output`}
              links={links}
            />
          ))}
          {!record.data.used.length && !record.data.generated.length ? (
            <li className="text-muted-foreground">{t`No files were recorded for this call.`}</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/** One cited call of an observation: plain action summary, with raw tool/args in Technical details. */
function SourceRow({
  row,
  files,
  open,
  links,
}: {
  row: LineageRow;
  files: readonly SourceFile[];
  open: boolean;
  links: ScienceCallLinks;
}) {
  const { label, detail } = summarizeCallAction(row);
  const args = Object.keys(row.args).length ? JSON.stringify(row.args) : '';
  return (
    <li className="grid min-w-0 gap-1 border-l pl-2.5" data-slot="science-source">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-medium text-foreground">{label}</span>
        {detail ? <span className="text-muted-foreground">{detail}</span> : null}
        <ViewCall callId={row.callId} links={links} session={row.session} />
      </p>
      {row.startedAt || row.completedAt ? (
        <Fact label={t`Ran`}>
          {row.startedAt ? <time dateTime={row.startedAt}>{formatTime(row.startedAt)}</time> : null}
          {row.startedAt && row.completedAt ? ' – ' : null}
          {row.completedAt ? (
            <time dateTime={row.completedAt}>{formatTime(row.completedAt)}</time>
          ) : null}
        </Fact>
      ) : null}
      {row.session ? (
        <Fact label={t`Branch`}>{links.titles.get(row.session) || row.session}</Fact>
      ) : null}
      {files.length ? (
        <ul className="grid min-w-0 gap-0.5">
          {files.map((file, index) => (
            <FileLine
              file={file}
              key={`${file.direction}:${index}`}
              label={DIRECTION_LABEL[file.direction]}
              links={links}
            />
          ))}
        </ul>
      ) : null}
      <details className="min-w-0 text-caption">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          {t`Technical details`}
        </summary>
        <div className="mt-1 grid min-w-0 gap-0.5 border-l pl-2">
          {row.tool ? (
            <Fact label={t`Tool`}>
              <span className="font-mono">{row.tool}</span>
            </Fact>
          ) : null}
          {row.callId ? (
            <Fact label={t`Call ID`}>
              <span className="font-mono">{row.callId}</span>
            </Fact>
          ) : null}
          {args ? (
            <Fact label={t`Arguments`}>
              <code className="font-mono">{args}</code>
            </Fact>
          ) : null}
          {row.digest ? (
            <Fact label={t`Result digest`}>
              <span className="font-mono" data-hint={t`Result digest (SHA-256)`}>
                {/* i18n-ignore: hash algorithm name */}
                sha256 {row.digest}
              </span>
            </Fact>
          ) : null}
          {open && row.callId ? <CallRecord callId={row.callId} files={false} links={links} /> : null}
        </div>
      </details>
    </li>
  );
}

/**
 * An observation's sources: plain-language summary of what produced it, with
 * expandable details and Technical details for raw tool names, arguments, and hashes.
 */
export function ObservationSources({
  entry,
  links,
}: {
  entry: ScienceEntry;
  links: ScienceCallLinks;
}) {
  const [open, setOpen] = useState(false);
  const rows = lineage(entry);
  if (!rows.length) return null;
  const files = sourceFiles(entry);
  const uniqueActions = [...new Set(rows.map((row) => humanizeToolName(row.tool)))];
  return (
    <details
      className="min-w-0 text-caption"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
        {t`Produced by: ${ph({ actions: uniqueActions.join(', ') })} (${ph({ count: rows.length })})`}
      </summary>
      <ul className="mt-1.5 grid min-w-0 gap-2">
        {rows.map((row, index) => (
          <SourceRow
            files={files.filter((file) => !file.callId || file.callId === row.callId)}
            key={`${row.callId}:${index}`}
            links={links}
            open={open}
            row={row}
          />
        ))}
      </ul>
    </details>
  );
}

/**
 * The analysis call behind a claim or an Evidence entry: what it ran, its input
 * files with their hashes and its environment, followable to its turn in the
 * transcript. Collapsed by default; the record is read when opened.
 */
export function AnalysisCall({
  reference,
  session,
  links,
}: {
  reference: string;
  /** The session of the entry, for a reference that names no session. */
  session: string;
  links: ScienceCallLinks;
}) {
  const [open, setOpen] = useState(false);
  const call = parseCallReference(reference);
  if (!call.callId) return null;
  return (
    <details
      className="min-w-0 text-caption"
      data-slot="science-analysis"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
        <Trans>
          Analysis: <span className="font-mono">{call.callId}</span>
        </Trans>
      </summary>
      <div className="mt-1 grid min-w-0 gap-0.5 border-l pl-2">
        <p>
          <ViewCall callId={call.callId} links={links} session={call.session || session} />
        </p>
        {open ? <CallRecord callId={call.callId} files links={links} /> : null}
      </div>
    </details>
  );
}
