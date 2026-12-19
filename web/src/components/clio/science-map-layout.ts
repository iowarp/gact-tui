import type { ScienceEntry, ScienceStop } from '@clio/core/v3';
import {
  citedIds,
  linksOf,
  type CheckTone,
  type IdeaView,
  type QuestionView,
  type StudyView,
} from './science-study-view';

/**
 * The Map's placement: cards by rank and slot, from the study's recorded links.
 *
 * One band per question in the order written. Under a question, one column per idea
 * that links it; under an idea, one card per experiment side by side; under those the
 * idea's verdict; then the conflicts, and the answer at the foot of the band. Only a
 * recorded link draws a line. Sizes are estimated from the text each card holds, and
 * the cards clamp their text to the lines they were given.
 */

export const SLOT = 224;
export const CARD = 204;
export const WIDE = 428;
const MARGIN = 24;
const GAP = 32;
const LINE = 18;
const PAD = 16;

export type MapCardKind =
  | 'question'
  | 'idea'
  | 'experiment'
  | 'verdict'
  | 'reframe'
  | 'conflict'
  | 'answer'
  | 'stop';

export interface MapCard {
  key: string;
  kind: MapCardKind;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: CheckTone | 'plain';
  /** The entry the card opens, when it stands for one. */
  entry?: ScienceEntry;
  question?: QuestionView;
  idea?: IdeaView;
  stop?: ScienceStop;
  /** Lines of text granted to the card's body, for clamping. */
  lines: number;
  createdAt: string;
}

export interface MapPath {
  d: string;
  tone: 'ink' | 'warn';
}

export interface MapLayout {
  cards: MapCard[];
  paths: MapPath[];
  width: number;
  height: number;
  /** The card the map opens on: the answer, or the most recently written card. */
  focus?: MapCard;
}

const linesFor = (text: string, perLine: number, most: number): number =>
  Math.max(1, Math.min(most, Math.ceil(text.length / perLine)));
const heightOf = (lines: number): number => PAD + LINE * lines;

/** The experiment card that holds an entry, by entry id. */
function holderOf(view: StudyView, id: string): string {
  const entry = view.byId.get(id);
  if (!entry) return '';
  if (entry.type === 'experiment') return `e:${entry.id}`;
  if (entry.type === 'observation') {
    const experiment = linksOf(entry, 'experiment')[0];
    return experiment ? `e:${experiment}` : '';
  }
  if (entry.type === 'evidence')
    return linksOf(entry, 'observation').map((o) => holderOf(view, o)).find(Boolean) ?? '';
  if (entry.type === 'hypothesis') return `h:${entry.id}`;
  if (entry.type === 'question') return `q:${entry.id}`;
  return '';
}

export interface MapScope {
  /** Keep only the cards on a path to an entry the conclusion's claims cite. */
  behindAnswer: boolean;
}

