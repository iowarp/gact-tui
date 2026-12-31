// Fails when web/src or packages/view-kit/src gives an element a native `title`: the browser's own
// hover tooltip. The app has one hover hint, the shared tooltip (see
// docs/design/visual-language/components.md, "Hover hints"); a native title
// shows the operating system's tooltip beside it or instead of it.
//
// Use instead:
//   - visible text that may be cut: nothing; the truncation hint shows it whole
//     while it is cut (`data-full-text` when the whole text differs);
//   - an explanation or a name on hover: `data-hint` (`hintProps`), or
//     `NamedTooltip`/`IconButton`, or `Tooltip` for richer content;
//   - an accessible name: `aria-label` or visible text.
//
// The check reads the TypeScript program, so it also finds a `title` handed to
// a component that passes it to the DOM (`<Button title>`, `<Input title>`):
// any `title` attribute whose declaration is React's DOM attribute type. It
// also fails on an SVG `<title>` element, `setAttribute('title', ...)` and
// assignments to an element's `.title`.
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');
const web = resolve(root, 'web');
const SOURCES = [resolve(web, 'src'), resolve(root, 'packages/view-kit/src')];
const TEST = /(?:\.test\.|\.spec\.|[\\/]__tests__[\\/]|[\\/]src[\\/]test[\\/])/u;

const configPath = resolve(web, 'tsconfig.app.json');
const config = ts.readConfigFile(configPath, ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath));
const program = ts.createProgram({
  rootNames: parsed.fileNames.filter((file) => !TEST.test(file)),
  options: { ...parsed.options, noEmit: true },
});
const checker = program.getTypeChecker();

const isReactDomDeclaration = (declaration) =>
  /[\\/]@types[\\/]react[\\/]/u.test(declaration.getSourceFile().fileName);

function isIntrinsic(tagName) {
  if (ts.isJsxNamespacedName(tagName)) return true;
  return ts.isIdentifier(tagName) && /^[a-z]/u.test(tagName.text);
}

function forwardsNativeTitle(attribute) {
  const props = checker.getContextualType(attribute.parent);
  if (!props) return false;
  const types = props.isUnion() ? props.types : [props];
  const declarations = types.flatMap(
    (type) => checker.getPropertyOfType(type, 'title')?.declarations ?? [],
  );
  return declarations.length > 0 && declarations.some(isReactDomDeclaration);
}

function isElementType(type) {
  const name = checker.typeToString(checker.getNonNullableType(type));
  return /(?:^|\b)(?:HTML\w*|SVG\w*)?Element\b/u.test(name);
}

const failures = [];
let scanned = 0;

for (const sourceFile of program.getSourceFiles()) {
  const fileName = sourceFile.fileName;
  if (sourceFile.isDeclarationFile || fileName.includes('/node_modules/')) continue;
  if (!SOURCES.some((from) => resolve(fileName).startsWith(from)) || TEST.test(fileName)) continue;
  scanned += 1;
  const file = relative(root, fileName).split('\\').join('/');
  const report = (node, message) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    failures.push(`${file}:${line + 1}: ${message}`);
  };

  const visit = (node) => {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === 'title') {
      const element = node.parent.parent;
      const tag = element.tagName.getText(sourceFile);
      if (isIntrinsic(element.tagName)) {
        report(node, `<${tag} title> shows the browser's tooltip.`);
      } else if (forwardsNativeTitle(node)) {
        report(node, `<${tag} title> reaches the DOM as a native title.`);
      }
    }
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'title'
    ) {
      report(node, "an SVG <title> shows the browser's tooltip; name the graphic with aria-label.");
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'setAttribute' &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      node.arguments[0].text === 'title'
    ) {
      report(node, "setAttribute('title') shows the browser's tooltip.");
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === 'title' &&
      isElementType(checker.getTypeAtLocation(node.left.expression))
    ) {
      report(node, "assigning an element's .title shows the browser's tooltip.");
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

if (scanned <= 100) failures.unshift(`Expected to scan over 100 web sources, found ${scanned}.`);

if (failures.length > 0) {
  console.error(
    `Native title tooltips (${failures.length}). The app's one hover hint is the shared tooltip:\n` +
      '  cut text needs nothing (the truncation hint reads it), a hint uses data-hint\n' +
      '  (hintProps) or NamedTooltip/Tooltip, and an accessible name uses aria-label.\n',
  );
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`No native title tooltips in ${scanned} web sources.`);
