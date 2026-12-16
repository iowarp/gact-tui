import { Fragment, memo, startTransition, useEffect, useRef, useState, type ReactNode } from 'react';
import { deferredModule } from '@/lib/deferred-chunk';
import { splitStreamingMarkdown } from '@/components/clio/streaming-text-model';
import { cn } from '@/lib/utils';
import type { StreamdownMarkdownProps } from './markdown-streamdown';

const streamdownChunk = deferredModule(() => import('./markdown-streamdown').then((m) => m.default));
const INLINE_TOKEN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/gu;
const FENCE_BLOCK = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?\n([\s\S]*?)(?:\r?\n {0,3}\1[ \t]*)?$/u;
const LINE_CLASS =
  'block before:content-[counter(line)] before:inline-block before:[counter-increment:line] before:text-right before:text-muted-foreground/50 before:font-mono before:select-none';

const updateCodeScrollCue = (el: HTMLElement) => {
  const left = el.scrollLeft > 1;
  const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
  el.tabIndex = left || right ? 0 : -1;
  el.dataset.scrollOverflow = left && right ? 'both' : right ? 'right' : left ? 'left' : '';
  el.style.maskImage =
    left && right
      ? 'linear-gradient(to right, transparent 0, #000 18px, #000 calc(100% - 28px), transparent 100%)'
      : right
        ? 'linear-gradient(to right, #000 0, #000 calc(100% - 28px), transparent 100%)'
        : left
          ? 'linear-gradient(to right, transparent 0, #000 18px, #000 100%)'
          : '';
  const shadows = [
    left && 'inset 12px 0 10px -10px color-mix(in oklch, var(--foreground) 28%, transparent)',
    right && 'inset -14px 0 12px -10px color-mix(in oklch, var(--foreground) 28%, transparent)',
  ].filter(Boolean);
  el.style.boxShadow = shadows.join(', ');
};

/** Bind keyboard-scroll focus and edge fade/shadow cues to code block bodies under `root`. */
export function bindCodeScrollCues(root: HTMLElement) {
  const bound = new Map<HTMLElement, () => void>();
  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          for (const e of entries) updateCodeScrollCue(e.target as HTMLElement);
        })
      : null;
  const sync = () => {
    const els = root.matches('[data-streamdown="code-block-body"]')
      ? [root]
      : [...root.querySelectorAll<HTMLElement>('[data-streamdown="code-block-body"]')];
    for (const el of els) {
      if (!bound.has(el)) {
        const onScroll = () => updateCodeScrollCue(el);
        el.addEventListener('scroll', onScroll, { passive: true });
        ro?.observe(el);
        bound.set(el, () => {
          el.removeEventListener('scroll', onScroll);
          ro?.unobserve(el);
        });
      }
      updateCodeScrollCue(el);
    }
  };
  sync();
  return {
    sync,
    disconnect: () => {
      for (const cleanup of bound.values()) cleanup();
      bound.clear();
      ro?.disconnect();
    },
  };
}

