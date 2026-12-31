// Fails when a color value bypasses the theme in the styling of web/src or of the
// parts it shares with plugins' pages (packages/view-kit/src/react, a2ui and mesh).
//
// Every color is a theme token (packages/view-kit/src/react/theme-tokens.ts), defined once per
// theme in web/src/theme/themes.css. Styling reads tokens: Tailwind utilities
// such as `bg-card`, or `var(--token)`. A hex literal, a literal rgb()/hsl()/
// oklch() value or a Tailwind palette utility (`text-amber-600`, `bg-white`)
// shows the same color in every theme.
//
// Scope, exactly: CSS files; class strings (the `className`/`class` attribute,
// `cn`/`clsx`/`cva`/`twMerge` arguments, a `className:` property); and style
// values (the `style` attribute, a `style:` property). web/src/theme holds the
// definitions and is not checked. Colors a renderer computes for canvas, WebGL
// or a chart library are data, not styling.
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const HEX = /(?<![\w&#/])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/giu;
const COLOR_FUNCTION = /(?<![a-z-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/giu;
const PALETTE =
  /(?<![\w-])(?:[a-z-]+:)*(?:text|bg|border(?:-[trblxy])?|ring|ring-offset|fill|stroke|from|to|via|outline|decoration|shadow|accent|caret|divide|placeholder)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}(?:\/\d+)?(?![\w-])|(?<![\w-])(?:[a-z-]+:)*(?:text|bg|border|ring|fill|stroke|from|to|via|outline|shadow|divide)-(?:black|white)(?:\/\d+)?(?![\w-])/gu;

const CLASS_CALLS = new Set(['cn', 'clsx', 'cva', 'twMerge']);
const STYLING_NAMES = new Set(['className', 'class', 'style']);

/** Every color literal in a piece of styling text. */
export function colorLiterals(text) {
  return [
    ...[...text.matchAll(HEX)].map((match) => ({ kind: 'hex color', text: match[0] })),
    ...[...text.matchAll(COLOR_FUNCTION)].map((match) => ({ kind: 'color function', text: match[0] })),
    ...[...text.matchAll(PALETTE)].map((match) => ({ kind: 'palette utility', text: match[0] })),
  ];
}

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

/** Whether a literal is a class string or a style value. */
function isStyling(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxAttribute(parent)) return STYLING_NAMES.has(parent.name.getText());
    if (ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name) && STYLING_NAMES.has(parent.name.text))
      return true;
    if (ts.isCallExpression(parent) && CLASS_CALLS.has(calleeName(parent.expression) ?? '')) return true;
    if (ts.isStatement(parent) || ts.isFunctionLike(parent) || ts.isSourceFile(parent)) return false;
  }
  return false;
}

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ');
}

/** Color literals in a script file's class strings and style values, by line. */
export function scriptColors(source, fileName = 'file.tsx') {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      if (isStyling(node)) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        for (const literal of colorLiterals(literalText(node))) found.push({ line, ...literal });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** Color literals in a CSS file outside comments, by line. */
export function cssColors(source) {
  const uncommented = source.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, ' '));
  return uncommented.split('\n').flatMap((text, index) =>
    colorLiterals(text).map((literal) => ({ line: index + 1, ...literal })),
  );
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return ['.ts', '.tsx', '.css'].includes(extname(entry.name)) && !/\.(?:test|spec)\.|\.d\.ts$/u.test(entry.name)
      ? [path]
      : [];
  });
}

function main() {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
  const sourceRoot = resolve(root, 'web/src');
  const excluded = ['theme', 'test', 'test-fixtures'].map((name) => resolve(sourceRoot, name));
  const failures = [];
  for (const path of ['web/src', 'packages/view-kit/src/react', 'packages/view-kit/src/a2ui', 'packages/view-kit/src/mesh'].flatMap((from) =>
    sourceFiles(resolve(root, from)),
  )) {
    if (excluded.some((directory) => path.startsWith(`${directory}${sep}`))) continue;
    const file = relative(root, path).replaceAll('\\', '/');
    const source = readFileSync(path, 'utf8');
    const found = path.endsWith('.css') ? cssColors(source) : scriptColors(source, path);
    for (const { line, kind, text } of found) {
      failures.push(`${file}:${line}: ${kind} ${text}; use a theme token (packages/view-kit/src/react/theme-tokens.ts)`);
    }
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
  console.log('Theme color check passed: styling reads theme tokens.');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();