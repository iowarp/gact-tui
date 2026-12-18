import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import type { FlowPick, RailroadMark } from './flow-railroad';

/** Look up all selectable `FlowPick` items by key from a `FlowPresentation`. */
export function flowPresentationPicks(
  flow: string,
  presentation: FlowPresentation,
): Map<string, { name: string; pick: FlowPick }> {
  const { diagram, steps, members, closing, verdict } = presentation;
  const railroad = diagram?.kind === 'railroad' ? diagram.railroad : undefined;
  const map = new Map<string, { name: string; pick: FlowPick }>();

  const registerMark = (mark: RailroadMark) => {
    const name =
      mark.pick.kind === 'step'
        ? (mark.pick.step.label ?? mark.pick.step.id)
        : mark.pick.kind === 'member'
          ? (mark.pick.member.perspective?.trim() || mark.pick.member.label)
          : mark.pick.label;
    map.set(mark.key, { name, pick: mark.pick });
  };

  if (railroad) {
    for (const mark of railroad.marks) registerMark(mark);
    for (const box of railroad.boxes) registerMark(box.mark);
  }

  for (const step of steps) {
    if (!map.has(step.id)) {
      map.set(step.id, { name: step.label ?? step.id, pick: { kind: 'step', step } });
    }
  }
  for (const member of members) {
    if (!map.has(member.key)) {
      map.set(member.key, {
        name: member.perspective?.trim() || member.label,
        pick: { kind: 'member', member },
      });
    }
  }
  if (closing && !map.has('closing')) {
    map.set('closing', {
      name: closing.label,
      pick: { kind: 'closing', label: closing.label, state: closing.state, flow, verdict },
    });
  }

  return map;
}
