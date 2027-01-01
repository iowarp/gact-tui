import { expect, it, vi } from 'vitest';
import conptyOutput from './fixtures/conpty-output.json';
import { terminalForCommand } from './terminal-commands';
import { ensureEmbeddedTerminal } from './workspace-terminal';

type Listener = (event: { payload: { id: string; data?: string } }) => void;
const listeners = vi.hoisted(() => new Map<string, Set<unknown>>());

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string) => Promise.resolve(command === 'terminal_open'),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: (event: string, listener: unknown) => {
    listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    return Promise.resolve(() => listeners.get(event)?.delete(listener));
  },
}));

/**
 * What ConPTY wrote on CI's Windows, where `every_shell_marks_its_prompt`
 * (desktop/src-tauri/src/terminal_pty.rs) starts each shell, runs one command and prints the
 * output. ConPTY moves the cursor by its own count of lines, so only its real bytes show
 * that the marks land where the shell reads. From a new run, take its `output` lines.
 */
it.each(Object.entries(conptyOutput))(
  '%s, as ConPTY writes it, has a prompt only while it waits at one',
  async (shell, output) => {
    Object.assign(window, { __CLIO_DESKTOP__: {}, isTauri: true });
    const entry = ensureEmbeddedTerminal({
      tabId: shell,
      sessionId: shell,
      cwd: 'C:\\',
      cols: 100,
      rows: 30,
    });
    await entry.readyPromise;
    const term = entry.term!;
    term.resize(100, 30);
    const print = async (text: string) => {
      const payload = { id: entry.id, data: btoa(text) };
      for (const listener of listeners.get('clio:terminal-data') ?? [])
        (listener as Listener)({ payload });
      await new Promise<void>((done) => term.write('', done));
    };
    const goesHere = () => terminalForCommand(shell, 'dir', [{ id: shell }]) === shell;

    // oxlint-disable-next-line no-control-regex
    const reads = /\u001b\]133;B(?:\u0007|\u001b\\)/u;
    const first = output.search(reads) + reads.exec(output)![0].length;
    const next = output.lastIndexOf(shell === 'cmd.exe' ? '\u001b]133;A' : '\u001b]133;B');

    await print(output.slice(0, first));
    expect(goesHere()).toBe(true);
    term.input('\r');
    expect(goesHere()).toBe(false);
    await print(output.slice(first, next));
    expect(goesHere()).toBe(false);
    await print(output.slice(next));
    expect(goesHere()).toBe(true);
  },
);
