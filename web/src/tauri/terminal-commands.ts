import { toast } from 'sonner';
import { copyText } from '@clio/view-kit/react/clipboard';
import { t } from '@lingui/core/macro';
import {
  getEmbeddedTerminal,
  lastUsedTerminal,
  type EmbeddedTerminalEntry,
} from './workspace-terminal';

/** How often a starting terminal is asked whether its prompt is there. */
const ASK_EVERY_MS = 100;
/** A shell that has printed nothing for this long is at its prompt. */
const QUIET_MS = 500;
/** Longer where the answer decides whether several lines can be placed at all. */
const QUIET_FOR_LINES_MS = 2_000;
/** A shell that prints nothing at all (an empty prompt) is taken to be ready after this. */
const SILENT_MS = 5_000;

/** A marked prompt is drawn in full once nothing more has come for this long. */
const DRAWN_MS = 150;
/** How long a shell may take to mark its first prompt: a profile can be slow. */
const FIRST_MARK_MS = 10_000;

/** Commands on their way to a tab: one each, so a second press never types it twice. */
const waiting = new Map<string, string>();

/** Lines and tabs reach a shell as text only inside a bracketed paste; outside, they act. */
const needsBracketedPaste = (command: string) => /[\n\t]/u.test(command);

/** A program has the terminal, as far as the terminal itself knows. */
function runsProgram({ line, shell, term }: EmbeddedTerminalEntry): boolean {
  if (!term) return false;
  const { active } = term.buffer;
  if (active.type === 'alternate' || shell.at === 'running') return true;
  // Without marks: a shell that asks for bracketed paste does so only while it reads a line.
  if (!shell.at) return shell.pastes && !term.modes.bracketedPasteMode;
  // cmd prints its prompt before each line of a batch file too, and goes on below it.
  return (
    !shell.saysStart &&
    !line &&
    shell.reads !== undefined &&
    !shell.reads.isDisposed &&
    shell.reads.line !== active.baseY + active.cursorY
  );
}

/**
 * The open terminal tab a command from the conversation goes to: the one the person used
 * last, unless its shell ended, a program runs in it or other text waits at its prompt.
 * A tab restored after a restart, whose shell has not started yet, will do too.
 */
export function terminalForCommand(
  sessionId: string,
  command: string,
  open: readonly { id: string }[],
): string | undefined {
  const last = lastUsedTerminal(sessionId);
  const tabId = last ? last.tabId : open.at(-1)?.id;
  if (!tabId || !open.some((tab) => tab.id === tabId)) return undefined;
  if ((waiting.get(tabId) ?? command) !== command) return undefined;
  if (!last) return tabId;
  if (last.status.kind !== 'running' && last.status.kind !== 'connecting') return undefined;
  if (runsProgram(last) || (last.line && last.line !== command)) return undefined;
  return tabId;
}

/** Whether the shell is there to take `command`, so nothing typed is lost or shown twice. */
function atPrompt(entry: EmbeddedTerminalEntry, command: string, waitedMs: number): boolean {
  if (entry.status.kind !== 'running' || !entry.term?.element) return false;
  if (entry.shell.at && runsProgram(entry)) return false;
  if (entry.term.modes.bracketedPasteMode) return true;
  const silentMs = Date.now() - (entry.lastOutputAt ?? 0);
  if (entry.shell.at) return silentMs > DRAWN_MS;
  if (entry.shell.expected && waitedMs < FIRST_MARK_MS) return false;
  if (entry.lastOutputAt === undefined) return waitedMs > SILENT_MS;
  return silentMs > (needsBracketedPaste(command) ? QUIET_FOR_LINES_MS : QUIET_MS);
}

/**
 * Types `command` at the prompt of `tabId`'s terminal once it has one, and focuses it.
 * Enter is never pressed: the person reads the command there and runs it. It goes through
 * the terminal's own paste, so several lines stay one paste; a shell that takes no such
 * paste would run each line as it arrives, so there they are copied instead, and said so.
 */
export function typeInTerminal(tabId: string, command: string): void {
  const queued = waiting.has(tabId);
  waiting.set(tabId, command);
  if (queued) return;
  const since = Date.now();
  const ask = () => {
    const entry = getEmbeddedTerminal(tabId);
    const text = waiting.get(tabId) ?? '';
    const waitedMs = Date.now() - since;
    // The tab's panel starts the terminal when it mounts; a closed tab takes its command along.
    if (!entry && waitedMs > SILENT_MS) {
      waiting.delete(tabId);
      return;
    }
    if (!entry || !atPrompt(entry, text, waitedMs)) {
      window.setTimeout(ask, ASK_EVERY_MS);
      return;
    }
    waiting.delete(tabId);
    place(entry, text);
  };
  ask();
}

function place(entry: EmbeddedTerminalEntry, command: string): void {
  const { term } = entry;
  if (!term) return;
  term.focus();
  if (entry.line === command) return;
  if (needsBracketedPaste(command) && !term.modes.bracketedPasteMode) {
    void copyText(command).then(
      () =>
        toast.info(t`The commands were copied, not typed`, {
          description: t`This shell runs each line as soon as it is pasted. Paste them in the terminal to run them all.`,
        }),
      () =>
        toast.error(t`The commands were not typed`, {
          description: t`This shell runs each line as soon as it is pasted. Copy them from the message.`,
        }),
    );
    return;
  }
  term.paste(command);
  entry.line = command;
}
