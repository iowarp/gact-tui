import { describe, expect, it } from 'vitest';
import { terminalCommand } from '@clio/view-kit/markdown/terminal-command';

/** What reaches a person's own shell: a wrong character here is a command they did not read. */
describe('the text a fence types into a terminal', () => {
  it.each([
    ['bash', 'npm install\nnpm test\n', 'npm install\nnpm test'],
    [
      'powershell',
      '\r\nGet-ChildItem |\r\n  Select-Object Name\r\n',
      'Get-ChildItem |\n  Select-Object Name',
    ],
    ['cmd', 'dir > files.txt\n', 'dir > files.txt'],
    ['console', '$ git status\nOn branch main\n$ git log\ncommit 1234\n', 'git status\ngit log'],
    [
      'shell-session',
      '$ docker run \\\n  -it alpine\n/ # \n> exit\n',
      'docker run \\\n  -it alpine\nexit',
    ],
    ['console', 'On branch main\n', ''],
    ['python', 'print("hello")\n', ''],
    // A carriage return and the sequence that ends a bracketed paste would both run a line.
    ['sh', 'echo a\u001b[201~\u0003 b\r', 'echo a[201~ b'],
  ])('%s: %j', (language, code, typed) => {
    expect(terminalCommand(code, language)).toBe(typed);
  });
});
