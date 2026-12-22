import { quoteSafe, type SeriesParallel } from './flow-diagram-source';
import {
  atOnce,
  flowStepSubtext,
  type FlowMember,
  type FlowState,
  type FlowStep,
  type FlowTone,
  type FlowVerdict,
} from './flow-run-presentation';
import { t, ph, plural } from '@lingui/core/macro';

/**
 * A flow as a Pele `railroad-beta` grammar.
 *
 * - `sequence(...)`: steps that run one after another.
 * - `choice(...)`: steps started together (the renderer labels each such group
 *   with how many may run at once, since a railroad choice otherwise reads as
 *   either/or).
 * - `optional(...)`: a step an editor proposed that waits for approval.
 * - `oneOrMore(...)`: a step that ran more than once.
 * - a step that runs another flow is that flow's own track, inline, inside a
 *   box labelled with the step's name (`nonterminal("x")` until it starts).
 * - `terminal("x")`: an ordinary step.
 *
 * A node's label is only its name; its colour carries its state. Every drawn
 * node gets a mark in drawing order: its state, its name and state in words
 * (the tooltip and the accessible name), and what selecting it shows.
 */
export type RailroadExpr =
  | { kind: 'terminal'; label: string; mark: RailroadMark }
  | { kind: 'nonterminal'; label: string; mark: RailroadMark }
  | { kind: 'sequence'; items: RailroadExpr[] }
  /** `atOnce`: how many of the items the flow let run at once; absent for no bound. */
  | { kind: 'parallel'; items: RailroadExpr[]; atOnce?: number }
  | { kind: 'optional'; item: RailroadExpr }
  | { kind: 'repeat'; item: RailroadExpr }
  /** Another flow's track, boxed and labelled with the step that runs it. */
  | { kind: 'flow'; label: string; mark: RailroadMark; item: RailroadExpr };

export interface RailroadMark {
  tone: FlowTone;
  /** Short state word for the legend when this node's tone is shown (e.g. "open issues"). */
  stateWord?: string;
  /** The tooltip and accessible name: the step, its state, and who runs it. */
  title: string;
  /** Unique among the diagram's marks; a nested flow's nodes carry its step's id first. */
  key: string;
  /** What selecting the node shows. */
  pick: FlowPick;
  /** The arena entry the judge chose. */
  chosen?: boolean;
  /** A fork of a step, drawn beside it. */
  fork?: boolean;
  /** An original step replaced by an editor's step (drawn muted). */
  muted?: boolean;
  /** Compact secondary caption shown quietly beneath the node when space allows. */
  subtext?: string;
}

/** A node the person selected: a workflow step, a council member or arena entry, or the closing step. */
export type FlowPick =
  | { kind: 'step'; step: FlowStep }
  | { kind: 'member'; member: FlowMember }
  | { kind: 'closing'; label: string; state: FlowState; flow: string; verdict: FlowVerdict };

/** A boxed flow inside the track: its step's mark and the range `[from, to)` of its nodes. */
/** A parallel group's node range `[from, to)`, its branch count and its bound, if any. */
export interface RailroadParallel {
  from: number;
  to: number;
  count: number;
  /** How many branches may run at once, when the flow bounded it below `count`. */
  atOnce?: number;
}

/**
 * A parallel group's label: "3 in parallel", or the bound when it holds the group
 * below that ("2, one at a time", "4, up to 2 at a time"). A group started together
 * under a bound of one ran in sequence, so "in parallel" would be false.
 */
export function parallelLabel({ count, atOnce }: Pick<RailroadParallel, 'count' | 'atOnce'>) {
  if (!atOnce || atOnce >= count) return t`${count} in parallel`;
  return atOnce === 1 ? t`${count}, one at a time` : t`${count}, up to ${atOnce} at a time`;
}

export interface RailroadBox {
  label: string;
  mark: RailroadMark;
  from: number;
  to: number;
}

export interface RailroadDiagram {
  source: string;
  /** One per drawn node (terminal or nonterminal), in the order Pele draws them. */
  marks: RailroadMark[];
  /**
   * Node index ranges `[from, to)` of each parallel group with no boxed flow in it, how
   * many branches it has and how many of them may run at once, for its label.
   */
  parallels: RailroadParallel[];
  /** The flows steps run, drawn inline, each boxed with its step's name. */
  boxes: RailroadBox[];
}

