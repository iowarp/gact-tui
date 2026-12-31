import { plural, t } from '@lingui/core/macro';
import { formatList, formatLocale } from '@clio/view-kit/react/locale-format';

/** The plan's section that says what will count as done, under its own heading. */
export interface PlanChecklist {
  /** The heading as the plan wrote it. */
  heading: string;
  /** Its top-level items. */
  items: number;
  /** The markdown below the heading, unchanged. */
  body: string;
  /** Where the section, heading included, sits in the markdown. */
  start: number;
  end: number;
}

/** What a plan contains, read from its markdown: steps, an acceptance checklist, a recommendation, risks. */
export interface PlanSections {
  steps: number;
  risks: number;
  hasRecommendation: boolean;
  hasRisks: boolean;
  checklist?: PlanChecklist;
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/u;
// Top-level items only; nested items sit two or more spaces in.
const ORDERED = /^ ?\d+[.)]\s+\S/u;
const BULLET = /^ ?[-*+]\s+\S/u;
const FENCE = /^\s{0,3}(```|~~~)/u;
const CHECKLIST = /\bacceptance\b|\bchecklist\b|\bdefinition of done\b|\bdone when\b/u;

export function planSections(markdown: string | undefined): PlanSections {
  const text = markdown ?? '';
  let heading = '';
  let fenced = false;
  let stepsHeading = false;
  let steps = 0;
  let numbered = 0;
  let risks = 0;
  let hasRecommendation = false;
  let hasRisks = false;
  let checklist: (PlanChecklist & { level: number; bodyStart: number }) | undefined;
  let inChecklist = false;
  let offset = 0;
  for (const raw of text.split('\n')) {
    const lineStart = offset;
    offset += raw.length + 1;
    const line = raw.replace(/\r$/u, '');
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = HEADING.exec(line);
    if (match) {
      const level = match[1]!.length;
      const written = match[2]!;
      const title = written.toLowerCase();
      if (inChecklist && checklist && level <= checklist.level) {
        inChecklist = false;
        checklist.end = lineStart;
      }
      if (inChecklist) continue;
      heading = title;
      if (!checklist && CHECKLIST.test(title)) {
        const end = Math.min(offset, text.length);
        checklist = {
          heading: written.replace(/\s*:$/u, ''),
          items: 0,
          body: '',
          start: lineStart,
          end: text.length,
          level,
          bodyStart: end,
        };
        inChecklist = true;
        continue;
      }
      if (/\brisks?\b/u.test(title)) hasRisks = true;
      else if (/\bsteps?\b/u.test(title)) stepsHeading = true;
      if (/recommend/u.test(title)) hasRecommendation = true;
      continue;
    }
    const ordered = ORDERED.test(line);
    if (!ordered && !BULLET.test(line)) continue;
    if (inChecklist && checklist) checklist.items += 1;
    else if (/\brisks?\b/u.test(heading)) risks += 1;
    else if (/\bsteps?\b/u.test(heading)) steps += 1;
    else if (ordered && !/recommend/u.test(heading)) numbered += 1;
  }
  const sections: PlanSections = {
    steps: stepsHeading ? steps : numbered,
    risks,
    hasRecommendation,
    hasRisks,
  };
  if (checklist) {
    const { level: _level, bodyStart, ...found } = checklist;
    sections.checklist = { ...found, body: text.slice(bodyStart, found.end).trim() };
  }
  return sections;
}

/** "4 steps, 6 acceptance checks, execution recommendation, 2 risks": only what the plan actually has. */
export function planOutline(
  markdown: string | undefined,
  guidance: { recommended_mode?: string; risk_notes?: string } = {},
): string {
  const sections = planSections(markdown);
  const parts = [
    sections.steps ? plural(sections.steps, { one: '# step', other: '# steps' }) : '',
    sections.checklist
      ? sections.checklist.items
        ? plural(sections.checklist.items, {
            one: '# acceptance check',
            other: '# acceptance checks',
          })
        : t({ message: 'acceptance checklist', comment: 'Plan summary item, mid-list' })
      : '',
    sections.hasRecommendation || guidance.recommended_mode
      ? t({ message: 'execution recommendation', comment: 'Plan summary item, mid-list' })
      : '',
    sections.risks
      ? plural(sections.risks, { one: '# risk', other: '# risks' })
      : sections.hasRisks || guidance.risk_notes?.trim()
        ? t({ message: 'risk notes', comment: 'Plan summary item, mid-list' })
        : '',
  ].filter(Boolean);
  const text = formatList(parts);
  return text ? text.charAt(0).toLocaleUpperCase(formatLocale()) + text.slice(1) : '';
}
