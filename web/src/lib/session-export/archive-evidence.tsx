import { useMemo, useState } from 'react';
import { GroundedMessageResponse } from '@/components/clio/grounded-message-response';
import { Button } from '@clio/view-kit/react/button';
import { archiveOmissions } from './archive-omission-model';
import { ArchiveOmissionsSection } from './archive-omissions';
import { RecordedValue, SavedOutputText, type RecordedTool } from './archive-timeline';
import type {
  ArchivePieceStore,
  ArchiveRawSessionMeta,
  ArchiveSessionPieceEntry,
  ArchiveSpilledOutputPiece,
} from './archive-pieces';
import { plural, t } from '@lingui/core/macro';

/** Format only when expanded, so large traces do not crowd or stall the review. */
export function ExactRecord({ value, label }: { value: unknown; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">{label}</summary>
      {open && (
        <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-4 text-xs">
          {JSON.stringify(value, null, 2)}
        </pre>
      )}
    </details>
  );
}

function exactRecordLabel(record: RecordedTool): string {
  const tool = record.tool ?? t`Historical tool`;
  const status = record.status ?? t`recorded`;
  return t`${tool} (${status}): show exact record`;
}

function formatByteCount(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface SpilledOutputListing {
  source_path: string;
  bytes: number;
}

function SpilledOutputRow({
  entry,
  store,
}: {
  entry: SpilledOutputListing;
  store: ArchivePieceStore;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  const loadOutput = async () => {
    if (text !== undefined || loading) return;
    setLoading(true);
    setError(undefined);
    try {
      const loaded = await store.loadSpilledOutput(entry.source_path);
      setText(loaded ?? '');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  };

  return (
    <article className="rounded-xl border p-3">
      <details
        onToggle={(event) => {
          const isOpen = event.currentTarget.open;
          setOpen(isOpen);
          if (isOpen) void loadOutput();
        }}
      >
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-medium">
          <span className="break-all font-mono text-xs">{entry.source_path}</span>
          <span className="text-xs text-muted-foreground">{formatByteCount(entry.bytes)}</span>
        </summary>
        {open && (
          <div className="mt-3">
            {loading && <p className="text-xs text-muted-foreground">{t`Loading saved output…`}</p>}
            {error && (
              <div className="flex items-center gap-2 text-xs text-destructive">
                <span>{t`Could not load saved output: ${error}`}</span>
                <Button size="sm" type="button" variant="outline" onClick={() => void loadOutput()}>
                  {t`Retry`}
                </Button>
              </div>
            )}
            {text !== undefined && !loading && <SavedOutputText text={text} />}
          </div>
        )}
      </details>
    </article>
  );
}

function SessionEvidenceCard({
  entry,
  store,
}: {
  entry: ArchiveSessionPieceEntry;
  store: ArchivePieceStore;
}) {
  const [open, setOpen] = useState(false);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [meta, setMeta] = useState<ArchiveRawSessionMeta | undefined>();
  const [metaError, setMetaError] = useState<string | undefined>();

  const [toolRecords, setToolRecords] = useState<RecordedTool[]>([]);
  const [toolBucketsLoaded, setToolBucketsLoaded] = useState(0);
  const [loadingTools, setLoadingTools] = useState(false);

  const [events, setEvents] = useState<Record<string, unknown>[]>([]);
  const [eventBucketsLoaded, setEventBucketsLoaded] = useState(0);
  const [loadingEvents, setLoadingEvents] = useState(false);

  const totalToolBuckets = meta?.tool_record_pieces.length ?? 0;
  const totalEventBuckets = meta?.semantic_event_pieces.length ?? 0;

  const loadMeta = async () => {
    if (meta || loadingMeta) return;
    setLoadingMeta(true);
    setMetaError(undefined);
    try {
      const loaded = await store.loadRawSessionMeta(entry.session.id);
      setMeta(loaded);
    } catch (caught) {
      setMetaError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoadingMeta(false);
    }
  };

  const loadNextToolBucket = async () => {
    if (!meta || loadingTools || toolBucketsLoaded >= totalToolBuckets) return;
    const pieceId = meta.tool_record_pieces[toolBucketsLoaded];
    if (!pieceId) return;
    setLoadingTools(true);
    try {
      const batch = await store.loadRawToolBucket(pieceId);
      setToolRecords((current) => [...current, ...batch]);
      setToolBucketsLoaded((count) => count + 1);
    } finally {
      setLoadingTools(false);
    }
  };

  const loadNextEventBucket = async () => {
    if (!meta || loadingEvents || eventBucketsLoaded >= totalEventBuckets) return;
    const pieceId = meta.semantic_event_pieces[eventBucketsLoaded];
    if (!pieceId) return;
    setLoadingEvents(true);
    try {
      const batch = await store.loadSemanticEventBucket(pieceId);
      setEvents((current) => [...current, ...batch]);
      setEventBucketsLoaded((count) => count + 1);
    } finally {
      setLoadingEvents(false);
    }
  };

  const messageLabel = plural(entry.counts.messages, { one: '# message', other: '# messages' });
  const toolLabel = plural(entry.counts.tool_records, {
    one: '# tool call',
    other: '# tool calls',
  });
  const eventLabel = plural(entry.counts.semantic_events, { one: '# event', other: '# events' });

  return (
    <section className="rounded-xl border p-4">
      <details
        onToggle={(event) => {
          const isOpen = event.currentTarget.open;
          setOpen(isOpen);
          if (isOpen) void loadMeta();
        }}
      >
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-semibold">
          <span>{entry.session.title || entry.session.id}</span>
          <span className="text-xs font-normal text-muted-foreground">
            {t`${messageLabel}, ${toolLabel}, ${eventLabel}`}
          </span>
        </summary>
        {open && (
          <div className="mt-4 space-y-5">
            {loadingMeta && (
              <p className="text-sm text-muted-foreground">{t`Loading session evidence…`}</p>
            )}
            {metaError && (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <span>{t`Could not load session evidence: ${metaError}`}</span>
                <Button size="sm" type="button" variant="outline" onClick={() => void loadMeta()}>
                  {t`Retry`}
                </Button>
              </div>
            )}
            {meta && (
              <>
                <div className="space-y-3">
                  <h4 className="text-base font-semibold">{t`Loaded skill instructions`}</h4>
                  {meta.loaded_skills.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {t`No loaded skills recorded in this session.`}
                    </p>
                  ) : (
                    meta.loaded_skills.map((skill, index) => (
                      <article key={skill.event_id ?? index} className="rounded-lg border p-3">
                        <h5 className="mb-1 text-sm font-semibold">
                          {skill.skill_id || t`Loaded skill`}
                        </h5>
                        <details>
                          <summary className="cursor-pointer text-xs">
                            {t`Show loaded skill instructions`}
                          </summary>
                          <div className="mt-3 max-h-96 overflow-auto">
                            <GroundedMessageResponse
                              components={{ a: ({ children }) => <span>{children}</span> }}
                            >
                              {skill.content ?? t`The original body was not recorded.`}
                            </GroundedMessageResponse>
                          </div>
                        </details>
                      </article>
                    ))
                  )}
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-base font-semibold">{t`Exact tool records`}</h4>
                    {totalToolBuckets > 0 && toolBucketsLoaded < totalToolBuckets && (
                      <Button
                        disabled={loadingTools}
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => void loadNextToolBucket()}
                      >
                        {loadingTools
                          ? t`Loading tool records…`
                          : toolBucketsLoaded === 0
                            ? t`Load exact tool records (${entry.counts.tool_records})`
                            : t`Load next batch (${toolBucketsLoaded}/${totalToolBuckets})`}
                      </Button>
                    )}
                  </div>
                  {toolRecords.length === 0 && totalToolBuckets === 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t`No exact tool records stored for this session.`}
                    </p>
                  )}
                  {toolRecords.map((tool, index) => (
                    <article
                      key={tool.call_id || `tool-${index}`}
                      className="rounded-lg border p-3"
                    >
                      <ExactRecord value={tool} label={exactRecordLabel(tool)} />
                    </article>
                  ))}
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-base font-semibold">{t`Raw session events`}</h4>
                    {totalEventBuckets > 0 && eventBucketsLoaded < totalEventBuckets && (
                      <Button
                        disabled={loadingEvents}
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => void loadNextEventBucket()}
                      >
                        {loadingEvents
                          ? t`Loading events…`
                          : eventBucketsLoaded === 0
                            ? t`Load raw events (${entry.counts.semantic_events})`
                            : t`Load next batch (${eventBucketsLoaded}/${totalEventBuckets})`}
                      </Button>
                    )}
                  </div>
                  {events.length > 0 && (
                    <ExactRecord
                      value={events}
                      label={t`Show loaded raw events (${events.length})`}
                    />
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="text-base font-semibold">{t`Recording coverage`}</h4>
                  <RecordedValue value={meta.recording} />
                </div>
              </>
            )}
          </div>
        )}
      </details>
    </section>
  );
}

