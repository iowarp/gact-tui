import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import type { LatexOutlineNode } from '@clio/core/v3';
import { cn } from '@/lib/utils';
import type { LatexOutlineRow, LatexPlace, LatexProblem } from './latex-model';
import { ListGroupLabel, ListRow } from './primitives/list-row';
import { t, ph } from '@lingui/core/macro';

function problemPlace(problem: LatexProblem, entry: string): string {
  const file = problem.file && problem.file !== entry ? problem.file : '';
  const line = problem.line ? t`line ${ph({ line: problem.line })}` : '';
  return [file, line].filter(Boolean).join(', ');
}

function activateOnKey(run: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    run();
  };
}

/** The deepest section that holds the place shown in the source. */
function currentSection(rows: readonly LatexOutlineRow[], place?: LatexPlace) {
  if (!place?.line) return undefined;
  let found: LatexOutlineRow | undefined;
  for (const row of rows) {
    const { file, start_line: start, end_line: end } = row.node;
    if (file === place.file && place.line >= start && place.line <= end) found = row;
  }
  return found;
}

/**
 * The LaTeX tab's list: its outline (sections and subsections, indented) and
 * its build problems. Picking an entry shows it in the source and the PDF.
 * `revealProblems` changes to bring the problems into view; `filtered` says a
 * search narrowed them.
 */
export function LatexListSections({
  rows,
  problems,
  entry,
  place,
  revealProblems,
  filtered = false,
  onSection,
  onProblem,
}: {
  rows: readonly LatexOutlineRow[];
  problems: readonly LatexProblem[];
  entry: string;
  place?: LatexPlace;
  revealProblems: number;
  /** A search narrows the rows: an empty part reads as no match, not as none at all. */
  filtered?: boolean;
  onSection: (node: LatexOutlineNode) => void;
  onProblem: (problem: LatexProblem) => void;
}) {
  const problemsRef = useRef<HTMLElement>(null);
  const [openLogs, setOpenLogs] = useState<ReadonlySet<number>>(() => new Set());
  useEffect(() => {
    if (revealProblems) problemsRef.current?.scrollIntoView({ block: 'start' });
  }, [revealProblems]);
  const toggleLog = (index: number) => {
    setOpenLogs((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };
  const current = currentSection(rows, place);
  return (
    <div className="flex min-w-0 flex-col p-1" data-slot="latex-list">
      <nav aria-label={t`Paper outline`}>
        {rows.length ? (
          <div role="list">
            {rows.map((row) => {
              const name = row.node.title || row.node.labels?.[0] || row.node.kind;
              return (
                <div key={`${row.number}:${row.node.file}:${row.node.start_line}`} role="listitem">
                  <ListRow
                    aria-current={row === current ? 'location' : undefined}
                    className="cursor-pointer"
                    onClick={() => onSection(row.node)}
                    onKeyDown={activateOnKey(() => onSection(row.node))}
                    role="button"
                    selected={row === current}
                    style={{ paddingLeft: 6 + row.depth * 20 }}
                    tabIndex={0}
                    title={`${row.number} ${name}`}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <p className="px-1.5 py-1.5 text-menu text-muted-foreground">
            {filtered ? t`No matching sections.` : t`No sections yet.`}
          </p>
        )}
      </nav>
      <section aria-label={t`Problems`} className="min-w-0 scroll-mt-1" ref={problemsRef}>
        <ListGroupLabel className="mt-1.5">{t`Problems`}</ListGroupLabel>
        {problems.length ? (
          <div aria-label={t`Build problems`} className="flex min-w-0 flex-col gap-0.5" role="list">
            {problems.map((problem, index) => {
              const where = problemPlace(problem, entry);
              const severity = problem.severity === 'error' ? 'Error' : 'Warning';
              const Icon = problem.severity === 'error' ? CircleAlertIcon : TriangleAlertIcon;
              const go = () => onProblem(problem);
              const logOpen = openLogs.has(index);
              return (
                // oxlint-disable-next-line react/no-array-index-key -- problems repeat their text
                <div
                  key={index}
                  className="min-w-0 rounded-sm"
                  data-slot="latex-problem-item"
                  role="listitem"
                  title={`${severity}: ${problem.detail}`}
                >
                  <div
                    aria-disabled={problem.file ? undefined : true}
                    aria-label={`${severity}: ${problem.title}${where ? `, ${where}` : ''}${problem.snippet ? `, ${problem.snippet}` : ''}`}
                    className={cn(
                      'flex min-w-0 flex-col gap-1 rounded-sm px-1.5 py-1.5 text-left transition-colors hover:bg-muted/60',
                      problem.file ? 'cursor-pointer' : 'cursor-default',
                    )}
                    onClick={problem.file ? go : undefined}
                    onKeyDown={problem.file ? activateOnKey(go) : undefined}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="flex min-w-0 items-start gap-1.5">
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          'mt-0.5 size-3.5 shrink-0',
                          problem.severity === 'error' ? 'text-destructive' : 'text-warning',
                        )}
                      />
                      <span className="min-w-0 flex-1 text-menu leading-snug text-foreground [overflow-wrap:anywhere]">
                        {problem.title}
                      </span>
                    </div>
                    {problem.snippet ? (
                      <div className="min-w-0 pl-5">
                        <code
                          className="inline-block max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-xs bg-muted/60 px-1 py-0.5 font-mono text-meta leading-snug text-foreground/85"
                          data-slot="latex-problem-snippet"
                          title={problem.snippet}
                        >
                          {problem.snippet}
                        </code>
                      </div>
                    ) : null}
                    <div className="flex min-w-0 items-center justify-between gap-1.5 pl-5">
                      {where ? (
                        <span
                          className="min-w-0 text-meta tabular-nums text-muted-foreground [overflow-wrap:anywhere]"
                          data-slot="latex-problem-place"
                        >
                          {where}
                        </span>
                      ) : (
                        <span />
                      )}
                      <button
                        aria-expanded={logOpen}
                        aria-label={logOpen ? t`Hide full log` : t`Show full log`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-xs px-1 py-0.5 text-meta text-muted-foreground hover:bg-muted hover:text-foreground"
                        data-slot="latex-problem-log-toggle"
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleLog(index);
                        }}
                        type="button"
                      >
                        {logOpen ? (
                          <ChevronDownIcon aria-hidden="true" className="size-3" />
                        ) : (
                          <ChevronRightIcon aria-hidden="true" className="size-3" />
                        )}
                        <span>{t`Log`}</span>
                      </button>
                    </div>
                  </div>
                  {logOpen ? (
                    problem.log ? (
                      <pre
                        className="mx-1.5 mb-1.5 mt-0.5 max-h-40 min-w-0 overflow-auto rounded-sm border border-border/60 bg-muted/40 px-2 py-1.5 font-mono text-[11px] leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground"
                        data-slot="latex-problem-log"
                      >
                        {problem.log}
                      </pre>
                    ) : (
                      <p
                        className="mx-1.5 mb-1.5 mt-0.5 min-w-0 rounded-sm border border-border/60 bg-muted/40 px-2 py-1.5 text-meta text-muted-foreground [overflow-wrap:anywhere]"
                        data-slot="latex-problem-log"
                      >
                        {t`No matching entry was recorded in the TeX log.`}
                      </p>
                    )
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="px-1.5 py-1.5 text-menu text-muted-foreground">
            {filtered ? t`No matching problems.` : t`No problems.`}
          </p>
        )}
      </section>
    </div>
  );
}