const renderInline = (line: string) =>
  line.split(INLINE_TOKEN).map((part, i) => {
    // oxlint-disable react/no-array-index-key -- positional inline tokens in transient/initial markdown.
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`'))
      return <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm" data-streamdown="inline-code" key={i}>{part.slice(1, -1)}</code>;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**'))
      return <strong className="font-semibold" data-streamdown="strong" key={i}>{part.slice(2, -2)}</strong>;
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
    // oxlint-enable react/no-array-index-key
  });

const LightListItem = memo(({ text, cursor }: { text: string; cursor?: ReactNode }) => (
  <li data-streamdown="list-item">{renderInline(text)}{cursor}</li>
));

export function LightFenceCard({ language, code, cursor }: { language?: string; code: string; cursor?: ReactNode }) {
  const lang = language || '';
  const lines = code.replace(/\n+$/u, '').split('\n');
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    return bindCodeScrollCues(el).disconnect;
  }, []);
  useEffect(() => {
    if (bodyRef.current) updateCodeScrollCue(bodyRef.current);
  }, [code]);
  return (
    <div
      className="my-4 flex w-full flex-col rounded-xl border border-border bg-sidebar [contain:layout_style]"
      data-language={lang}
      data-streamdown="code-block"
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 200px' }}
    >
      <div className="flex h-8 items-center text-xs text-muted-foreground" data-language={lang} data-streamdown="code-block-header">
        <span className="ml-1 font-mono lowercase">{lang}</span>
      </div>
      <div
        className="overflow-x-auto text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        data-language={lang}
        data-streamdown="code-block-body"
        ref={bodyRef}
      >
        <pre>
          <code className="[counter-increment:line_0] [counter-reset:line]">
            {lines.map((line, i) => (
              // oxlint-disable-next-line react/no-array-index-key -- positional source lines.
              <span className={LINE_CLASS} key={i}>{line === '' ? '\n' : line}{i === lines.length - 1 ? cursor : null}</span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}

/** Shared lightweight block renderer for live streaming tails and pre-Streamdown first paint. */
export function LightMarkdownBlock({ text, cursor }: { text: string; cursor?: ReactNode }) {
  const fence = FENCE_BLOCK.exec(text);
  if (fence) return <LightFenceCard code={fence[3] ?? ''} cursor={cursor} language={fence[2]?.trim().split(/\s+/u)[0]} />;
  const lines = text.split('\n');
  const heading = lines.length === 1 ? /^(#{1,6})\s+(.+)$/u.exec(lines[0]!) : null;
  if (heading) {
    const level = heading[1]!.length;
    const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return <Tag data-streamdown={`heading-${level}`}>{renderInline(heading[2]!)}{cursor}</Tag>;
  }
  const bullet = lines.every((l) => /^[-*+]\s+/u.test(l));
  const ordered = !bullet && lines.every((l) => /^\d+\.\s+/u.test(l));
  if (bullet || ordered) {
    const List = ordered ? 'ol' : 'ul';
    const prefix = ordered ? /^\d+\.\s+/u : /^[-*+]\s+/u;
    const digits = ordered ? String(lines.length).length : 0;
    return (
      <List className={ordered ? 'list-decimal whitespace-normal' : 'list-disc whitespace-normal'} data-marker-digits={digits > 1 ? digits : undefined} data-streamdown={ordered ? 'ordered-list' : 'unordered-list'}>
        {lines.map((line, i) => (
          // oxlint-disable-next-line react/no-array-index-key
          <LightListItem cursor={i === lines.length - 1 ? cursor : undefined} key={i} text={line.replace(prefix, '')} />
        ))}
      </List>
    );
  }
  return (
    <p className="whitespace-pre-wrap">
      {lines.map((line, i) => (
        // oxlint-disable-next-line react/no-array-index-key
        <Fragment key={i}>{i > 0 ? '\n' : null}{renderInline(line)}</Fragment>
      ))}
      {cursor}
    </p>
  );
}

export function MarkdownText(props: StreamdownMarkdownProps) {
  const [Renderer, setRenderer] = useState(() => streamdownChunk.loaded());
  useEffect(() => {
    if (Renderer) return;
    let live = true;
    const load = () => void streamdownChunk.load().then((mod) => { if (live) startTransition(() => setRenderer(() => mod)); }, () => undefined);
    const hasIdle = typeof requestIdleCallback === 'function';
    const id = hasIdle ? requestIdleCallback(load, { timeout: 600 }) : setTimeout(load, 150);
    return () => { live = false; if (hasIdle) cancelIdleCallback(id as number); else clearTimeout(id); };
  }, [Renderer]);
  if (Renderer) return <Renderer {...props} />;
  if (typeof props.children !== 'string') return null;
  return (
    <div className={cn('space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', props.className)}>
      {splitStreamingMarkdown(props.children, false).completed.map((block, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- transient first-paint fallback before Streamdown loads.
        <LightMarkdownBlock key={index} text={block} />
      ))}
    </div>
  );
}
