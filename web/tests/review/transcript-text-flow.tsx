import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ForcedTheme } from '../../src/theme/forced-theme';
import type { Message, ToolInvocation } from '@clio/core/v3';
import '../../src/index.css';
import '../../src/lib/shortcuts/view-kit';
import { ArchiveConnectionProvider } from '../../src/providers/connection-provider';
import { AppearanceProvider } from '../../src/providers/appearance-provider';
import { ConversationDisplayProvider } from '../../src/providers/conversation-display-provider';
import { ClioConversation } from '../../src/components/clio/conversation';
import { ClioMotionProvider } from '../../src/components/clio/motion';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';

interface RecordedExcerpt {
  messages: Message[];
  tools: Record<string, ToolInvocation>;
}

// A small excerpt from the reported screenshots. Failure and timing are historical.
const failure = 'windows sandbox failed: CreateProcessWithLogonW failed: 2';
const thinking =
  "**Diagnosing shell issues**\n\nI'm trying to figure out why the shell is diagnosing a null current working directory. Maybe there's something off with the sandbox, and it could be broken. It's a bit perplexing, and I want to sort it out properly. I need to check the environment settings or any configurations that might be causing this. It could take some time, but I'll get to the bottom of it!";
const progress =
  'I’ll make a toy-like 3D version, keeping the striped tail, big eyes, and pink heart.';
const excerpt: RecordedExcerpt = {
  messages: [
    {
      id: 'review-message',
      session_id: 'review-session',
      role: 'assistant',
      created_at: '2026-10-10T00:00:00Z',
      completed_at: '2026-10-10T00:00:03Z',
      blocks: [
        { id: 'thinking', type: 'reasoning', text: thinking },
        { id: 'progress', type: 'text', channel: 'next_thought', text: progress },
        { id: 'call', type: 'tool', tool_id: 'shell' },
      ],
    },
  ],
  tools: {
    shell: {
      id: 'shell',
      session_id: 'review-session',
      name: 'shell_bash',
      state: 'failed',
      duration_ms: 2700,
      input: { command: 'Get-Location', cwd: null },
      output: { stderr: failure, exit_code: 1 },
      presentation: {
        action: 'Run',
        status: 'failed',
        summary: '',
        blocks: [
          {
            id: 'terminal',
            type: 'terminal',
            command: 'Get-Location',
            text: failure,
            exit_code: 1,
          },
        ],
      },
    },
  },
};

function Replay() {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="border-b px-5 py-3 text-xs text-muted-foreground">
        Recorded conversation excerpt · current renderer · historical timings and failures
      </header>
      <main className="min-h-0 min-w-0 flex-1">
        <ClioConversation
          messages={excerpt.messages}
          tools={excerpt.tools}
          tasks={{}}
          artifacts={{}}
          subagents={{}}
          surfaces={{}}
        />
      </main>
    </div>
  );
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <ArchiveConnectionProvider>
      <ForcedTheme
        theme={new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'}
      >
        <AppearanceProvider>
          <TooltipProvider>
            <ClioMotionProvider>
              <ConversationDisplayProvider>
                <Replay />
              </ConversationDisplayProvider>
            </ClioMotionProvider>
          </TooltipProvider>
        </AppearanceProvider>
      </ForcedTheme>
    </ArchiveConnectionProvider>
  </QueryClientProvider>,
);
