import { useMemo, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import {
  omissionKind,
  reasonLabel,
  type ArchiveOmission,
  type ArchiveOmissionKind,
} from './archive-omission-model';
import { ph, plural, t } from '@lingui/core/macro';

function omissionSubject(omission: ArchiveOmission): string {
  const page = typeof omission['page'] === 'number' ? omission['page'] : undefined;
  if (omission.document)
    return page === undefined
      ? omission.document
      : t`${ph({ document: omission.document })}, page ${ph({ page })}`;
  return (
    omission.name ??
    omission.path ??
    omission.artifact_id ??
    omission.session_id ??
    t`Unnamed record`
  );
}

const shortHash = (hash: string) => hash.slice(0, 12);

/** The recorded and current SHA-256, shortened, with the full value on hover. */
function OmissionHashes({ omission }: { omission: ArchiveOmission }) {
  if (!omission.expected_sha256 && !omission.actual_sha256) return null;
  return (
    <span className="flex flex-wrap gap-x-3 font-mono text-xs text-muted-foreground">
      {omission.expected_sha256 ? (
        <span {...hintProps(omission.expected_sha256)}>
          {t`Recorded ${ph({ hash: shortHash(omission.expected_sha256) })}`}
        </span>
      ) : null}
      {omission.actual_sha256 ? (
        <span {...hintProps(omission.actual_sha256)}>
          {t`Now ${ph({ hash: shortHash(omission.actual_sha256) })}`}
        </span>
      ) : null}
    </span>
  );
}

/** The underlying read error, verbatim. */
function OmissionError({ omission }: { omission: ArchiveOmission }) {
  if (typeof omission.error !== 'string' || !omission.error) return null;
  return (
    <span className="font-mono text-xs break-all text-muted-foreground">{omission.error}</span>
  );
}

function OmissionDetail({ omission }: { omission: ArchiveOmission }) {
  const subject = omissionSubject(omission);
  return (
    <>
      <span className="font-medium break-all text-foreground">{subject}</span>
      <span className="text-muted-foreground">{reasonLabel(omission.reason)}</span>
      {omission.path && omission.path !== subject ? (
        <span className="font-mono text-xs break-all text-muted-foreground">{omission.path}</span>
      ) : null}
      <OmissionHashes omission={omission} />
      <OmissionError omission={omission} />
    </>
  );
}

function kindTitle(kind: ArchiveOmissionKind, count: number): string {
  switch (kind) {
    case 'changed':
      return plural(count, {
        one: 'Changed since recorded (# file)',
        other: 'Changed since recorded (# files)',
      });
    case 'unavailable':
      return plural(count, { one: 'Unavailable (# item)', other: 'Unavailable (# items)' });
    case 'left-out':
      return plural(count, { one: 'Left out (# item)', other: 'Left out (# items)' });
  }
}

function kindDescription(kind: ArchiveOmissionKind): string {
  switch (kind) {
    case 'changed':
      return t`These files no longer match the version this session recorded. The archive leaves them out instead of including different contents.`;
    case 'unavailable':
      return t`The recorded versions could not be found or read when this archive was made.`;
    case 'left-out':
      return t`The export's scope or options did not include these.`;
  }
}

/** Says, where a file or artifact is missing from the archive, why. */
export function ArchiveOmissionNotice({ omission }: { omission: ArchiveOmission }) {
  const kind = omissionKind(omission.reason);
  return (
    <div
      className="flex flex-col gap-1 rounded-lg border border-border bg-muted/40 p-3 text-sm"
      data-omission-kind={kind}
      data-slot="archive-omission-notice"
      role="note"
    >
      <span className="font-medium text-foreground">
        {kind === 'changed'
          ? t`Not in this archive: changed since recorded`
          : kind === 'unavailable'
            ? t`Not in this archive: recorded version unavailable`
            : t`Not in this archive: left out of the export`}
      </span>
      <span className="text-muted-foreground">{reasonLabel(omission.reason)}</span>
      <OmissionHashes omission={omission} />
      <OmissionError omission={omission} />
    </div>
  );
}

const OMISSION_PAGE_SIZE = 25;

function OmissionGroup({
  kind,
  items,
}: {
  kind: ArchiveOmissionKind;
  items: readonly ArchiveOmission[];
}) {
  const [visible, setVisible] = useState(OMISSION_PAGE_SIZE);
  return (
    <section className="space-y-2" data-omission-kind={kind}>
      <h4 className="text-base font-semibold">{kindTitle(kind, items.length)}</h4>
      <p className="text-sm text-muted-foreground">{kindDescription(kind)}</p>
      <ul className="space-y-2">
        {items.slice(0, visible).map((omission, index) => (
          <li
            className="flex flex-col gap-0.5 rounded-lg border p-3 text-sm"
            key={`${omission.reason ?? ''}:${omission.artifact_id ?? omission.path ?? index}:${index}`}
          >
            <OmissionDetail omission={omission} />
          </li>
        ))}
      </ul>
      {visible < items.length ? (
        <Button
          size="sm"
          type="button"
          variant="outline"
          onClick={() => setVisible((count) => count + OMISSION_PAGE_SIZE)}
        >
          {t`Show more (${ph({ remaining: items.length - visible })} remaining)`}
        </Button>
      ) : null}
    </section>
  );
}

const KIND_ORDER: readonly ArchiveOmissionKind[] = ['changed', 'unavailable', 'left-out'];

/** What the archive does not contain, grouped by why, in plain words. */
export function ArchiveOmissionsSection({ omissions }: { omissions: readonly ArchiveOmission[] }) {
  const groups = useMemo(() => {
    const byKind = new Map<ArchiveOmissionKind, ArchiveOmission[]>();
    for (const omission of omissions) {
      const kind = omissionKind(omission.reason);
      byKind.set(kind, [...(byKind.get(kind) ?? []), omission]);
    }
    return KIND_ORDER.flatMap((kind) => {
      const items = byKind.get(kind);
      return items?.length ? [{ kind, items }] : [];
    });
  }, [omissions]);
  if (!groups.length) return null;
  return (
    <section className="space-y-4" data-slot="archive-omissions">
      <h3 className="text-lg font-semibold">{t`Not in this archive`}</h3>
      {groups.map((group) => (
        <OmissionGroup items={group.items} key={group.kind} kind={group.kind} />
      ))}
    </section>
  );
}
