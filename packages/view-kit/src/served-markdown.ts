/**
 * What a page gets at `@clio/view-kit-markdown.js`: CLIO's own rendering of a Markdown document,
 * with its formulas, diagrams, tables, footnotes and coloured code. The app's reading view is made
 * of it, and clio-agent prints a Markdown file to PDF from it (`printMarkdown`), so a file looks
 * the same in each. A page links `view-kit-markdown.css`, which contains `view-kit-react.css`'s
 * tokens. What draws formulas and diagrams loads with the first one.
 */
import './view-kit-markdown.css';

export { documentPictureAddress } from './markdown/document-addresses.js';
export { DocumentDiagram } from './markdown/document-diagram.js';
export {
  DOCUMENT_TEXT_CLASS_NAME,
  DocumentMarkdown,
  documentParts,
} from './markdown/document-markdown.js';
export { MarkdownText } from './markdown/markdown-text.js';
export { printMarkdown, type PrintGap } from './markdown/print.js';
