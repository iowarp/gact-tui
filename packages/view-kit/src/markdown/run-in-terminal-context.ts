import { createContext } from 'react';

/**
 * Types a command into the conversation's terminal. Provided around a conversation that
 * has one (CLIO Desktop); without it, its code blocks offer nothing to run.
 */
export const RunInTerminalContext = createContext<((command: string) => void) | undefined>(
  undefined,
);