const SESSION_PAGE_SIZE = 25;
const SPILLED_PAGE_SIZE = 25;

/** Keep recorded skill bodies, spilled outputs and exact records lazily readable inside the HTML. */
export function ArchiveEvidence({
  store,
  orderedSessions,
  omissions,
}: {
  store: ArchivePieceStore;
  orderedSessions: readonly ArchiveSessionPieceEntry[];
  omissions: unknown;
}) {
  const [visibleSessions, setVisibleSessions] = useState(SESSION_PAGE_SIZE);
  const [visibleSpilled, setVisibleSpilled] = useState(SPILLED_PAGE_SIZE);
  const spilledOutputs = useMemo<SpilledOutputListing[]>(() => {
    const entries: SpilledOutputListing[] = [];
    const seen = new Set<string>();
    for (const [source_path, piece] of Object.entries<ArchiveSpilledOutputPiece>(
      store.index.spilled_output_pieces ?? {},
    )) {
      seen.add(source_path);
      entries.push({ source_path, bytes: piece.bytes });
    }
    for (const item of store.index.manifest.tool_output_files ?? []) {
      if (seen.has(item.source_path)) continue;
      if (!store.hasSpilledOutput(item.source_path)) continue;
      seen.add(item.source_path);
      entries.push({ source_path: item.source_path, bytes: item.bytes });
    }
    return entries;
  }, [store]);

  const shownSessions = orderedSessions.slice(0, visibleSessions);
  const shownSpilled = spilledOutputs.slice(0, visibleSpilled);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-2xl font-semibold">{t`Evidence & skills`}</h2>
        <p className="text-sm text-muted-foreground">
          {t`These instructions and records were saved during this session. Expand a session or saved output to decode it on demand.`}
        </p>
      </div>

      <div className="space-y-3">
        {shownSessions.map((entry) => (
          <SessionEvidenceCard key={entry.session.id} entry={entry} store={store} />
        ))}
        {visibleSessions < orderedSessions.length && (
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={() => setVisibleSessions((count) => count + SESSION_PAGE_SIZE)}
          >
            {t`Show more sessions (${orderedSessions.length - visibleSessions} remaining)`}
          </Button>
        )}
      </div>

      {spilledOutputs.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-lg font-semibold">
            {t`Saved tool outputs (${spilledOutputs.length})`}
          </h3>
          {shownSpilled.map((entry) => (
            <SpilledOutputRow key={entry.source_path} entry={entry} store={store} />
          ))}
          {visibleSpilled < spilledOutputs.length && (
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={() => setVisibleSpilled((count) => count + SPILLED_PAGE_SIZE)}
            >
              {t`Show more saved outputs (${spilledOutputs.length - visibleSpilled} remaining)`}
            </Button>
          )}
        </section>
      )}

      {store.legacyTranscript !== undefined && (
        <ExactRecord
          value={store.legacyTranscript}
          label={t`Show complete raw transcript and traces`}
        />
      )}
      <ArchiveOmissionsSection omissions={archiveOmissions(omissions)} />
      <ExactRecord value={omissions} label={t`Show exact records of what is not in this archive`} />
    </div>
  );
}
