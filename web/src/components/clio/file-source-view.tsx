import { useCallback, useContext, useMemo, useState } from 'react';
import { WrapTextIcon } from 'lucide-react';
import { CodeBlock, HANGING_SOURCE_WRAP } from '@clio/view-kit/react/code-block';
import { languageForPath } from '@clio/view-kit/react/code-language';
import {
  defaultSourceWrap,
  readRememberedWrap,
  sourceWrapTypeKey,
  writeRememberedWrap,
} from '@/lib/source-wrap';
import { cn } from '@clio/view-kit/react/cn';
import { FileSourceOptions } from '@clio/view-kit/a2ui/file-viewer-context';
import { useFileViewerActions } from '@clio/view-kit/a2ui/file-viewer-action-context';
import { isLargeSource } from '@clio/view-kit/markdown/large-source';
import { VirtualSourceLines } from './virtual-source-lines';
import { ToolbarAction, ViewerToolbarContent } from '@clio/view-kit/react/viewer-toolbar';
import { ViewerToolbarHost } from '@clio/view-kit/react/viewer-toolbar-context';
import { t } from '@lingui/core/macro';

const DELIMITED = /\.(?:csv|tsv)$/iu;

/** A delimited file's first line names its columns; the source draws it faint, as the frame spec does. */
const HEADER_ROW_CLASS =
  '[&_code>span:first-child]:text-faint [&_code>span:first-child_span]:text-faint!';

/** Source has logical numbered lines, one scroll owner, and no nested title or actions. */
export function FileSourceView({
  name,
  content,
  language = languageForPath(name),
  label,
}: {
  name: string;
  content: string;
  language?: Parameters<typeof CodeBlock>[0]['language'];
  label?: string;
}) {
  const headerRow = DELIMITED.test(name);
  const options = useContext(FileSourceOptions);
  const typeKey = useMemo(() => sourceWrapTypeKey(name), [name]);
  const [override, setOverride] = useState<{ key: string; wrap: boolean } | null>(null);
  const wrap =
    (override?.key === typeKey ? override.wrap : readRememberedWrap(typeKey)) ??
    defaultSourceWrap();
  const toggleWrap = useCallback(() => {
    const next = !wrap;
    writeRememberedWrap(typeKey, next);
    setOverride({ key: typeKey, wrap: next });
    options?.setWrap(next);
  }, [options, typeKey, wrap]);
  // In a frame bar, Wrap is a visible Format toggle (frame-bar 05); elsewhere it joins the menu.
  const toolbar = useContext(ViewerToolbarHost);
  const actions = useMemo(
    () =>
      options && !toolbar
        ? [
            {
              kind: 'view' as const,
              label: t`Wrap long lines`,
              icon: WrapTextIcon,
              selected: wrap,
              onSelect: toggleWrap,
            },
          ]
        : [],
    [options, toolbar, toggleWrap, wrap],
  );
  useFileViewerActions(actions);
  const large = useMemo(() => isLargeSource(content), [content]);
  const wrapToggle =
    options && toolbar ? (
      <ViewerToolbarContent>
        <ToolbarAction
          aria-pressed={wrap}
          label={wrap ? t`Stop wrapping long lines` : t`Wrap long lines`}
          onClick={toggleWrap}
        >
          <WrapTextIcon aria-hidden="true" />
        </ToolbarAction>
      </ViewerToolbarContent>
    ) : null;
  // Highlighting tokenizes and mounts every line; large files list only the lines in view.
  if (large)
    return (
      <>
        {wrapToggle}
        <VirtualSourceLines
          role="region"
          aria-label={label || t`Source of ${name}`}
          className="h-full"
          data-comment-text="source"
          content={content}
          headerRow={headerRow}
          language={language}
          wrap={wrap}
        />
      </>
    );
  return (
    <>
      {wrapToggle}
      <CodeBlock
        role="region"
        aria-label={label || t`Source of ${name}`}
        code={content}
        language={language}
        showLineNumbers
        data-comment-text="source"
        data-header-row={headerRow ? '' : undefined}
        className={cn(
          // Flush on the page, as the frame spec draws source: no filled panel.
          'h-full min-h-0 min-w-0 rounded-none border-0 bg-transparent [&_pre]:bg-transparent! [&_:is(pre,code)]:text-label [&_:is(pre,code)]:leading-[1.65]',
          wrap
            ? HANGING_SOURCE_WRAP
            : '[&_pre]:w-max [&_pre]:min-w-full [&_pre]:whitespace-pre [&_pre]:[overflow-wrap:normal]',
          headerRow && HEADER_ROW_CLASS,
        )}
      />
    </>
  );
}