/** Serialize one rule to `railroad-beta` and collect the marks in drawing order. */
export function railroadDiagram(name: string, expr: RailroadExpr): RailroadDiagram {
  const marks: RailroadMark[] = [];
  const parallels: RailroadParallel[] = [];
  const boxes: RailroadBox[] = [];
  const write = (expr: RailroadExpr): string => {
    switch (expr.kind) {
      case 'terminal':
        marks.push(expr.mark);
        return `terminal("${quoteSafe(expr.label)}")`;
      case 'nonterminal':
        marks.push(expr.mark);
        return `nonterminal("${quoteSafe(expr.label)}")`;
      case 'sequence':
        return expr.items.length === 1
          ? write(expr.items[0]!)
          : `sequence(${expr.items.map(write).join(', ')})`;
      case 'parallel': {
        if (expr.items.length === 1) return write(expr.items[0]!);
        const from = marks.length;
        const body = expr.items.map(write).join(', ');
        const activeBranches = expr.items.filter((item) => !isMutedOnly(item)).length;
        // A branch that is a boxed flow carries its own name; the fork itself shows the rest.
        // A replaced (muted) step beside its stand-in is never parallel work.
        if (!expr.items.some(boxed) && activeBranches >= 2)
          parallels.push({
            from,
            to: marks.length,
            count: activeBranches,
            ...(expr.atOnce ? { atOnce: expr.atOnce } : {}),
          });
        return `choice(${body})`;
      }
      case 'optional':
        return `optional(${write(expr.item)})`;
      case 'repeat':
        return `oneOrMore(${write(expr.item)})`;
      case 'flow': {
        const from = marks.length;
        const body = write(expr.item);
        boxes.push({ label: expr.label, mark: expr.mark, from, to: marks.length });
        return body;
      }
    }
  };
  const rule = `  ${ruleName(name)} = ${write(expr)};`;
  // A boxed flow's frame and name tab need more room between branches than Pele leaves.
  const room = boxes.length ? BOXED_CONFIG : [];
  return { source: [...room, 'railroad-beta', rule].join('\n'), marks, parallels, boxes };
}

const BOXED_CONFIG = ['---', 'config:', '  railroad:', '    verticalSeparation: 44', '---'];

function boxed(expr: RailroadExpr): boolean {
  switch (expr.kind) {
    case 'flow':
      return true;
    case 'sequence':
    case 'parallel':
      return expr.items.some(boxed);
    case 'optional':
    case 'repeat':
      return boxed(expr.item);
    default:
      return false;
  }
}

function isMutedOnly(expr: RailroadExpr): boolean {
  switch (expr.kind) {
    case 'terminal':
    case 'nonterminal':
      return Boolean(expr.mark.muted);
    case 'sequence':
    case 'parallel':
      return expr.items.length > 0 && expr.items.every(isMutedOnly);
    case 'optional':
    case 'repeat':
    case 'flow':
      return isMutedOnly(expr.item);
  }
}

/** A railroad rule name: letters, digits and underscores. */
function ruleName(id: string): string {
  const base = id.replaceAll(/[^A-Za-z0-9_]/gu, '_') || 'flow';
  return /^[A-Za-z_]/u.test(base) ? base : `f_${base}`;
}

/**
 * The workflow as one railroad expression, from its series-parallel shape. A step
 * that runs another flow is that flow's track (`subflows`, by step id) when
 * the flow has started, else a nonterminal with the step's name.
 */
export function workflowRailroadExpr(
  steps: readonly FlowStep[],
  shape: SeriesParallel,
  subflows: ReadonlyMap<string, RailroadExpr> = new Map(),
  maxConcurrency = 0,
): RailroadExpr {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const firstStepId = (part: SeriesParallel): string | undefined => {
    if (part.kind === 'step') return part.id;
    return part.items[0] ? firstStepId(part.items[0]) : undefined;
  };
  const build = (part: SeriesParallel): RailroadExpr => {
    if (part.kind === 'seq') return { kind: 'sequence', items: part.items.map(build) };
    if (part.kind === 'par') {
      // The flow's bound covers every branch; a gather's covers the calls it started.
      const limits = part.items.map((item) => {
        const id = firstStepId(item);
        return id ? byId.get(id)?.gatherLimit : undefined;
      });
      const bound = atOnce(maxConcurrency, ...limits);
      return {
        kind: 'parallel',
        items: part.items.map(build),
        ...(bound ? { atOnce: bound } : {}),
      };
    }
    const step = byId.get(part.id)!;
    const name = stepName(step);
    const status = step.status.label;
    const runs = step.targetLabel;
    const subtext = flowStepSubtext(step);
    const turnCount = step.turns && step.turns.length > 1 ? step.turns.length : 0;
    const mark: RailroadMark = {
      tone: step.status.tone,
      stateWord: step.status.word,
      title: [
        turnCount > 1
          ? t`${name}: ${status}, ${ph({ count: turnCount })} turns.`
          : step.attempts > 1
            ? t`${name}: ${status}, ${ph({ attempts: step.attempts })} attempts.`
            : t`${name}: ${status}.`,
        subtext ? `${subtext}.` : '',
        runs ? t`Runs ${runs}.` : '',
        ...forkSentences(step),
      ]
        .filter(Boolean)
        .join(' '),
      key: step.id,
      pick: { kind: 'step', step },
      ...(step.forkOf ? { fork: true } : {}),
      ...(step.muted ? { muted: true } : {}),
      ...(subtext ? { subtext } : {}),
    };
    const inner = step.kind === 'flow' ? subflows.get(step.id) : undefined;
    let node: RailroadExpr = inner
      ? { kind: 'flow', label: name, mark, item: prefixKeys(inner, `${step.id}/`) }
      : {
          kind: step.kind === 'flow' ? 'nonterminal' : 'terminal',
          label: name,
          mark,
        };
    if (step.attempts > 1 && turnCount <= 1) node = { kind: 'repeat', item: node };
    return step.kind === 'proposal' ? { kind: 'optional', item: node } : node;
  };
  return build(shape);
}

