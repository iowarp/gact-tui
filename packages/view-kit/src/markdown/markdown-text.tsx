import { cjk } from '@streamdown/cjk';
import {
  Children,
  cloneElement,
  isValidElement,
  type ComponentProps,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { defaultRemarkPlugins, Streamdown, type ExtraProps } from 'streamdown';
import { ExternalLink } from '../a2ui/external-link.js';
import { deferredModule } from './deferred-chunk.js';
import { TERMINAL_FENCES } from './terminal-command.js';
import {
  isCodeOnlyCell,
  isCompactValueCell,
  isProseCell,
  splitHyphenatedTokens,
} from './markdown-cells.js';
import { normalizeLiteralStarsInStrong } from './markdown-literal-stars.js';
import { pendingMathPlugin } from './pending-math.js';
import {
  normalizeMathMarkdown,
  parseMathMarkdownBlocks,
  remarkStandardMath,
} from './remark-standard-math.js';
import { hintProps } from '../react/hover-hint.js';
import { cn } from '../react/cn.js';
import { documentRehypePlugins } from './document-addresses.js';
import { DocumentDiagram } from './document-diagram.js';
import { ShellCodeBlock } from './run-in-terminal.js';
import { markdownCode } from './markdown-code.js';

type MathPlugin = typeof import('@streamdown/math').math;

// KaTeX is most of the markdown renderer's weight and most text has no math, so it
// loads when the first text with math syntax renders (or while the app is idle).
// Until then each formula is a faint box of about its size, never its TeX source.
const mathChunk = deferredModule(() => import('@streamdown/math').then((module) => module.math));
const MATH_SYNTAX = /\$|\\[([]|\\begin\{/u;
const basePlugins = {
  cjk,
  code: markdownCode,
  renderers: [{ component: ShellCodeBlock, language: [...TERMINAL_FENCES] }],
};
/** A document has its diagrams in the text; a message's are shown as what the agent wrote. */
const documentPlugins = {
  ...basePlugins,
  renderers: [...basePlugins.renderers, { component: DocumentDiagram, language: ['mermaid'] }],
};
const pendingPlugins = { ...basePlugins, math: pendingMathPlugin };
const pendingDocumentPlugins = { ...documentPlugins, math: pendingMathPlugin };
type MathPlugins = typeof basePlugins & { math: MathPlugin };
let mathPlugins: { text: MathPlugins; document: MathPlugins } | undefined;
/** The same objects each time: Streamdown renders again for others. */
const pluginsWith = (math: MathPlugin) =>
  (mathPlugins ??= { text: { ...basePlugins, math }, document: { ...documentPlugins, math } });

/** Load what draws formulas, for a page that is finished only once they are drawn. */
export const loadMath = (): Promise<MathPlugin> => mathChunk.load();

function useMathPlugins(needed: boolean, asDocument: boolean) {
  const [math, setMath] = useState(() => mathChunk.loaded());
  useEffect(() => {
    if (!needed || math) return;
    let current = true;
    mathChunk.load().then(
      (plugin) => {
        if (current) setMath(plugin);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [needed, math]);
  if (!math) return asDocument ? pendingDocumentPlugins : pendingPlugins;
  const plugins = pluginsWith(math);
  return asDocument ? plugins.document : plugins.text;
}

/**
 * Streamdown's own default anchor is a plain `target="_blank"` `<a>` — the
 * same one the desktop shell's opener plugin fails to intercept correctly
 * once its scope is narrower than the link (see `ExternalLink`). Overriding
 * `a` here routes every markdown link through the one path instead, without
 * requiring every caller of `MarkdownText` to opt in.
 */
function MarkdownLink({
  className,
  href,
  node: _node,
  title,
  ...props
}: ComponentProps<'a'> & ExtraProps) {
  if (!href) return <a {...props} {...hintProps(title)} />;
  return (
    <ExternalLink
      {...props}
      data-hint={title}
      className={cn('wrap-anywhere font-medium text-link underline', className)}
      href={href}
    />
  );
}

const streamdownComponents = {
  a: MarkdownLink,
  ol: MarkdownOrderedList,
  td: MarkdownTableCell,
  th: MarkdownTableHeaderCell,
};

const INLINE_PROTECT_TAGS = new Set([
  'b',
  'code',
  'del',
  'em',
  'i',
  'mark',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
]);

type ProtectableElementProps = {
  children?: ReactNode;
  className?: string;
  node?: { tagName?: string };
};

function inlineElementTag(element: ReactElement<ProtectableElementProps>): string | undefined {
  if (typeof element.type === 'string') return element.type;
  return typeof element.props.node?.tagName === 'string' ? element.props.node.tagName : undefined;
}

function protectNodes(children: ReactNode): { changed: boolean; node: ReactNode } {
  let changed = false;
  const mapped = Children.map(children, (child) => {
    if (typeof child === 'string') {
      if (!child.includes('-')) return child;
      const parts = splitHyphenatedTokens(child);
      if (parts.length === 1 && !parts[0].nowrap) return child;
      changed = true;
      return parts.map((part, index) =>
        part.nowrap ? (
          <span className="whitespace-nowrap" key={index}>
            {part.text}
          </span>
        ) : (
          part.text
        ),
      );
    }
    if (isValidElement<ProtectableElementProps>(child)) {
      const tag = inlineElementTag(child);
      if (
        tag &&
        INLINE_PROTECT_TAGS.has(tag) &&
        child.props.children !== undefined &&
        !(
          typeof child.props.className === 'string' &&
          child.props.className.includes('whitespace-nowrap')
        )
      ) {
        const inner = protectNodes(child.props.children);
        if (!inner.changed) return child;
        changed = true;
        return cloneElement(child, undefined, inner.node);
      }
    }
    return child;
  });
  return { changed, node: changed ? mapped : children };
}

function protectHyphenatedTokens(children: ReactNode): ReactNode {
  return protectNodes(children).node;
}

/** Streamdown's table header cell: wraps multi-word titles while keeping hyphenated tokens whole. */
function MarkdownTableHeaderCell({
  children,
  className,
  node: _node,
  ...props
}: ComponentProps<'th'> & ExtraProps) {
  return (
    <th
      {...props}
      className={cn('px-4 py-2 text-left font-semibold text-sm whitespace-normal', className)}
      data-streamdown="table-header-cell"
    >
      {protectHyphenatedTokens(children)}
    </th>
  );
}

/** Streamdown's table cell, tagged for code/value nowrap and prose minimum measure. */
function MarkdownTableCell({
  children,
  className,
  node,
  ...props
}: ComponentProps<'td'> & ExtraProps) {
  const codeOnly = isCodeOnlyCell(node?.children);
  const compactValue = !codeOnly && isCompactValueCell(node?.children);
  const proseCell = !codeOnly && !compactValue && isProseCell(node?.children);
  return (
    <td
      {...props}
      className={cn('px-4 py-2 text-sm', className)}
      data-code-only={codeOnly ? '' : undefined}
      data-compact-value={compactValue ? '' : undefined}
      data-prose-cell={proseCell ? '' : undefined}
      data-streamdown="table-cell"
    >
      {codeOnly || compactValue ? children : protectHyphenatedTokens(children)}
    </td>
  );
}

/**
 * Streamdown's ordered list, plus the digit count of its widest marker
 * (`start` + items − 1). An outside "100." needs a wider gutter than "9.",
 * and CSS can't add a `start` attribute to an item count.
 */
function MarkdownOrderedList({
  className,
  node,
  start,
  style,
  ...props
}: ComponentProps<'ol'> & ExtraProps) {
  const items = node?.children.filter(
    (child) => child.type === 'element' && child.tagName === 'li',
  ).length;
  const first = typeof start === 'number' && Number.isFinite(start) ? start : 1;
  const digits = String(Math.abs(Math.trunc(Math.max(first, first + (items ?? 1) - 1)))).length;
  return (
    <ol
      {...props}
      className={cn('list-inside list-decimal whitespace-normal', className)}
      data-marker-digits={digits > 1 ? digits : undefined}
      data-streamdown="ordered-list"
      start={start}
      style={digits > 1 ? ({ ...style, '--marker-digits': digits } as CSSProperties) : style}
    />
  );
}

/**
 * CLIO's Markdown, in messages, documents and prints. `asDocument` draws it as a file a person
 * reads: with its diagrams, and with the pictures beside it (see `documentPictureAddress`).
 */
export function MarkdownText({
  asDocument = false,
  components,
  isAnimating = false,
  parseIncompleteMarkdown,
  remarkPlugins,
  ...props
}: ComponentProps<typeof Streamdown> & { asDocument?: boolean }) {
  const markdown =
    typeof props.children === 'string'
      ? normalizeLiteralStarsInStrong(normalizeMathMarkdown(props.children))
      : props.children;
  const plugins = useMathPlugins(
    typeof markdown !== 'string' || MATH_SYNTAX.test(markdown),
    asDocument,
  );
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const labelTitleOnlyControls = () => {
      for (const button of root.querySelectorAll<HTMLButtonElement>(
        'button[title]:not([aria-label])',
      )) {
        if (button.textContent?.trim()) continue;
        const title = button.title.trim();
        if (title) button.setAttribute('aria-label', title);
      }
    };

    labelTitleOnlyControls();
    const observer = new MutationObserver(labelTitleOnlyControls);
    observer.observe(root, {
      attributeFilter: ['title'],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="contents" ref={rootRef}>
      <Streamdown
        // Streamdown memoises blocks by content, so math arriving needs one remount.
        key={plugins.math === pendingMathPlugin ? 'pending' : 'math'}
        components={{ ...streamdownComponents, ...components }}
        isAnimating={isAnimating}
        // Only run Streamdown's incomplete-markdown repair (remend) while a
        // message is actively streaming; finished prose, reasoning, and history
        // render as standard CommonMark so literal stars (CO₂*, x * y, p* < 0.05)
        // never get synthetic closing `*` / `***` appended.
        parseIncompleteMarkdown={parseIncompleteMarkdown ?? Boolean(isAnimating)}
        plugins={plugins}
        parseMarkdownIntoBlocksFn={parseMathMarkdownBlocks}
        remarkPlugins={[
          ...(remarkPlugins ?? Object.values(defaultRemarkPlugins)),
          remarkStandardMath,
        ]}
        {...(asDocument ? { rehypePlugins: documentRehypePlugins } : {})}
        {...props}
      >
        {markdown}
      </Streamdown>
    </div>
  );
}
