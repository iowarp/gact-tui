// Writes `served/page-api.json`: every call, handler and export of the kit's client, with its
// arguments and what it answers, and the icons and CSS variables a page may name. It is read from
// the sources, so it cannot say what the kit does not do. clio-agent copies it with the rest of
// `served/` and makes the tables of the plugin builder's reference from it
// (`scripts/gen_sdk_reference.py`).
//
//     node scripts/page-api.mjs [folder]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repository = join(root, '../..');
// The workspace's TypeScript: the package's own one, 7, has no compiler API in JavaScript.
const ts = createRequire(join(repository, 'package.json'))('typescript');

/** Types that are told once, under their names. */
const SHAPES = [
  ...['ViewContext', 'ViewFileFacts', 'ViewFileTarget', 'DataResult', 'PageControls'],
  ...['EditedFile', 'ProposalOutcome', 'ViewOpenTarget', 'Answer', 'PageCapability', 'ViewPicture'],
  'ListenOutcome',
];
/** Types whose own name says it better than their definition. */
const KNOWN = new Set([
  ...['ArrayBuffer', 'AbortSignal', 'MediaStream', 'HTMLElement', 'HTMLButtonElement', 'View'],
  ...['JsonValue', 'ViewRequestError', 'ViewHandlers'],
]);
/** A choice of more words than this is told as text. */
const MOST_WORDS = 8;
/** Wrappers a page does not have to know of. */
const SEE_THROUGH = new Set(['Promise', 'Partial', 'Readonly', 'Awaitable', 'NonNullable']);
/** What only CLIO's own parts use, and what `connect` does by itself. */
const NOT_FOR_PAGES = new Set(['PROTOCOL_VERSION', 'applyTheme']);

