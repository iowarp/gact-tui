/** Fences whose text is a command for a shell, as written. */
const SHELL_FENCES = ['bash', 'sh', 'shell', 'zsh', 'powershell', 'ps1', 'pwsh', 'cmd', 'bat'];
/** Fences that show a session: commands behind a prompt, and what they printed. */
const SESSION_FENCES = ['console', 'shell-session'];

/** Every fence language whose block can be typed into a terminal. */
export const TERMINAL_FENCES: readonly string[] = [...SHELL_FENCES, ...SESSION_FENCES];

const PROMPT = /^(?:\$|>) /u;
/** Everything a terminal would act on rather than show, except line ends and tabs. */
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu;

/** The commands of a shown session: what follows each prompt, with its continued lines. */
function sessionCommands(lines: readonly string[]): string[] {
  const commands: string[] = [];
  let continues = false;
  for (const line of lines) {
    if (PROMPT.test(line)) commands.push(line.slice(2));
    else if (continues) commands.push(line);
    else continue;
    continues = line.endsWith('\\');
  }
  return commands;
}

/**
 * The text a fenced block types at a terminal's prompt, or nothing when it holds no
 * command. It never ends in a line end, so the person is the one who presses Enter, and
 * it carries no control characters, which could end a paste early and run the rest.
 */
export function terminalCommand(code: string, language: string): string {
  if (!TERMINAL_FENCES.includes(language)) return '';
  const lines = code.replace(/\r\n?/gu, '\n').replace(CONTROL, '').split('\n');
  const typed = SESSION_FENCES.includes(language) ? sessionCommands(lines) : lines;
  return typed
    .join('\n')
    .replace(/^(?:[ \t]*\n)+/u, '')
    .trimEnd();
}
