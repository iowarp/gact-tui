import { useMarkdownRenderer } from '@a2ui/react/v0_9';
import { useEffect, useState, type ComponentProps } from 'react';
import { cn } from '@clio/view-kit/react/cn';

type MarkdownRenderer = NonNullable<ReturnType<typeof useMarkdownRenderer>>;

interface Rendered {
  source: string;
  renderer: MarkdownRenderer;
  html: string;
}

interface A2uiMarkdownBodyProps extends Omit<ComponentProps<'div'>, 'children'> {
  text: string;
}

/**
 * A body Text through the surface's Markdown renderer, as the basic catalog's
 * own Text renders it: the plain text until the HTML is ready, or when no
 * renderer is configured. The other props (a tooltip trigger's ref and
 * handlers) reach the div.
 */
export function A2uiMarkdownBody({ text, className, ...divProps }: A2uiMarkdownBodyProps) {
  const renderer = useMarkdownRenderer();
  const [rendered, setRendered] = useState<Rendered | null>(null);
  useEffect(() => {
    if (!renderer) return;
    let active = true;
    renderer(text)
      .then((html) => {
        if (active) setRendered({ source: text, renderer, html });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [text, renderer]);
  const html =
    renderer && rendered?.source === text && rendered.renderer === renderer ? rendered.html : null;
  if (html === null) {
    return (
      <div {...divProps} className={cn(className, 'no-markdown-renderer')}>
        {text}
      </div>
    );
  }
  return <div {...divProps} className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
