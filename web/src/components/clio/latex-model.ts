import { CodeXmlIcon, Columns2Icon, EyeIcon } from 'lucide-react';
import type { LatexOutlineNode, LatexReport } from '@clio/core/v3';
import { LATEX_WARNING_KINDS, latexKindLabel } from '@/lib/latex-diagnostics';
import type { FileMode } from './file-mode-controls';
import { t } from '@lingui/core/macro';

/** A place in the paper's sources: a file and, when known, its line. */
export interface LatexPlace {
  file: string;
  line?: number;
}

/** One build problem: a failing or warning diagnostic, or a venue check that did not pass. */
export interface LatexProblem {
  severity: 'error' | 'warning';
  /** What happened, as the list shows it. */
  title: string;
  /** The longer explanation, on hover. */
  detail: string;
  /** Offending token or source excerpt (e.g. \undefinedcontrolseq). */
  snippet?: string;
  /** Full TeX log entry for one-click disclosure. */
  log?: string;
  file: string;
  line?: number;
}

/** A sectioning entry of the outline, numbered as the paper numbers it. */
export interface LatexOutlineRow {
  node: LatexOutlineNode;
  number: string;
  depth: number;
}

const SECTIONING = new Set([
  'part',
  'chapter',
  'section',
  'subsection',
  'subsubsection',
  'paragraph',
  'subparagraph',
]);

/** The outline's sections and subsections, depth-first, numbered "2", "2.1", … */
export function latexOutlineRows(nodes: readonly LatexOutlineNode[]): LatexOutlineRow[] {
  const rows: LatexOutlineRow[] = [];
  const visit = (list: readonly LatexOutlineNode[] | undefined, prefix: string, depth: number) => {
    let index = 0;
    for (const node of list ?? []) {
      if (!SECTIONING.has(node.kind)) continue;
      index += 1;
      const number = prefix ? `${prefix}.${index}` : String(index);
      rows.push({ node, number, depth });
      visit(node.children, number, depth + 1);
    }
  };
  visit(nodes, '', 0);
  return rows;
}

/** A message without its trailing ", line N": the row shows the line as its own fact. */
function withoutLine(message: string, line: number | undefined): string {
  if (!line) return message;
  return message.replace(new RegExp(`[,;]?\\s*(?:(?:on|at)\\s+)?line\\s+${line}\\.?$`, 'iu'), '');
}

/** Extracts the offending command or token from TeX's l.N break point (or source fallback). */
function problemSnippet(
  rawLog: string | undefined,
  texts: Record<string, string>,
  file: string,
  line: number | undefined,
  detailKey?: string,
): string | undefined {
  if (rawLog) {
    // TeX's l.<N> line breaks immediately after the offending token.
    const lineMatch = /^l\.\d+\s+(.+)$/mu.exec(rawLog);
    const context = lineMatch?.[1]?.trim();
    if (context) {
      const cmdMatch = /(\\[a-zA-Z@]+(?:\{[^{}]*\})?)\s*$/u.exec(context);
      if (cmdMatch?.[1]) return cmdMatch[1];
      if (context.length <= 40) return context;
      const tailMatch = /(\S+)\s*$/u.exec(context);
      return tailMatch?.[1] ?? context;
    }
  }
  if (file && line && line > 0) {
    const source = texts[file];
    if (source !== undefined) {
      const sourceLine = source.split('\n')[line - 1]?.trim();
      if (sourceLine) {
        if (detailKey) {
          const escaped = detailKey.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
          const keyMatch = new RegExp(`\\\\[a-zA-Z@]+\\*?\\{[^}]*${escaped}[^}]*\\}`, 'u').exec(
            sourceLine,
          );
          if (keyMatch?.[0]) return keyMatch[0];
        }
        const cmdMatch = /(\\[a-zA-Z@]+(?:\{[^{}]*\})?)\s*$/u.exec(sourceLine);
        if (cmdMatch?.[1]) return cmdMatch[1];
        if (sourceLine.length <= 40) return sourceLine;
      }
    }
  }
  return detailKey || undefined;
}

/** The build's problems: failing diagnostics and failed checks are errors, the rest warnings. */
export function latexProblems(report: LatexReport): LatexProblem[] {
  const build = report.build;
  const problems: LatexProblem[] = [
    ...build.diagnostics.map((item): LatexProblem => {
      const message = withoutLine(item.message, item.line);
      const line = item.line || undefined;
      const rawLog = item.log_entry?.trim() || undefined;
      return {
        severity: LATEX_WARNING_KINDS.has(item.kind) ? 'warning' : 'error',
        title: message || latexKindLabel(item.kind),
        detail: `${latexKindLabel(item.kind)}: ${message}`,
        snippet: problemSnippet(rawLog, report.texts, item.file, line, item.detail?.trim() || undefined),
        log: rawLog,
        file: item.file,
        line,
      };
    }),
    ...(build.venue?.checks ?? [])
      .filter((check) => check.status !== 'passed')
      .map(
        (check): LatexProblem => ({
          severity: check.status === 'failed' ? 'error' : 'warning',
          title: check.rule,
          detail: check.message || check.rule,
          snippet: problemSnippet(undefined, report.texts, check.file, check.line || undefined),
          log: check.message || undefined,
          file: check.file,
          line: check.line || undefined,
        }),
      ),
  ];
  if (problems.length === 0 && build.status === 'failed' && build.error?.trim()) {
    const error = build.error.trim();
    problems.push({
      severity: 'error',
      title: error,
      detail: error,
      log: error,
      file: '',
    });
  }
  return problems;
}

/** What the LaTeX tab shows: the PDF (Render), the .tex (Source), or both side by side. */
export type LatexView = 'pdf' | 'source' | 'both';

const RENDER: FileMode = { value: 'pdf', label: t`Render`, title: t`Render (PDF)`, icon: EyeIcon };
const SOURCE: FileMode = {
  value: 'source',
  label: t`Source`,
  title: t`Source (.tex)`,
  icon: CodeXmlIcon,
  shortcut: 'render-source',
};
const BOTH: FileMode = {
  value: 'both',
  label: t`Side by side`,
  title: t`Source and PDF side by side`,
  icon: Columns2Icon,
};

/** The modes; side by side only where both panes fit. */
export function latexModes(wide: boolean): FileMode[] {
  return wide ? [RENDER, SOURCE, BOTH] : [RENDER, SOURCE];
}

/** What the tab opens on before a choice: the PDF once there is one, else the source. */
export function latexDefaultView(hasPdf: boolean): LatexView {
  return hasPdf ? 'pdf' : 'source';
}

/** The paper's own crumbs: its folders, or "paper" for one at the root, then its file. */
export function latexCrumbs(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  return parts.length > 1 ? parts : ['paper', ...parts];
}

/** "built 2m ago": when the shown build finished ("failed 2m ago" when it stopped). */
export function builtAgo(at: number, now: number, outcome: 'built' | 'failed' = 'built'): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (outcome === 'failed') {
    if (minutes < 1) return t`failed just now`;
    if (minutes < 60) return t`failed ${minutes}m ago`;
    return hours < 48 ? t`failed ${hours}h ago` : t`failed ${days}d ago`;
  }
  if (minutes < 1) return t`built just now`;
  if (minutes < 60) return t`built ${minutes}m ago`;
  return hours < 48 ? t`built ${hours}h ago` : t`built ${days}d ago`;
}
