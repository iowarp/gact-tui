import type { ViewContext } from '@clio/core/v3';
import { createRoot } from 'react-dom/client';
import { isHighlighting } from '../react/code-block.js';
import { applyTheme } from '../theme.js';
import { followPageLanguage } from '../page/i18n.js';
import { DocumentMarkdown } from './document-markdown.js';
import { loadMath } from './markdown-text.js';

/** A part of the document that its print shows as source. */
export interface PrintGap {
  kind: 'diagram' | 'formula';
  reason: string;
}

/** How long the page has to stay as it is before it counts as finished. Unit: ms. */
const QUIET_MS = 150;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait until everything that is drawn after the text is: formulas, diagrams, colours, pictures. */
async function finished(root: HTMLElement): Promise<void> {
  let changed = performance.now();
  const observer = new MutationObserver(() => {
    changed = performance.now();
  });
  observer.observe(root, { attributes: true, childList: true, subtree: true });
  const busy = () =>
    !root.firstElementChild ||
    root.querySelector('[data-math-pending], [data-diagram="pending"]') !== null ||
    isHighlighting() ||
    [...root.querySelectorAll('img')].some((image) => !image.complete) ||
    performance.now() - changed < QUIET_MS;
  while (busy()) await wait(50);
  observer.disconnect();
  await document.fonts.ready;
}

/**
 * Put a Markdown document on a page that is printed: the reading view's own rendering, on white
 * paper. It answers when all of it is drawn, with what could not be.
 */
export async function printMarkdown(
  root: HTMLElement,
  content: string,
  { theme, locale }: Pick<ViewContext, 'theme' | 'locale'>,
): Promise<PrintGap[]> {
  applyTheme({ theme, locale });
  followPageLanguage();
  await loadMath();
  root.classList.add('clio-print');
  createRoot(root).render(
    <div data-slot="printed-document">
      <DocumentMarkdown>{content}</DocumentMarkdown>
    </div>,
  );
  await finished(root);
  // Nobody can open what is closed on paper.
  for (const closed of root.querySelectorAll('details')) closed.open = true;
  await finished(root);
  for (const table of root.querySelectorAll('table'))
    if (table.parentElement && table.offsetWidth > table.parentElement.clientWidth + 1)
      table.dataset['tooWide'] = '';
  return [
    ...[...root.querySelectorAll<HTMLElement>('[data-diagram="failed"]')].map(
      ({ dataset }): PrintGap => ({ kind: 'diagram', reason: dataset['diagramError'] ?? '' }),
    ),
    ...[...root.querySelectorAll<HTMLElement>('.katex-error')].map(
      (element): PrintGap => ({ kind: 'formula', reason: element.title }),
    ),
  ];
}
