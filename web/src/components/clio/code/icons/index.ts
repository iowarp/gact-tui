import { createLucideIcon, MessagesSquareIcon } from 'lucide-react';
import { createElement } from 'react';

export {
  FolderGit2Icon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon as LandIcon,
  GitPullRequestIcon,
  FileIcon,
  MessageSquareIcon,
  Undo2Icon,
  UploadIcon as PushIcon,
} from 'lucide-react';

/** A pair of code brackets around the open C of the workspace mark. */
export const CodeSurfaceIcon = createLucideIcon('CodeSurface', [
  ['path', { d: 'm6 6-4 6 4 6m12-12 4 6-4 6', key: 'brackets' }],
  ['path', { d: 'M15 8a5 5 0 1 0 0 8', key: 'core' }],
]);

const FxIcon = createLucideIcon('Fx', [
  ['path', { d: 'M14 4h-1a4 4 0 0 0-4 3.4l-1.5 9.2A4 4 0 0 1 3.5 20H2M5 10h7', key: 'f' }],
  ['path', { d: 'm14 10 7 9m0-9-8 9', key: 'x' }],
]);

const ClaudeCodeIcon = createLucideIcon('ClaudeCode', [
  [
    'path',
    {
      d: 'M12 2v20M2 12h20M7 3.34l10 17.32M3.34 7l17.32 10M7 20.66 17 3.34M3.34 17 20.66 7',
      key: 'rays',
    },
  ],
]);

/** Engine identity is independent of the model provider shown in the composer. */
export function CodeThreadIcon({ engineId }: { engineId?: string }) {
  const Icon =
    engineId === 'fx' ? FxIcon : engineId === 'claude-code' ? ClaudeCodeIcon : MessagesSquareIcon;
  return createElement(Icon, { 'aria-hidden': true });
}
