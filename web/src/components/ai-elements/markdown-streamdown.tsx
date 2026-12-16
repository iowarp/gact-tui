import { cjk } from '@streamdown/cjk';
import { type ComponentProps, type CSSProperties, useEffect, useRef, useState } from 'react';
import { defaultRemarkPlugins, Streamdown, type ExtraProps } from 'streamdown';
import { ExternalLink } from '@/components/ui/external-link';
import { deferredModule } from '@/lib/deferred-chunk';
import { isCodeOnlyCell } from '@/lib/markdown-cells';
import { normalizeLiteralStarsInStrong } from '@/lib/markdown-literal-stars';
import { pendingMathPlugin } from '@/lib/pending-math';
import {
  normalizeMathMarkdown,
  parseMathMarkdownBlocks,
  remarkStandardMath,
} from '@/lib/remark-standard-math';
import { hintProps } from '@/lib/hover-hint';
import { cn } from '@/lib/utils';
import { bindCodeScrollCues } from './markdown';
import { markdownCode } from './markdown-code';

type MathPlugin = typeof import('@streamdown/math').math;
const mathChunk = deferredModule(() => import('@streamdown/math').then((m) => m.math));
const MATH_SYNTAX = /\$|\\[([]|\\begin\{/u;
const pendingPlugins = { cjk, code: markdownCode, math: pendingMathPlugin };
let mathPlugins: { cjk: typeof cjk; code: typeof markdownCode; math: MathPlugin } | undefined;

function useMathPlugins(needed: boolean) {
  const [math, setMath] = useState(() => mathChunk.loaded());
  useEffect(() => {
    if (!needed || math) return;
    let current = true;
    mathChunk.load().then((p) => { if (current) setMath(p); }, () => undefined);
    return () => { current = false; };
  }, [needed, math]);
  if (!math) return pendingPlugins;
  return (mathPlugins ??= { cjk, code: markdownCode, math });
}

function MarkdownLink({ className, href, node: _node, title, ...props }: ComponentProps<'a'> & ExtraProps) {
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

function MarkdownTableCell({ className, node, ...props }: ComponentProps<'td'> & ExtraProps) {
  return (
    <td
      {...props}
      className={cn('px-4 py-2 text-sm', className)}
      data-code-only={isCodeOnlyCell(node?.children) ? '' : undefined}
      data-streamdown="table-cell"
    />
  );
}

function MarkdownOrderedList({ className, node, start, style, ...props }: ComponentProps<'ol'> & ExtraProps) {
  const items = node?.children.filter((c) => c.type === 'element' && c.tagName === 'li').length;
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

const streamdownComponents = { a: MarkdownLink, ol: MarkdownOrderedList, td: MarkdownTableCell };

export type StreamdownMarkdownProps = ComponentProps<typeof Streamdown> & {
  extraRemarkPlugins?: ComponentProps<typeof Streamdown>['remarkPlugins'];
};

export default function StreamdownMarkdown({
  components,
  extraRemarkPlugins,
  isAnimating = false,
  parseIncompleteMarkdown,
  remarkPlugins,
  ...props
}: StreamdownMarkdownProps) {
  const markdown =
    typeof props.children === 'string'
      ? normalizeLiteralStarsInStrong(normalizeMathMarkdown(props.children))
      : props.children;
  const plugins = useMathPlugins(typeof markdown !== 'string' || MATH_SYNTAX.test(markdown));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const cues = bindCodeScrollCues(root);
    const syncDom = () => {
      for (const b of root.querySelectorAll<HTMLButtonElement>('button[title]:not([aria-label])')) {
        if (!b.textContent?.trim() && b.title.trim()) b.setAttribute('aria-label', b.title.trim());
      }
      cues.sync();
    };
    syncDom();
    const observer = new MutationObserver(syncDom);
    observer.observe(root, { attributeFilter: ['title'], attributes: true, childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cues.disconnect();
    };
  }, []);

  return (
    <div className="contents" ref={rootRef}>
      <Streamdown
        key={plugins === pendingPlugins ? 'pending' : 'math'}
        components={{ ...streamdownComponents, ...components }}
        isAnimating={isAnimating}
        parseIncompleteMarkdown={parseIncompleteMarkdown ?? Boolean(isAnimating)}
        plugins={plugins}
        parseMarkdownIntoBlocksFn={parseMathMarkdownBlocks}
        remarkPlugins={[
          ...(remarkPlugins ?? Object.values(defaultRemarkPlugins)),
          ...(extraRemarkPlugins ?? []),
          remarkStandardMath,
        ]}
        {...props}
      >
        {markdown}
      </Streamdown>
    </div>
  );
}
