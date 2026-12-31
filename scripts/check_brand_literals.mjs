// Fails when the product or agent name is written into rendered copy in web/src.
// Identity comes from `@/lib/brand-vocabulary` (vocab.product, vocab.agent), which
// the selected brand.json defines (CLAUDE.md: product name and domain terminology
// come from the embedding-agent brand).
//
// Rendered copy is decided from the syntax tree, exactly: JSX text, any literal
// inside a translation macro or `<Trans>`, and literals given to a JSX copy
// attribute. Identifiers (`CLIO_AGENT_HOME`), comments and wire constants the
// agent writes (`[CLIO; schedule;`) are not copy and are not checked.
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  COPY_ATTRIBUTES,
  attributeOf,
  insideTranslation,
  literalText,
  sourceFiles,
} from './check_unlocalized_copy.mjs';

const BRAND_WORD = /\bCLIO\b/u;

/** Lines where rendered copy names the brand. */
export function findBrandLiterals(source, fileName = 'file.tsx') {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const lines = [];
  const report = (node) =>
    lines.push(sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      if (BRAND_WORD.test(node.text)) report(node);
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const attribute = attributeOf(node);
      const rendered = insideTranslation(node) || (attribute !== undefined && COPY_ATTRIBUTES.has(attribute));
      if (rendered && BRAND_WORD.test(literalText(node))) report(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return lines;
}

function main() {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
  const vocabulary = resolve(root, 'web/src/lib/brand-vocabulary.ts');
  const failures = [];
  for (const path of ['web/src', 'packages/view-kit/src'].flatMap((from) => sourceFiles(resolve(root, from)))) {
    if (path === vocabulary) continue;
    const file = relative(root, path).replaceAll('\\', '/');
    for (const line of findBrandLiterals(readFileSync(path, 'utf8'), path)) {
      failures.push(`${file}:${line}: rendered copy names 'CLIO'; use vocab.product or vocab.agent from @/lib/brand-vocabulary`);
    }
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
  console.log('Brand literal check passed: rendered copy takes the product name from the brand.');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();