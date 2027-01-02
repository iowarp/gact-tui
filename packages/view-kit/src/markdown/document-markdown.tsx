import { useState, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import {
  DOCUMENT_MARKDOWN_CLASS_NAME,
  READ_TYPE_SCALE,
  normalizeConvertedMarkdown,
} from '../a2ui/document-markdown.js';
import { cn } from '../react/cn.js';
import { documentPictureAddress } from './document-addresses.js';
import { MarkdownText } from './markdown-text.js';
import { ph, t } from '@lingui/core/macro';

const FRONT_MATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/u;

/** A Markdown file's front matter, which is no text of it, and the text. */
export function documentParts(content: string): { metadata?: string; body: string } {
  const found = FRONT_MATTER.exec(content);
  const body = normalizeConvertedMarkdown(found ? content.slice(found[0].length) : content);
  return found ? { metadata: found[1], body } : { body };
}

/** The look of a Markdown document's text, wherever it is read. */
export const DOCUMENT_TEXT_CLASS_NAME = cn(DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE);

function DocumentLink({ href, children, node: _node }: ComponentProps<'a'> & ExtraProps) {
  return (
    <a
      className="wrap-anywhere font-medium text-link underline"
      href={href}
      {...(href?.startsWith('#') ? {} : { rel: 'noreferrer', target: '_blank' })}
    >
      {children}
    </a>
  );
}

function DocumentPicture({ src, alt, node: _node, ...props }: ComponentProps<'img'> & ExtraProps) {
  const [missing, setMissing] = useState(false);
  const address = documentPictureAddress(src) ?? src;
  if (missing)
    return (
      <span className="text-xs text-muted-foreground" role="note">
        {t`Picture unavailable: ${ph({ alt: alt || String(address) })}`}
      </span>
    );
  return <img {...props} alt={alt} onError={() => setMissing(true)} src={address} />;
}

/**
 * A Markdown document as CLIO's reading view shows it: formulas, diagrams, tables, task lists,
 * footnotes and coloured code, with the front matter left out of the text. The pictures it names
 * are read from beside the page, or by the `img` of `components`
 * (see `documentPictureAddress`).
 */
export function DocumentMarkdown({
  children,
  className,
  components,
}: {
  children: string;
  className?: string;
  components?: ComponentProps<typeof MarkdownText>['components'];
}): ReactNode {
  return (
    <MarkdownText
      asDocument
      className={cn(DOCUMENT_TEXT_CLASS_NAME, className)}
      components={{ a: DocumentLink, img: DocumentPicture, ...components }}
    >
      {documentParts(children).body}
    </MarkdownText>
  );
}
