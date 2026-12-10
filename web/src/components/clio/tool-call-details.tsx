import type { ToolInvocation } from '@clio/core/v3';
import { useState, type ReactNode } from 'react';
import { FileCodeIcon } from 'lucide-react';
import { CodeBlock, CodeBlockContent } from '@/components/ai-elements/code-block';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { resolveCodeLanguage, type CodeLanguage } from '@/lib/code-language';
import { cn } from '@/lib/utils';
import { ResultDialogContent } from './result-dialog-content';
import { CopyAction } from './tool-compact-row';
import { operationInput } from './tool-operation-data';
import { plural, t } from '@lingui/core/macro';

/** Primary multi-line/code call fields rendered as framed code rather than plain key-value rows. */
const CODE_ARGUMENT_KEYS = ['code', 'script', 'command', 'cmd', 'sql'];
const TEXT_BLOCK_KEYS = ['content', 'prompt', 'message', 'query'];
const LANGUAGE_KEYS = ['language', 'lang'];
const SHELL_TOOL_NAMES = new Set([
  'run_bash',
  'shell_bash',
  'run_command',
  'bash',
  'shell',
  'exec',
  'execute_command',
]);
const PYTHON_TOOL_NAMES = new Set(['run_python', 'run_code', 'execute_script']);

/** Short scripts render whole; longer scripts fold with head + tail and a Show more popup. */
const CODE_FOLD_THRESHOLD = 10;
const CODE_HEAD_LINES = 5;
const CODE_TAIL_LINES = 3;

const COMPACT_CODE_CLASSES =
  'border-0 rounded-none bg-transparent [&_pre]:whitespace-pre [&_pre]:p-2.5 [&_pre]:pr-9 [&_pre]:text-xs [&_pre]:leading-5 [&_code]:text-xs';

function formatArgumentValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** Internal or technical schema parameters kept behind (i) Technical details rather than cluttering Called with. */
const TECHNICAL_ARGUMENT_KEYS = new Set([
  'label',
  'timeout_s',
  'timeout',
  'max_output_bytes',
  'access_paths',
  'access_reason',
  'outside_sandbox',
  'return_when',
  'interrupt_on_mail',
]);

function isDefaultOrEmptyArgument(key: string, value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  if (key === 'background' && value === false) return true;
  return false;
}

function argumentLabel(key: string): string {
  const labels: Record<string, string> = {
    cwd: t`Working folder`,
    background: t`Run in background`,
    path: t`File`,
    file_path: t`File`,
    directory: t`Folder`,
    offset: t`Start line`,
    limit: t`Line limit`,
    pattern: t`Pattern`,
    query: t`Query`,
    url: t`URL`,
  };
  return labels[key] ?? key;
}

function visibleCallArguments(tool: ToolInvocation): Array<[string, unknown]> {
  const input = operationInput(tool);
  return Object.entries(input).filter(
    ([key, value]) =>
      !key.startsWith('_') &&
      !TECHNICAL_ARGUMENT_KEYS.has(key) &&
      !isDefaultOrEmptyArgument(key, value),
  );
}

/** True when ToolCallArguments already renders the command/code block for this invocation. */
export function toolCallShowsCommand(tool: ToolInvocation): boolean {
  return visibleCallArguments(tool).some(
    ([key, value]) =>
      typeof value === 'string' && value.trim().length > 0 && CODE_ARGUMENT_KEYS.includes(key),
  );
}

/** Whether ToolCallArguments will render its header and body for this tool invocation. */
const PLAIN_TEXT_LANGUAGE = 'text' as CodeLanguage;