/** A step's drawn name; a fork carries its mark in words: "draft~1 · fork of draft". */
export function stepName(step: Pick<FlowStep, 'id' | 'label' | 'forkOf'>): string {
  const name = step.label ?? step.id;
  return step.forkOf ? t`${name} (fork of ${ph({ forkOf: step.forkOf })})` : name;
}

/** The tooltip's fork sentences: a fork's note, and the forks a dependent also waits on. */
function forkSentences(step: FlowStep): string[] {
  const sentences: string[] = [];
  if (step.forkOf) {
    const forkOf = step.forkOf;
    const note = step.note?.trim().replace(/[.\s]+$/u, '');
    sentences.push(note ? t`Fork of ${forkOf}: ${note}.` : t`Fork of ${forkOf}.`);
  }
  if (step.alsoWaitsOn?.length) {
    const forks = step.alsoWaitsOn.join(', ');
    sentences.push(
      plural(step.alsoWaitsOn.length, {
        one: `Also waits on the fork ${forks}.`,
        other: `Also waits on the forks ${forks}.`,
      }),
    );
  }
  return sentences;
}

function memberTerminal(member: FlowMember): RailroadExpr {
  const displayName = member.perspective?.trim() || member.label;
  return {
    kind: 'terminal',
    label: member.drawnLabel ?? displayName,
    mark: {
      tone: member.status.tone,
      title: member.chosen
        ? t`${ph({ member: displayName })}: ${ph({ status: member.status.label })}, the judge's choice. Runs ${ph({ target: member.targetLabel })}.`
        : t`${ph({ member: displayName })}: ${ph({ status: member.status.label })}. Runs ${ph({ target: member.targetLabel })}.`,
      key: member.key,
      pick: { kind: 'member', member },
      ...(member.chosen ? { chosen: true } : {}),
    },
  };
}

/**
 * A council or an arena: its members side by side, then the synthesis or the
 * judge. Also the railroad of a workflow step that runs one.
 */
export function membersRailroadExpr(
  members: readonly FlowMember[],
  closing: { label: string; state: FlowState },
  flow: string,
  verdict: FlowVerdict,
): RailroadExpr {
  return {
    kind: 'sequence',
    items: [
      {
        kind: 'parallel',
        items: members.map(memberTerminal),
        ...(members[0]?.atOnce ? { atOnce: members[0].atOnce } : {}),
      },
      {
        kind: 'terminal',
        label: closing.label,
        mark: {
          tone: closing.state.tone,
          title:
            flow === 'arena'
              ? t`The judge: ${ph({ state: closing.state.word })}.`
              : t`The synthesis: ${ph({ state: closing.state.word })}.`,
          key: 'closing',
          pick: { kind: 'closing', ...closing, flow, verdict },
        },
      },
    ],
  };
}

/**
 * Any other flow, drawn from the calls it made, as it made them: calls it started
 * together (one gather) side by side, and each batch after the one before. A flow
 * that loops shows each round; one still running shows the calls made so far.
 */
export function callsRailroadExpr(members: readonly FlowMember[]): RailroadExpr | undefined {
  const batches: FlowMember[][] = [];
  for (const member of members) {
    const last = batches.at(-1);
    if (member.together && last?.[0]?.together === member.together) last.push(member);
    else batches.push([member]);
  }
  const items = batches.map(
    (batch): RailroadExpr =>
      batch.length > 1
        ? {
            kind: 'parallel',
            items: batch.map(memberTerminal),
            ...(batch[0]?.atOnce ? { atOnce: batch[0].atOnce } : {}),
          }
        : memberTerminal(batch[0]!),
  );
  if (!items.length) return undefined;
  return items.length === 1 ? items[0] : { kind: 'sequence', items };
}

/** The same expression with every mark's key prefixed, so an inline flow's keys stay unique. */
function prefixKeys(expr: RailroadExpr, prefix: string): RailroadExpr {
  switch (expr.kind) {
    case 'terminal':
    case 'nonterminal':
      return { ...expr, mark: { ...expr.mark, key: `${prefix}${expr.mark.key}` } };
    case 'flow':
      return {
        ...expr,
        mark: { ...expr.mark, key: `${prefix}${expr.mark.key}` },
        item: prefixKeys(expr.item, prefix),
      };
    case 'sequence':
    case 'parallel':
      return { ...expr, items: expr.items.map((item) => prefixKeys(item, prefix)) };
    case 'optional':
    case 'repeat':
      return { ...expr, item: prefixKeys(expr.item, prefix) };
  }
}