function program() {
  const file = join(root, 'tsconfig.json');
  const { config } = ts.readConfigFile(file, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent({ ...config, include: [] }, ts.sys, root);
  return ts.createProgram([join(root, 'src/served.ts')], { ...options, noEmit: true });
}

/** The first paragraph of a comment: what an author of a page has to know. */
function says(checker, symbol) {
  const text = ts.displayPartsToString(symbol.getDocumentationComment(checker));
  return text
    .split(/\n\s*\n/u)[0]
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

/** Writes types the way the reference has them. A text (`string`) is given no type by callers. */
function writer(checker, shapes) {
  const optional = (symbol) => (symbol.flags & ts.SymbolFlags.Optional ? '?' : '');
  const pair = (name, type) => (type === 'string' ? name : `${name}: ${type}`);
  const declared = (symbol) => {
    const node = symbol.valueDeclaration;
    return node && 'type' in node && node.type ? node.type : undefined;
  };
  const property = (symbol) => {
    const node = declared(symbol);
    const own = node?.getSourceFile().fileName.includes('/view-kit/');
    const type = own ? written(node) : told(checker.getTypeOfSymbol(symbol));
    return pair(symbol.name + optional(symbol), type);
  };
  const object = (type) => {
    const properties = checker
      .getPropertiesOfType(type)
      // `value?: undefined` only tells the checker which of two shapes it is.
      .filter((symbol) => !(checker.getTypeOfSymbol(symbol).flags & ts.TypeFlags.Undefined))
      // What tells one shape from another comes first.
      .toSorted((a, b) => (b.name === 'kind') - (a.name === 'kind'));
    return `{ ${properties.map(property).join(', ')} }`;
  };
  /** `{ kind: 'a', id } | { kind: 'b', id }` is `{ kind: 'a' | 'b', id }`. */
  const together = (parts) => {
    const kinds = new Map();
    for (const part of parts) {
      const [, kind, rest] = /^\{ kind: ('\w+')(.*)$/su.exec(part) ?? [];
      const key = kind ? rest : part;
      kinds.set(key, [...(kinds.get(key) ?? []), ...(kind ? [kind] : [])]);
    }
    return [...kinds].map(([rest, all]) =>
      all.length ? `{ kind: ${all.join(' | ')}${rest}` : rest,
    );
  };

  /** Arguments and answer of a function. */
  const call = (signature) => {
    const node = signature.getDeclaration();
    const given = node.parameters.map((parameter) => {
      if (parameter.name.getText() === 'view') return 'view';
      const open = parameter.questionToken || parameter.initializer ? '?' : '';
      const type = written(parameter.type);
      // Options are given as they are written: `{ signal? }`.
      if (type.startsWith('{ ') && open) return type;
      return pair((ts.isIdentifier(parameter.name) ? parameter.name.text : 'options') + open, type);
    });
    const answers = node.type ? written(node.type) : told(signature.getReturnType());
    return { given: given.join(', '), answers: answers === 'void' ? '' : answers };
  };
  const callback = (signature) => {
    const { given, answers } = call(signature);
    return `(${given}) => ${answers || 'void'}`;
  };

  /** A type by its definition. */
  function told(type, open = false) {
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const usual = checker.getDefaultFromTypeParameter(type);
      return usual ? told(usual) : 'string'; // else a method of the protocol, for `request`
    }
    if (type.flags & ts.TypeFlags.StringLike && !type.isStringLiteral()) return 'string';
    if (type.flags & ts.TypeFlags.Instantiable) return 'object';
    const names = checker.typeToString(type).replace(/ \| undefined$/u, '');
    if (!open && (shapes.has(names) || KNOWN.has(names))) return names;
    if (type.isStringLiteral()) return `'${type.value}'`;
    if (['string', 'number', 'boolean', 'null', 'unknown', 'void'].includes(names)) return names;
    if (type.isUnion()) {
      const parts = type.types.filter((part) => !(part.flags & ts.TypeFlags.Undefined));
      // The methods of the protocol: the comment names those that matter.
      if (parts.length > MOST_WORDS && parts.every((part) => part.isStringLiteral()))
        return 'string';
      const flags = parts.filter((part) => part.flags & ts.TypeFlags.BooleanLiteral);
      const rest = parts.filter((part) => !flags.includes(part)).map((part) => told(part));
      const all = [
        ...rest,
        ...(flags.length === 2 ? ['boolean'] : flags.map(checker.typeToString)),
      ].filter((part, index, all) => all.indexOf(part) === index);
      return together(all).join(' | ');
    }
    if (checker.isArrayType(type)) {
      const row = told(checker.getTypeArguments(type)[0]);
      return row.includes('|') ? `(${row})[]` : `${row}[]`;
    }
    const [signature] = type.getCallSignatures();
    if (signature) return callback(signature);
    if (checker.getPropertiesOfType(type).length) return object(type);
    return checker.getIndexInfosOfType(type).length ? 'object' : names;
  }

  /** A type as the kit's sources write it, so that a named one keeps its name. */
  function written(node) {
    if (ts.isParenthesizedTypeNode(node)) return written(node.type);
    if (ts.isFunctionTypeNode(node)) return callback(checker.getSignatureFromDeclaration(node));
    if (ts.isTypeOperatorNode(node)) return written(node.type); // readonly
    if (ts.isArrayTypeNode(node)) return `${written(node.elementType)}[]`;
    if (ts.isUnionTypeNode(node))
      return node.types
        .filter((part) => part.kind !== ts.SyntaxKind.UndefinedKeyword)
        .map(written)
        .join(' | ');
    if (ts.isTypeReferenceNode(node)) {
      const name = node.typeName.getText();
      if (shapes.has(name) || KNOWN.has(name)) return name;
      if (SEE_THROUGH.has(name) && node.typeArguments) return written(node.typeArguments[0]);
    }
    return told(checker.getTypeFromTypeNode(node));
  }

  return { call, told, written };
}

/** The names of an icon table of the app: `new Map([['box', BoxIcon], ...])`. */
function icons(path, table) {
  const file = join(repository, path);
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const names = [];
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText() === table)
      for (const row of node.initializer.arguments[0].elements) names.push(row.elements[0].text);
    else ts.forEachChild(node, visit);
  };
  visit(source);
  if (!names.length) throw new Error(`${path} has no ${table} any more: correct page-api.mjs.`);
  return names;
}

