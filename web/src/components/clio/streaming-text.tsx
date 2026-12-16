import { memo, startTransition, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type HTMLAttributes } from 'react';
import { LightFenceCard, LightMarkdownBlock } from '@/components/ai-elements/markdown';
import { cn } from '@/lib/utils';
import { ContentMarkdown } from './content-markdown';
import { getLiveStreamingText, splitStreamingMarkdown, subscribeLiveStreamingText } from './streaming-text-model';

export interface ClioStreamingTextProps extends HTMLAttributes<HTMLDivElement> {
  text: string;
  active?: boolean;
  liveKey?: string;
}

const CURSOR = (
  <span
    aria-hidden="true"
    data-slot="stream-cursor"
    className="clio-stream-cursor ml-1 inline-block h-[1.05em] w-0.5 rounded-sm bg-primary align-[-0.15em] shadow-[0_0_12px_var(--primary)] motion-reduce:animate-none"
  />
);

// Blocks completing mid-stream keep their zero-reflow light layout on that frame and
// upgrade to full ContentMarkdown (links, math, code actions, Shiki worker) inside a
// concurrent transition so large lists or code fences never block a streaming frame.
const CompletedBlock = memo(({ text, defer }: { text: string; defer: boolean }) => {
  const [rich, setRich] = useState(!defer);
  useEffect(() => {
    if (!rich) startTransition(() => setRich(true));
  }, [rich]);
  return (
    <div className="[contain:layout_style]">
      {rich ? <ContentMarkdown>{text}</ContentMarkdown> : <LightMarkdownBlock text={text} />}
    </div>
  );
});

const noopSubscribe = () => () => undefined;

export function ClioStreamingText({ text, active, liveKey, className, ...props }: ClioStreamingTextProps) {
  const subscribe = useCallback(
    (cb: () => void) => (active && liveKey ? subscribeLiveStreamingText(liveKey, cb) : noopSubscribe()),
    [active, liveKey],
  );
  const liveText = useSyncExternalStore(
    subscribe,
    () => (active && liveKey ? getLiveStreamingText(liveKey) : undefined),
    () => undefined,
  );
  const resolvedText = liveText ?? text;
  const { completed, tail, openFence } = useMemo(
    () => splitStreamingMarkdown(resolvedText, Boolean(active)),
    [active, resolvedText],
  );
  return (
    <div
      aria-busy={active || undefined}
      aria-live={active ? 'polite' : undefined}
      className={cn('relative space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', className)}
      {...props}
    >
      {completed.map((block, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- append-only completed blocks keep identity across frames.
        <CompletedBlock defer={Boolean(active)} key={index} text={block} />
      ))}
      {openFence ? (
        <LightFenceCard code={openFence.code} cursor={CURSOR} language={openFence.language} />
      ) : tail ? (
        <div className="relative [contain:layout_style]" data-slot="stream-tail">
          <LightMarkdownBlock cursor={active ? CURSOR : undefined} text={tail} />
        </div>
      ) : active && resolvedText.length > 0 ? (
        CURSOR
      ) : null}
    </div>
  );
}
