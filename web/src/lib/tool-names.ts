/** Shared tool-name helpers (no hardcoded per-tool display map). */

export const RUN_PYTHON_TOOL = 'run_python';
export const LEGACY_RUN_CODE_TOOL = 'run_code';

/** True for the Python kernel tool (`run_python`) and its legacy name (`run_code`). */
export function isRunPythonTool(name: string | undefined): boolean {
  return name === RUN_PYTHON_TOOL || name === LEGACY_RUN_CODE_TOOL;
}

/** Tools that run a shell command (`shell_bash`, `shell_run`) or a process (`exec_command`). */
export const COMMAND_TOOLS: readonly string[] = ['shell_bash', 'shell_run', 'exec_command'];

/** True for the tools that run a command. */
export function isCommandTool(name: string | undefined): boolean {
  return name !== undefined && COMMAND_TOOLS.includes(name);
}

const SPECIAL_WORDS: Record<string, string> = {
  api: 'API',
  bash: 'Bash',
  csv: 'CSV',
  git: 'Git',
  html: 'HTML',
  http: 'HTTP',
  https: 'HTTPS',
  id: 'ID',
  json: 'JSON',
  mcp: 'MCP',
  pdf: 'PDF',
  powershell: 'PowerShell',
  python: 'Python',
  sql: 'SQL',
  ssh: 'SSH',
  url: 'URL',
  yaml: 'YAML',
};

/**
 * Humanize a raw tool identifier when its declaration did not provide a `title`.
 * Example: `fs_read_file` -> `Read file`, `run_python` -> `Run Python`,
 * `relay_dataset_inspect` -> `Relay dataset inspect`.
 */
export function humanizeToolName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  // Strip single-namespace built-in prefix (`fs_read_file` -> `read_file`).
  const withoutPrefix = trimmed.replace(/^fs_/u, '');
  const words = withoutPrefix
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .split(/[_\-./:\s]+/u)
    .filter(Boolean);
  if (!words.length) return trimmed;
  return words
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (SPECIAL_WORDS[lower]) return SPECIAL_WORDS[lower]!;
      if (index === 0) return lower.charAt(0).toUpperCase() + lower.slice(1);
      return lower;
    })
    .join(' ');
}
