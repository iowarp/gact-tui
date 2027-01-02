import { PlayIcon } from 'lucide-react';
import { useContext } from 'react';
import {
  CodeBlock,
  CodeBlockCopyButton,
  CodeBlockDownloadButton,
  type CustomRendererProps,
} from 'streamdown';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { RunInTerminalContext } from '@/lib/run-in-terminal';
import { terminalCommand } from '@/lib/terminal-command';
import { t } from '@lingui/core/macro';

/** Puts a block's command at the terminal's prompt; the person presses Enter there. */
export function RunInTerminalButton({ command }: { command: string }) {
  const run = useContext(RunInTerminalContext);
  if (!run || !command) return null;
  const label = t`Run in terminal`;
  const detail = t`Types the command in the terminal. Press Enter there to run it.`;
  return (
    <TooltipProvider>
      <NamedTooltip detail={detail} detailTone="text" label={label} side="top">
        <button
          aria-description={detail}
          aria-label={label}
          className="cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground"
          data-slot="run-in-terminal"
          onClick={() => run(command)}
          type="button"
        >
          <PlayIcon aria-hidden="true" size={14} />
        </button>
      </NamedTooltip>
    </TooltipProvider>
  );
}

/** A shell block as every other code block, with Run in terminal once it is complete. */
export function ShellCodeBlock({ code, isIncomplete, language, meta }: CustomRendererProps) {
  const startLine = Number(/startLine=(\d+)/u.exec(meta ?? '')?.[1]) || undefined;
  return (
    <CodeBlock
      code={code}
      isIncomplete={isIncomplete}
      language={language}
      lineNumbers={!/\bnoLineNumbers\b/u.test(meta ?? '')}
      startLine={startLine}
    >
      <CodeBlockDownloadButton code={code} language={language} />
      {isIncomplete ? null : <RunInTerminalButton command={terminalCommand(code, language)} />}
      <CodeBlockCopyButton />
    </CodeBlock>
  );
}
