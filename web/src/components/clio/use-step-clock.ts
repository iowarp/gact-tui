import { useEffect, useState } from 'react';

export interface StepClock {
  /** Milliseconds each step has been current, before the current stretch. */
  spent: Record<number, number>;
  current: number;
  /** When the current stretch began. */
  since: number;
}

/**
 * The time each step has been current, and a clock that ticks while one runs. Steps do
 * not always advance in order: the service is checked, briefly started, sent back to
 * prepare its runtime, then checked and started again. Each step is charged only for
 * the time it was the current one, so the install shows under Preparing, not under a
 * step that flashed past before or after it.
 */
export function useStepClock(current: number, running: boolean) {
  const [clock, setClock] = useState<StepClock>(() => ({
    spent: {},
    current,
    since: Date.now(),
  }));
  const [now, setNow] = useState(() => Date.now());
  // A change of step is recorded in the render that first shows it.
  if (clock.current !== current)
    setClock((previous) => {
      if (previous.current === current) return previous;
      const at = Date.now();
      const spent = {
        ...previous.spent,
        [previous.current]: (previous.spent[previous.current] ?? 0) + (at - previous.since),
      };
      return { spent, current, since: at };
    });
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return { clock, now };
}
