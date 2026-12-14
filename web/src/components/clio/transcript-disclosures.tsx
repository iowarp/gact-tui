import { useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  TranscriptDisclosureContext,
  type TranscriptActivityReveal,
} from './transcript-disclosure-context';

type TranscriptDisclosuresProps = { children: ReactNode; sessionId?: string };

/**
 * Reuse session choices above responsive layouts and virtualized conversation rows.
 * The outermost one wraps the whole workspace shell, so a new conversation clears its
 * choices in place instead of remounting the shell and left bar; a nested one (another
 * conversation shown inside) still starts fresh by remounting its own rows.
 */
export function TranscriptDisclosures({ children, sessionId }: TranscriptDisclosuresProps) {
  const parent = useContext(TranscriptDisclosureContext);
  if (parent && parent.sessionId === sessionId) return children;
  return (
    <SessionDisclosures key={parent ? (sessionId ?? '') : undefined} sessionId={sessionId}>
      {children}
    </SessionDisclosures>
  );
}

type SessionChoices = {
  sessionId?: string;
  choices: ReadonlyMap<string, boolean>;
  choiceSeqs: ReadonlyMap<string, number>;
  seq: number;
  activityReveal: TranscriptActivityReveal | null;
};

function emptyChoices(sessionId?: string): SessionChoices {
  return {
    sessionId,
    choices: new Map(),
    choiceSeqs: new Map(),
    seq: 0,
    activityReveal: null,
  };
}

function SessionDisclosures({ children, sessionId }: TranscriptDisclosuresProps) {
  const [state, setState] = useState<SessionChoices>(() => emptyChoices(sessionId));
  let current = state;
  if (state.sessionId !== sessionId) {
    current = emptyChoices(sessionId);
    setState(current);
  }
  const { choices, choiceSeqs, activityReveal } = current;
  const setOpen = useCallback((id: string, open: boolean) => {
    setState((prev) => {
      if (prev.choices.get(id) === open && prev.choiceSeqs.get(id) === prev.seq) return prev;
      const next = new Map(prev.choices);
      next.set(id, open);
      const nextSeqs = new Map(prev.choiceSeqs);
      nextSeqs.set(id, prev.seq);
      return { ...prev, choices: next, choiceSeqs: nextSeqs };
    });
  }, []);
  const revealActivity = useCallback((reveal: Omit<TranscriptActivityReveal, 'seq'>) => {
    setState((prev) => {
      const seq = prev.seq + 1;
      return { ...prev, seq, activityReveal: { ...reveal, seq } };
    });
  }, []);
  const clearActivityReveal = useCallback(() => {
    setState((prev) => (prev.activityReveal === null ? prev : { ...prev, activityReveal: null }));
  }, []);
  const value = useMemo(
    () => ({
      sessionId,
      choices,
      choiceSeqs,
      activityReveal,
      setOpen,
      revealActivity,
      clearActivityReveal,
    }),
    [sessionId, choices, choiceSeqs, activityReveal, setOpen, revealActivity, clearActivityReveal],
  );
  return (
    <TranscriptDisclosureContext.Provider value={value}>
      {children}
    </TranscriptDisclosureContext.Provider>
  );
}