function detectCodeLanguage(
  tool: ToolInvocation,
  primaryKey: string | undefined,
  explicitLabel: string | undefined,
  text: string,
): { language: CodeLanguage; caption?: string } {
  if (explicitLabel) {
    return {
      language: resolveCodeLanguage(explicitLabel) ?? PLAIN_TEXT_LANGUAGE,
      caption: explicitLabel,
    };
  }
  if (PYTHON_TOOL_NAMES.has(tool.name.toLowerCase())) {
    // i18n-ignore: programming language identifier
    return { language: resolveCodeLanguage('python') ?? PLAIN_TEXT_LANGUAGE, caption: 'python' };
  }
  if (primaryKey === 'command' || SHELL_TOOL_NAMES.has(tool.name.toLowerCase())) {
    const isPowerShell = /\bpowershell\b/iu.test(tool.title ?? '');
    const langId = isPowerShell ? 'powershell' : 'bash';
    return { language: resolveCodeLanguage(langId) ?? PLAIN_TEXT_LANGUAGE, caption: langId };
  }
  const firstLine = text.trimStart().split(/\r?\n/u, 1)[0] ?? '';
  if (/^#!.*\b(?:bash|sh|zsh)\b/u.test(firstLine)) {
    // i18n-ignore: programming language identifier
    return { language: resolveCodeLanguage('bash') ?? PLAIN_TEXT_LANGUAGE, caption: 'bash' };
  }
  if (/^#!.*\bpython[23]?\b/u.test(firstLine)) {
    // i18n-ignore: programming language identifier
    return { language: resolveCodeLanguage('python') ?? PLAIN_TEXT_LANGUAGE, caption: 'python' };
  }
  if (
    (primaryKey === 'code' || primaryKey === 'script') &&
    /^(?:import\s+\w+|from\s+\S+\s+import\s+|def\s+\w+\(|class\s+\w+)/mu.test(text)
  ) {
    // i18n-ignore: programming language identifier
    return { language: resolveCodeLanguage('python') ?? PLAIN_TEXT_LANGUAGE, caption: 'python' };
  }
  return { language: PLAIN_TEXT_LANGUAGE };
}

function FramedToolCode({
  code,
  language,
  title,
}: {
  code: string;
  language: CodeLanguage;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const normalized = code.replace(/\r\n?/gu, '\n').replace(/\n$/u, '');
  const lines = normalized.split('\n');
  const folded = lines.length > CODE_FOLD_THRESHOLD;
  const omitted = folded ? lines.length - CODE_HEAD_LINES - CODE_TAIL_LINES : 0;
  const head = folded ? lines.slice(0, CODE_HEAD_LINES).join('\n') : normalized;
  const tail = folded ? lines.slice(-CODE_TAIL_LINES).join('\n') : '';
  const tailStartLine = lines.length - CODE_TAIL_LINES + 1;

  return (
    <div
      className="relative min-w-0 overflow-hidden rounded-md border border-border bg-background text-foreground"
      data-slot="tool-call-code"
      data-language={language}
    >
      <div className="absolute top-1.5 right-1.5 z-10 rounded-[5px] bg-background/85 backdrop-blur-[2px]">
        <CopyAction value={code} label={t`Copy code`} />
      </div>
      {folded ? (
        <div className="min-w-0">
          <div className={cn(COMPACT_CODE_CLASSES, '[&_pre]:pb-1.5')}>
            <CodeBlockContent code={head} language={language} showLineNumbers startLine={1} />
          </div>
          <div
            className="flex items-center justify-between gap-2 border-y border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground"
            data-slot="tool-code-fold-bar"
          >
            <span className="font-mono">
              {plural(omitted, { one: '# more line', other: '# more lines' })}
            </span>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-5 px-1.5 text-[11px] font-medium text-primary hover:text-primary/80"
                >
                  {t`Show more`}
                </Button>
              </DialogTrigger>
              <ResultDialogContent icon={<FileCodeIcon />} title={title}>
                <CodeBlock
                  code={normalized}
                  language={language}
                  showLineNumbers
                  className="[&_pre]:whitespace-pre [&_pre]:p-3 [&_pre]:text-xs [&_pre]:leading-5 [&_code]:text-xs"
                />
              </ResultDialogContent>
            </Dialog>
          </div>
          <div className={cn(COMPACT_CODE_CLASSES, '[&_pre]:pt-1.5 [&_pre]:pr-2.5')}>
            <CodeBlockContent
              code={tail}
              language={language}
              showLineNumbers
              startLine={tailStartLine}
            />
          </div>
        </div>
      ) : (
        <CodeBlock
          code={normalized}
          language={language}
          showLineNumbers
          className={COMPACT_CODE_CLASSES}
        />
      )}
    </div>
  );
}

/**
 * Bounded preview of what a tool was called with: syntax-highlighted code with
 * quiet line numbers, a corner copy button, head/tail folding only for long
 * scripts, language caption + optional (i) info button on the top bar, and any
 * remaining arguments as separate key-value rows below.
 */
export function ToolCallArguments({ tool, info }: { tool: ToolInvocation; info?: ReactNode }) {
  const entries = visibleCallArguments(tool);
  if (!entries.length) return null;

  // Render a framed, line-numbered code block only for actual code/script/command
  // arguments or multi-line text blocks. Short single-line arguments (like a file
  // path in Read file) read as plain text beside their name.
  const codeEntry = entries.find(
    ([key, value]) =>
      typeof value === 'string' &&
      value.trim().length > 0 &&
      (CODE_ARGUMENT_KEYS.includes(key) ||
        (TEXT_BLOCK_KEYS.includes(key) && value.includes('\n'))),
  );
  const restEntries = codeEntry ? entries.filter(([key]) => key !== codeEntry[0]) : entries;

  const languageEntry = codeEntry
    ? restEntries.find(
        ([key, value]) =>
          LANGUAGE_KEYS.includes(key) && typeof value === 'string' && value.trim().length > 0,
      )
    : undefined;
  const explicitLanguage = languageEntry ? String(languageEntry[1]).trim() : undefined;
  const extraEntries = languageEntry
    ? restEntries.filter(([key]) => key !== languageEntry[0])
    : restEntries;

  const detected = codeEntry
    ? detectCodeLanguage(tool, codeEntry[0], explicitLanguage, String(codeEntry[1]))
    : undefined;

  return (
    <div className="min-w-0 space-y-1.5" data-slot="tool-call-arguments">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t`Called with`}</p>
        <div className="flex items-center gap-1.5">
          {detected?.caption ? (
            <span
              className="font-mono text-[11px] text-muted-foreground"
              data-slot="tool-call-language"
            >
              {detected.caption}
            </span>
          ) : null}
          {info}
        </div>
      </div>
      {codeEntry && detected ? (
        <FramedToolCode
          code={String(codeEntry[1])}
          language={detected.language}
          title={t`Call arguments`}
        />
      ) : null}
      {extraEntries.length > 0 ? (
        <dl
          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs"
          data-slot="tool-call-plain-args"
        >
          {extraEntries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{argumentLabel(key)}</dt>
              <dd className="min-w-0 break-words font-mono text-foreground/85">
                {value === true ? t`Yes` : formatArgumentValue(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** Shown when a tool row expands and has no recorded result content yet. */
export function ToolEmptyResult({
  active,
  hydrating = false,
}: {
  active: boolean;
  hydrating?: boolean;
}) {
  return (
    <p className="text-xs text-muted-foreground" data-slot="tool-empty-result">
      {hydrating ? t`Loading output…` : active ? t`Waiting for output…` : t`No output`}
    </p>
  );
}
