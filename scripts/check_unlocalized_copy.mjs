// Fails when interface copy in web/src is written as a bare string instead of
// going through the translation macros (`t`, `plural`, `<Trans>`; see docs/i18n.md).
//
// Copy is decided from the syntax tree, exactly:
//   - JSX text that contains a word;
//   - a string or template literal with a word given to a JSX copy attribute
//     (COPY_ATTRIBUTES), directly or through `?:`, `??` or `||`.
// Anything inside a translation macro or `<Trans>` is already a message. A string
// that is not copy (a protocol name, a unit symbol) carries an `i18n-ignore`
// comment with a reason on its line or the line above.
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

export const COPY_ATTRIBUTES = new Set([
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'alt',
  'title',
  'placeholder',
  'label',
  'description',
  'heading',
  'subtitle',
  'caption',
  'hint',
  'tooltip',
  'emptyLabel',
  'emptyText',
  'emptyMessage',
  'confirmLabel',
  'cancelLabel',
  'actionLabel',
  'ariaLabel',
]);

const IGNORE_MARK = 'i18n-ignore';
const TRANSLATION_CALLS = new Set(['t', 'msg', 'defineMessage', 'plural', 'select', 'selectOrdinal', 'ph', '_']);
const TRANSLATION_ELEMENTS = new Set(['Trans', 'Plural', 'Select', 'SelectOrdinal']);

/** Directories and files under web/src that hold no interface copy. */
const EXCLUDED_PREFIXES = ['web/src/test/', 'web/src/test-fixtures/', 'web/src/locales/', 'web/src/theme/'];
// Language names are written in their own language and never translated.
const EXCLUDED_FILES = new Set(['web/src/i18n/locales.ts']);

/** A word: two or more letters. A unit symbol beside a value ({version}, {n}s) is not. */
const hasLetter = (text) => /\p{L}{2,}/u.test(text);

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

export function insideTranslation(node) {
  for (let parent = node.parent; parent && !ts.isSourceFile(parent); parent = parent.parent) {
    if (ts.isCallExpression(parent) && TRANSLATION_CALLS.has(calleeName(parent.expression) ?? '')) return true;
    if (ts.isTaggedTemplateExpression(parent)) return true;
    const tag = ts.isJsxElement(parent)
      ? parent.openingElement.tagName.getText()
      : ts.isJsxSelfClosingElement(parent)
        ? parent.tagName.getText()
        : undefined;
    if (tag && TRANSLATION_ELEMENTS.has(tag)) return true;
  }
  return false;
}

/** The JSX attribute a literal lands in, through `?:`, `??`, `||` and parentheses. */
export function attributeOf(node) {
  let current = node;
  for (let parent = current.parent; parent; parent = current.parent) {
    const passesThrough =
      (ts.isConditionalExpression(parent) && parent.condition !== current) ||
      ts.isParenthesizedExpression(parent) ||
      (ts.isBinaryExpression(parent) &&
        parent.right === current &&
        [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind));
    if (!passesThrough) break;
    current = parent;
  }
  let site = current.parent;
  if (site && ts.isJsxExpression(site)) site = site.parent;
  return site && ts.isJsxAttribute(site) ? site.name.getText() : undefined;
}

export function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ');
}

function ignoredLines(source) {
  const ignored = new Set();
  source.split('\n').forEach((line, index) => {
    if (!line.includes(IGNORE_MARK)) return;
    ignored.add(index + 1);
    if (/^\s*(?:\/\/|\/\*|\{\/\*|\*)/u.test(line)) ignored.add(index + 2);
  });
  return ignored;
}

/** Unlocalized copy in one source file. */
export function findUnlocalizedCopy(source, fileName = 'file.tsx') {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const ignored = ignoredLines(source);
  const found = [];
  const report = (node, text) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    if (!ignored.has(line)) found.push({ line, text: text.trim().replace(/\s+/gu, ' ').slice(0, 100) });
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      if (hasLetter(node.text) && !insideTranslation(node)) report(node, node.text);
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const text = literalText(node);
      const attribute = attributeOf(node);
      if (attribute && COPY_ATTRIBUTES.has(attribute) && hasLetter(text) && !insideTranslation(node)) {
        report(node, text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

export function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return ['.ts', '.tsx'].includes(extname(entry.name)) && !/\.(?:test|spec)[.-]|\.d\.ts$/u.test(entry.name)
      ? [path]
      : [];
  });
}

function main() {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
  const failures = [];
  for (const path of ['web/src', 'packages/view-kit/src'].flatMap((from) => sourceFiles(resolve(root, from)))) {
    const file = relative(root, path).replaceAll('\\', '/');
    if (EXCLUDED_FILES.has(file) || EXCLUDED_PREFIXES.some((prefix) => file.startsWith(prefix))) continue;
    for (const { line, text } of findUnlocalizedCopy(readFileSync(path, 'utf8'), path)) {
      failures.push(`${file}:${line}: ${text}`);
    }
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    console.error(
      `\ncheck_unlocalized_copy: ${failures.length} strings are interface copy outside the translation macros (docs/i18n.md).` +
        '\nMark a string that is not copy with an `i18n-ignore` comment and a reason.',
    );
    process.exit(1);
  }
  console.log('Unlocalized copy check passed: all JSX text and copy attributes are translated.');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();