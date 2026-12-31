import { type CodeLanguage, resolveCodeLanguage } from '../react/code-language.js';
import { FileCode2Icon } from 'lucide-react';
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockFilename,
  CodeBlockHeader,
  CodeBlockTitle,
} from '../react/code-block.js';
import { a2uiAccessibilityProps, type A2UIAccessibility } from './a2ui-accessibility.js';
import { buildZoneReference, type DataZoneReference } from './data-zone-reference.js';
import { copyTextToClipboard, downloadText, filenameStemFromTitle } from './surface-export.js';
import { SurfaceFullScreenHost, useSurfaceFullScreen } from './surface-full-screen.js';
import { SurfaceToolbar, type SurfaceCapabilities } from './surface-toolbar.js';
import { plural, t } from '@lingui/core/macro';

const LANGUAGE_ALIASES: Record<string, CodeLanguage> = {
  py: 'python',
  python: 'python',
  js: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  tsx: 'tsx',
  jsx: 'jsx',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  bash: 'bash',
  shell: 'shellscript',
  sh: 'shellscript',
  rust: 'rust',
  go: 'go',
  sql: 'sql',
  markdown: 'markdown',
  md: 'markdown',
  diff: 'diff',
  text: 'text' as CodeLanguage,
  txt: 'text' as CodeLanguage,
};

/** A download's file extension for a known language, else the language name itself. */
const FILE_EXTENSIONS: Record<string, string> = {
  bash: 'sh',
  diff: 'diff',
  go: 'go',
  javascript: 'js',
  json: 'json',
  jsx: 'jsx',
  markdown: 'md',
  openqasm: 'qasm',
  python: 'py',
  rust: 'rs',
  shellscript: 'sh',
  sql: 'sql',
  text: 'txt',
  tsx: 'tsx',
  typescript: 'ts',
  yaml: 'yaml',
};

function codeLanguage(value: string): CodeLanguage {
  return (
    LANGUAGE_ALIASES[value.trim().toLowerCase()] ??
    resolveCodeLanguage(value) ??
    ('text' as CodeLanguage)
  );
}

function fileExtension(language: string): string {
  return FILE_EXTENSIONS[codeLanguage(language)] ?? 'txt';
}

/**
 * Lazily loaded syntax-highlighted view for code-bearing A2UI components
 * (`clio.code.v1` AND `clio.diff.v1` — both render through this one view,
 * `kernel-catalog.tsx`'s `RenderedCode`/`ClioDiffView`, so both inherit every
 * affordance added here with no further wiring).
 *
 * G0 row: "copy; download the file or patch; full screen; Reference this (a
 * selected line range)." A selected-range reference is not implemented here
 * (no line-selection UI exists yet) — `buildReference` describes the WHOLE
 * file/diff instead, a still-honest, non-degenerate default.
 */
export function ClioA2UICodeView({
  accessibility,
  code,
  language,
  title,
}: {
  accessibility?: A2UIAccessibility;
  code: string;
  language: string;
  title?: string;
}) {
  const [fullscreen, setFullscreen] = useSurfaceFullScreen();
  const heading = title || language;
  const filenameStem = filenameStemFromTitle(heading);

  const buildReference = (): DataZoneReference => {
    const lineCount = code.split('\n').length;
    return buildZoneReference({
      componentLabel: heading,
      datasetLabel: language,
      filters: [],
      previewColumns: [],
      previewRows: [],
      query: { code, language },
      zoneDescription:
        language === 'diff'
          ? plural(lineCount, { one: 'the whole diff (# line)', other: 'the whole diff (# lines)' })
          : plural(lineCount, {
              one: 'the whole file (# line)',
              other: 'the whole file (# lines)',
            }),
    });
  };

  const capabilities: SurfaceCapabilities = {
    buildReference,
    exportFormats: [
      {
        id: 'file',
        label: language === 'diff' ? t`Patch file` : t`Source file`,
        run: () => downloadText(code, 'text/plain', `${filenameStem}.${fileExtension(language)}`),
      },
    ],
    fullScreen: { isOpen: fullscreen, onToggle: () => setFullscreen(!fullscreen) },
    onCopy: () => copyTextToClipboard(code),
  };

  return (
    <SurfaceFullScreenHost
      fullscreen={fullscreen}
      headerExtra={<SurfaceToolbar capabilities={capabilities} floating={false} />}
      onOpenChange={setFullscreen}
      title={heading}
    >
      <CodeBlock
        {...a2uiAccessibilityProps(accessibility)}
        className={
          fullscreen
            ? 'flex h-full flex-col [&>div:last-child]:min-h-0 [&>div:last-child]:flex-1'
            : undefined
        }
        code={code}
        language={codeLanguage(language)}
        showLineNumbers
      >
        <CodeBlockHeader>
          <CodeBlockTitle>
            <FileCode2Icon aria-hidden="true" className="size-3.5" />
            <CodeBlockFilename>{heading}</CodeBlockFilename>
          </CodeBlockTitle>
          <CodeBlockActions>
            {!fullscreen ? <SurfaceToolbar capabilities={capabilities} /> : null}
          </CodeBlockActions>
        </CodeBlockHeader>
      </CodeBlock>
    </SurfaceFullScreenHost>
  );
}