export function layoutStudyMap(view: StudyView, scope: MapScope): MapLayout {
  const cards: MapCard[] = [];
  const paths: MapPath[] = [];
  const pos = new Map<string, MapCard>();
  const add = (card: MapCard) => {
    cards.push(card);
    pos.set(card.key, card);
    return card;
  };
  const line = (d: string, tone: MapPath['tone'] = 'ink') => paths.push({ d, tone });
  const elbow = (sx: number, sy: number, tx: number, ty: number, tone: MapPath['tone'] = 'ink') =>
    line(`M ${sx} ${sy} V ${ty - 16} H ${tx} V ${ty}`, tone);

  const answered = view.questions.filter((question) => question.answer);
  const behind = scope.behindAnswer && answered.length > 0;
  const keptHolders = new Set<string>();
  if (behind)
    for (const question of answered)
      for (const id of citedIds(question.answer)) {
        const holder = holderOf(view, id);
        if (holder) keptHolders.add(holder);
      }
  const keepExperiment = (id: string) => !behind || keptHolders.has(`e:${id}`);
  const keepIdea = (idea: IdeaView) =>
    !behind ||
    keptHolders.has(`h:${idea.id}`) ||
    idea.experiments.some((experiment) => keepExperiment(experiment.id));

  let y = MARGIN;
  let previous: { x: number; y: number } | undefined;
  for (const question of view.questions) {
    if (behind && !question.answer) continue;
    const ideas = question.ideas.filter(keepIdea);
    const columns = ideas.map((idea) => {
      const experiments = idea.experiments.filter((experiment) => keepExperiment(experiment.id));
      return { idea, experiments, slots: Math.max(1, experiments.length) };
    });
    const slots = Math.max(2, columns.reduce((sum, column) => sum + column.slots, 0));
    const bandWidth = slots * SLOT - (SLOT - CARD);
    const qx = MARGIN + Math.max(0, Math.floor((bandWidth - WIDE) / 2));
    const targetLines = question.targets.length || question.setAside.length ? 2 : 0;
    const qLines = 1 + linesFor(question.statement, 56, 3) + targetLines;
    const qCard = add({
      key: `q:${question.id}`,
      kind: 'question',
      x: qx,
      y,
      w: WIDE,
      h: heightOf(qLines),
      tone: question.state === 'concluded' ? 'good' : 'plain',
      entry: question.entry,
      question,
      lines: qLines,
      createdAt: question.entry.created_at,
    });
    if (previous) elbow(previous.x, previous.y, qx + WIDE / 2, y);
    let top = y + qCard.h + GAP;

    // Stops and decisions that name a check with no outcome sit under the question.
    const columnStops = new Map<string, ScienceStop[]>();
    const questionStops: ScienceStop[] = [];
    if (!behind)
      for (const stop of question.stops) {
        const column = stopColumn(view, stop);
        if (column && columns.some((c) => c.idea.id === column))
          columnStops.set(column, [...(columnStops.get(column) ?? []), stop]);
        else questionStops.push(stop);
      }
    if (questionStops.length) {
      let sx = qx;
      for (const stop of questionStops) {
        const card = add(stopCard(stop, sx, top));
        line(`M ${qx + WIDE / 2} ${y + qCard.h} V ${top - 16} H ${card.x + CARD / 2} V ${top}`, 'warn');
        sx += SLOT;
      }
      top += heightOf(3) + GAP;
    }

    const yIdea = top + 8;
    const ideaLines = (idea: IdeaView) =>
      1 + linesFor(idea.claim, 25, 4) + (idea.arisesFrom.length ? 2 : 0);
    const ideaHeight = Math.max(heightOf(2), ...columns.map((c) => heightOf(ideaLines(c.idea))));
    const yRuns = yIdea + ideaHeight + GAP;
    const runLines = (experiment: ScienceEntry) =>
      1 + Math.max(1, view.runs.filter((run) => run.experiment === experiment.id).length);
    const runsHeight = Math.max(
      heightOf(2),
      ...columns.flatMap((c) => c.experiments.map((experiment) => heightOf(runLines(experiment)))),
    );
    const yVerdict = yRuns + runsHeight + GAP;
    const verdictLines = (idea: IdeaView) => 1 + linesFor(idea.reason || ' ', 27, 4);
    const verdictHeight = Math.max(
      heightOf(2),
      ...columns.filter((c) => c.idea.status !== 'open').map((c) => heightOf(verdictLines(c.idea))),
    );
    let bottom = columns.length ? yIdea + ideaHeight : y + qCard.h;

    let x = MARGIN;
    const centers: number[] = [];
    for (const column of columns) {
      const { idea, experiments } = column;
      const span = column.slots * SLOT - (SLOT - CARD);
      const cx = x + Math.floor(span / 2);
      centers.push(cx);
      add({
        key: `h:${idea.id}`,
        kind: 'idea',
        x: cx - CARD / 2,
        y: yIdea,
        w: CARD,
        h: ideaHeight,
        tone: 'plain',
        entry: idea.entry,
        idea,
        lines: ideaLines(idea),
        createdAt: idea.entry.created_at,
      });
      let columnBottom = yIdea + ideaHeight;
      const hasVerdict = idea.status !== 'open';
      for (const [index, experiment] of experiments.entries()) {
        const rx = x + index * SLOT;
        const own = heightOf(runLines(experiment));
        add({
          key: `e:${experiment.id}`,
          kind: 'experiment',
          x: rx,
          y: yRuns,
          w: CARD,
          h: own,
          tone: 'plain',
          entry: experiment,
          idea,
          lines: runLines(experiment),
          createdAt:
            view.runs.findLast((run) => run.experiment === experiment.id)?.entry.created_at ??
            experiment.created_at,
        });
        elbow(cx, yIdea + ideaHeight, rx + CARD / 2, yRuns);
        if (hasVerdict)
          line(`M ${rx + CARD / 2} ${yRuns + own} V ${yVerdict - 16} H ${cx} V ${yVerdict}`);
        columnBottom = Math.max(columnBottom, yRuns + own);
      }
      if (hasVerdict) {
        if (!experiments.length) elbow(cx, yIdea + ideaHeight, cx, yVerdict);
        add({
          key: `v:${idea.id}`,
          kind: 'verdict',
          x: cx - CARD / 2,
          y: yVerdict,
          w: CARD,
          h: verdictHeight,
          tone: idea.status === 'supported' ? 'good' : idea.status === 'refuted' ? 'bad' : 'plain',
          entry: idea.entry,
          idea,
          lines: verdictLines(idea),
          createdAt: text(idea.entry.status_at) || idea.entry.created_at,
        });
        columnBottom = yVerdict + verdictHeight;
      }
      let sy = (experiments.length || hasVerdict ? Math.max(columnBottom, yRuns + runsHeight) : columnBottom) + GAP;
      let from = { x: cx, y: sy - GAP };
      for (const stop of columnStops.get(idea.id) ?? []) {
        const card = add(stopCard(stop, cx - CARD / 2, sy));
        line(`M ${from.x} ${from.y} V ${sy}`, 'warn');
        from = { x: cx, y: sy + card.h };
        sy += card.h + GAP;
        columnBottom = from.y;
      }
      bottom = Math.max(bottom, columnBottom);
      x += column.slots * SLOT;
    }
    for (const cx of centers) elbow(qx + WIDE / 2, y + qCard.h, cx, yIdea);

    // Conflicts sit under the experiment cards they are between.
    let cy = bottom + GAP;
    let conflictBottom = bottom;
    for (const conflict of question.conflicts) {
      const between = [...new Set(linksOf(conflict, 'between').map((id) => holderOf(view, id)))]
        .map((key) => pos.get(key))
        .filter((card): card is MapCard => Boolean(card));
      if (behind && between.length < 2) continue;
      if (!between.length) continue;
      const mid = Math.floor(
        between.reduce((sum, card) => sum + card.x + card.w / 2, 0) / between.length,
      );
      const summary = text(conflict.fields['description']);
      const lines = 1 + linesFor(summary, 27, 3);
      const open = conflict.status === 'open';
      const taken = cards.filter(
        (card) => card.kind === 'conflict' && card.y === cy && Math.abs(card.x - (mid - CARD / 2)) < SLOT,
      ).length;
      const card = add({
        key: `c:${conflict.id}`,
        kind: 'conflict',
        x: mid - CARD / 2 + taken * SLOT,
        y: cy,
        w: CARD,
        h: heightOf(lines),
        tone: open ? 'warn' : 'plain',
        entry: conflict,
        lines,
        createdAt: conflict.created_at,
      });
      for (const [index, source] of between.entries()) {
        const sx = source.x + (index % 2 ? source.w - 6 : 6);
        line(`M ${sx} ${source.y + source.h} V ${cy - 12} H ${card.x + CARD / 2} V ${cy}`, 'warn');
      }
      conflictBottom = Math.max(conflictBottom, cy + card.h);
    }
    bottom = conflictBottom;

    if (question.reframe && !behind) {
      const reframe = question.reframe;
      const sources = [
        ...new Set(
          linksOf(reframe, 'evidence').map((id) => {
            const holder = holderOf(view, id);
            const idea = pos.get(holder)?.idea;
            return idea && pos.has(`v:${idea.id}`) ? `v:${idea.id}` : holder;
          }),
        ),
      ]
        .map((key) => pos.get(key))
        .filter((card): card is MapCard => Boolean(card));
      const rxc = sources.length
        ? Math.floor(sources.reduce((sum, card) => sum + card.x + card.w / 2, 0) / sources.length)
        : qx + WIDE / 2;
      const ry = bottom + GAP;
      const why = text(reframe.fields['rationale']);
      const lines = 1 + linesFor(why, 27, 4);
      const card = add({
        key: `r:${reframe.id}`,
        kind: 'reframe',
        x: rxc - CARD / 2,
        y: ry,
        w: CARD,
        h: heightOf(lines),
        tone: 'plain',
        entry: reframe,
        lines,
        createdAt: reframe.created_at,
      });
      for (const source of sources)
        line(`M ${source.x + source.w / 2} ${source.y + source.h} V ${ry - 16} H ${rxc} V ${ry}`);
      previous = { x: rxc, y: ry + card.h };
      y = ry + card.h + GAP + 16;
      continue;
    }

    if (question.answer) {
      const answer = question.answer;
      const cited = [...new Set(citedIds(answer).map((id) => holderOf(view, id)))]
        .map((key) => pos.get(key))
        .filter((card): card is MapCard => Boolean(card) && card?.kind === 'experiment');
      const xs = cited.map((card) => card.x).toSorted((a, b) => a - b);
      const first = xs[0];
      const last = xs.at(-1);
      const ax =
        first !== undefined && last !== undefined
          ? Math.max(MARGIN, Math.floor((first + last + CARD) / 2) - WIDE / 2)
          : qx;
      const ay = bottom + GAP + 24;
      const claims = Array.isArray(answer.fields['claims']) ? answer.fields['claims'].length : 0;
      const notChecked = Array.isArray(answer.fields['unvalidated'])
        ? answer.fields['unvalidated'].length
        : 0;
      const lines = 2 + Math.min(claims, 8) + 2 + Math.min(notChecked ? 2 : 0, 2);
      const card = add({
        key: `a:${answer.id}`,
        kind: 'answer',
        x: ax,
        y: ay,
        w: WIDE,
        h: heightOf(lines) + 12,
        tone: 'good',
        entry: answer,
        question,
        lines,
        createdAt: answer.created_at,
      });
      for (const source of cited)
        line(
          `M ${source.x} ${source.y + 26} H ${source.x - 10} V ${ay - 14} H ${ax + WIDE / 2} V ${ay}`,
        );
      bottom = ay + card.h;
    }
    previous = { x: qx + WIDE / 2, y: bottom };
    y = bottom + GAP + 24;
  }

  const width = Math.max(WIDE + 2 * MARGIN, ...cards.map((card) => card.x + card.w + MARGIN));
  const height = Math.max(0, ...cards.map((card) => card.y + card.h)) + MARGIN;
  const answers = cards.filter((card) => card.kind === 'answer');
  const focus =
    answers.at(-1) ??
    cards.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  return { cards, paths, width, height, focus };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function stopCard(stop: ScienceStop, x: number, y: number): MapCard {
  return {
    key: `s:${stop.id}`,
    kind: 'stop',
    x,
    y,
    w: CARD,
    h: heightOf(3),
    tone: 'warn',
    stop,
    lines: 3,
    createdAt: stop.at,
  };
}

/**
 * The idea column a stop or a decision sits in: the one that held the newest outcome
 * of the check it names at that moment. None when the check had no outcome yet.
 */
function stopColumn(view: StudyView, stop: ScienceStop): string {
  let newest: { at: string; idea: string } | undefined;
  for (const id of stop.checks) {
    for (const outcome of view.checks.get(id)?.outcomes ?? []) {
      if (outcome.at > stop.at) continue;
      if (!newest || outcome.at > newest.at) newest = { at: outcome.at, idea: outcome.hypothesis };
    }
  }
  return newest?.idea ?? '';
}