/** The variables `view-kit.css` gives a page. */
function variables() {
  const css = readFileSync(join(root, 'src/view-kit.css'), 'utf8');
  return [...css.matchAll(/^ {4}(--[\w-]+):/gmu)].map(([, name]) => name);
}

export function pageApi() {
  const made = program();
  const checker = made.getTypeChecker();
  const served = made.getSourceFile(join(root, 'src/served.ts'));
  const exported = new Map(
    checker
      .getExportsOfModule(checker.getSymbolAtLocation(served))
      .map((symbol) => [
        symbol.name,
        symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol,
      ]),
  );
  const client = made.getSourceFile(join(root, 'src/client.ts'));
  // What it exports, and the types it imports.
  const named = new Map(
    checker
      .getSymbolsInScope(client.statements.at(-1), ts.SymbolFlags.Type | ts.SymbolFlags.Alias)
      .map((symbol) => [
        symbol.name,
        symbol.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : checker.getExportSymbolOfSymbol(symbol),
      ]),
  );
  const { call, told, written } = writer(checker, new Set(SHAPES));

  const signatureOf = (symbol) =>
    checker.getTypeOfSymbol(symbol).getNonNullableType().getCallSignatures()[0];
  const row = (symbol, prefix = '') => {
    const signature = signatureOf(symbol);
    const waits = checker.typeToString(signature.getReturnType()).startsWith('Promise<');
    const { given, answers } = call(signature);
    return {
      name: symbol.name,
      call: `${waits ? 'await ' : ''}${prefix}${symbol.name}(${short(given)})`,
      answers: short(answers),
      does: says(checker, symbol),
    };
  };
  const shapes = SHAPES.map((name) => ({
    name,
    type: told(checker.getDeclaredTypeOfSymbol(named.get(name)), true),
  }));
  // A schema has no name for the shapes in it: they are told by the name they have here.
  const short = (text, own = '') =>
    shapes
      .filter(({ name, type }) => name !== own && type.length > 40)
      .reduce(
        (so, { name, type }) => so.replaceAll(`(${type})`, name).replaceAll(type, name),
        text,
      );

  const members = (name) =>
    checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(named.get(name)));
  const view = members('View');
  const functions = [...exported.values()].filter(
    (symbol) => symbol.flags & ts.SymbolFlags.Function && !NOT_FOR_PAGES.has(symbol.name),
  );
  const reasons = checker.getDeclaredTypeOfSymbol(named.get('ViewErrorReason'));

  const api = {
    exports: functions.map((symbol) => row(symbol)),
    values: view
      .filter((symbol) => !signatureOf(symbol))
      .map((symbol) => ({
        name: symbol.name,
        type: written(symbol.valueDeclaration.type),
        does: says(checker, symbol),
      })),
    calls: view.filter(signatureOf).map((symbol) => row(symbol, 'view.')),
    handlers: members('ViewHandlers').map((symbol) => {
      const { given, answers } = call(signatureOf(symbol));
      return {
        name: symbol.name,
        call: `${symbol.name}(${given})`,
        answers,
        does: says(checker, symbol),
      };
    }),
    shapes: shapes.map(({ name, type }) => ({ name, type: short(type, name) })),
    proposalStates: checker
      .getPropertiesOfType(checker.getTypeOfSymbol(exported.get('ProposalState')))
      .map((symbol) => symbol.name),
    errorReasons: reasons.types.map((type) => type.value),
    variables: variables(),
    tabIcons: icons('web/src/lib/a2ui/plugin-tab-icons.ts', 'PLUGIN_TAB_ICONS'),
    controlIcons: icons('web/src/components/clio/plugin-view/view-icons.ts', 'VIEW_ICONS'),
  };
  const silent = [...api.exports, ...api.values, ...api.calls, ...api.handlers].filter(
    ({ does }) => !does,
  );
  if (silent.length)
    throw new Error(`No comment says what these do: ${silent.map(({ name }) => name).join(', ')}`);
  return `${JSON.stringify(api, null, 2)}\n`;
}

/** Write the file beside the kit's scripts, in `folder`. */
export function writePageApi(folder) {
  writeFileSync(join(folder, 'page-api.json'), pageApi());
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  writePageApi(process.argv[2] ?? join(root, 'served'));
