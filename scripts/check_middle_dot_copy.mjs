import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

// Product rule: the UI never shows a middle dot (U+00B7). Separate metadata with
// commas, parentheses, a colon or layout gaps instead. Scans the shipped sources
// of web/src, packages/core/src and packages/view-kit/src (tests and fixtures excluded):
//   - the character itself fails anywhere outside a comment;
//   - an escape (\u00b7, &middot;, ...) fails in a string, template or JSX text,
//     unless the literal is a pattern that reads incoming text: a regular
//     expression, or the search argument of replace/split/includes/indexOf/
//     startsWith/endsWith.

const root = resolve(import.meta.dirname, '..');
const roots = ['web/src', 'packages/core/src', 'packages/view-kit/src'].map((from) =>
  resolve(root, from),
);
const SOURCE = /\.(?:[cm]?[jt]sx?|css|html)$/u;
const SCRIPT = /\.[cm]?[jt]sx?$/u;
const EXCLUDED = /(?:\.test\.|\.spec\.|[\\/]__tests__[\\/]|[\\/]src[\\/]test(?:-fixtures)?[\\/])/u;
const MIDDLE_DOT = '\u00b7';
const ESCAPED = /\\u00b7|\\u\{0*b7\}|\\xb7|&middot;|&#0*183;|&#x0*b7;/iu;
const COMMENT = /^\s*(?:\/\/|\/\*|\*|\{\s*\/\*)/u;
const SEARCH_CALLS = new Set(['replace', 'replaceAll', 'split', 'includes', 'indexOf', 'startsWith', 'endsWith']);

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return SOURCE.test(entry.name) && !EXCLUDED.test(path) ? [path] : [];
  });
}

function isSearchArgument(node) {
  const call = node.parent;
  return Boolean(
    call &&
      ts.isCallExpression(call) &&
      call.arguments[0] === node &&
      ts.isPropertyAccessExpression(call.expression) &&
      SEARCH_CALLS.has(call.expression.name.text),
  );
}

/** Lines where a script writes an escaped middle dot into text it shows. */
function escapedInScript(source, fileName) {
  const kind = /x$/u.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const lines = [];
  const visit = (node) => {
    const text =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node) || ts.isJsxText(node)
        ? node.getText(sourceFile)
        : undefined;
    if (text !== undefined && ESCAPED.test(text) && !isSearchArgument(node)) {
      lines.push(sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return lines;
}

const files = roots.flatMap(sources);
const failures = [];
if (files.length <= 100) failures.push(`Expected to scan over 100 source files, found ${files.length}.`);

for (const path of files) {
  const file = relative(root, path).split('\\').join('/');
  const source = readFileSync(path, 'utf8');
  const lines = source.split('\n');
  lines.forEach((line, index) => {
    if (!COMMENT.test(line) && line.includes(MIDDLE_DOT)) {
      failures.push(`${file}:${index + 1}: ${line.trim()}\n  Replace the middle dot with commas, parentheses, a colon or layout gaps.`);
    }
  });
  const escaped = SCRIPT.test(path)
    ? escapedInScript(source, path)
    : lines.flatMap((line, index) => (!COMMENT.test(line) && ESCAPED.test(line) ? [index + 1] : []));
  for (const line of escaped) {
    failures.push(`${file}:${line}: ${lines[line - 1].trim()}\n  Escaped middle dot in shown text.`);
  }
}

if (failures.length) {
  console.error(`Middle-dot copy check failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`Middle-dot copy check passed for ${files.length} source files.`);