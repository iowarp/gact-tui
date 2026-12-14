import { createContext, useContext, useState } from 'react';

export interface TranscriptActivityReveal {
  /** The leaf activity/tool call targeted by a `#message-…/activity-…` deep link. */
  targetId: string;
  /** The target plus every enclosing tool call or subagent ID that must open to show it. */
  ids: ReadonlySet<string>;
  /** Session IDs owning the target or its enclosing calls (for child delegate views). */
  sessionIds: ReadonlySet<string>;
  /** Monotonic sequence incremented on every deep-link jump so repeat jumps re-open closed groups. */
  seq: number;
}

export const TranscriptDisclosureContext = createContext<{
  sessionId?: string;
  choices: ReadonlyMap<string, boolean>;
  choiceSeqs?: ReadonlyMap<string, number>;
  activityReveal?: TranscriptActivityReveal | null;
  setOpen: (id: string, open: boolean) => void;
  revealActivity?: (reveal: Omit<TranscriptActivityReveal, 'seq'>) => void;
  clearActivityReveal?: () => void;
} | null>(null);

/**
 * Whether settled runs fold into one summary row. The tour's practice
 * conversation turns it off so the step it points at stays a row of its own.
 */
export const ActivityRunsFold = createContext(true);

/** Active activity deep-link reveal target for this transcript, if any. */
export function useActivityReveal(): TranscriptActivityReveal | null {
  return useContext(TranscriptDisclosureContext)?.activityReveal ?? null;
}

/** Reader choices override changing defaults and survive conversation row suspension. */
export function useTranscriptDisclosure(
  id?: string,
  defaultOpen = false,
  forceOpenOnReveal = false,
): [boolean, (open: boolean) => void] {
  const context = useContext(TranscriptDisclosureContext);
  const [local, setLocal] = useState<{ open: boolean; seq: number }>();
  if (context && id) {
    const revealSeq = context.activityReveal?.seq ?? 0;
    const choiceSeq = context.choiceSeqs?.get(id) ?? -1;
    const revealed = forceOpenOnReveal && revealSeq > 0 && choiceSeq < revealSeq;
    return [
      revealed ? true : (context.choices.get(id) ?? defaultOpen),
      (open) => context.setOpen(id, open),
    ];
  }
  const revealSeq = context?.activityReveal?.seq ?? 0;
  const revealed = forceOpenOnReveal && revealSeq > 0 && (local?.seq ?? -1) < revealSeq;
  return [
    revealed ? true : (local?.open ?? defaultOpen),
    (open) => setLocal({ open, seq: revealSeq }),
  ];
}
