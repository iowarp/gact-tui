// Fails when a Greek translation puts an article, or a preposition joined with
// one ("στον", "της"), directly before a placeholder: «ο {agent}», «στη {title}».
// The article fixes a gender and case for a value the translator never sees, a
// brand name, a session title or a host label, so it reads wrong for most values.
// Give the value a head noun whose gender is known and quote names and titles:
// «ο πράκτορας {agent}», «η συνομιλία «{title}»», or a colon form «Συνομιλία: {title}».
//
// Some values do have a known gender: a number or time ("στις {time}", "των {count}
// αρχείων", where the article agrees with the noun after it), or a word the code
// picks. List those in scripts/i18n-el-article-exceptions.json, either by
// placeholder name (always that kind of value) or by message with a reason.
// An exception that no longer matches anything fails too, so the list stays true.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const CATALOG = resolve(root, 'web', 'src', 'locales', 'el', 'messages.po');
const EXCEPTIONS = resolve(root, 'scripts', 'i18n-el-article-exceptions.json');

const ARTICLES = [
  'ο', 'η', 'το', 'οι', 'τα', 'του', 'της', 'των', 'τον', 'την', 'τη', 'τους', 'τις',
  'στο', 'στη', 'στην', 'στον', 'στα', 'στις', 'στους', 'στου', 'στης', 'στων',
];
const ARTICLE_BEFORE_PLACEHOLDER = new RegExp(
  `(?<!\\p{L})(${ARTICLES.join('|')})\\s+[«“"']?\\{(\\w+)\\}`,
  'giu',
);

/** Every `article {placeholder}` pair in a message, as [article, name]. */
export function articlesBeforePlaceholders(text) {
  return [...text.matchAll(ARTICLE_BEFORE_PLACEHOLDER)].map((match) => [match[1], match[2]]);
}

/** msgctxt/msgid/msgstr entries of a .po file; the key joins context and id. */
export function parsePo(text) {
  const entries = [];
  let entry = {};
  let field;
  for (const line of text.split(/\r?\n/u)) {
    const head = /^(msgctxt|msgid|msgstr) (".*")$/u.exec(line);
    if (head) {
      field = head[1];
      if (field === 'msgctxt' || (field === 'msgid' && 'msgid' in entry)) entry = {};
      entry[field] = JSON.parse(head[2]);
      if (field === 'msgstr') entries.push(entry);
    } else if (line.startsWith('"') && field) {
      entry[field] += JSON.parse(line);
    } else {
      field = undefined;
    }
  }
  return entries
    .filter((item) => item.msgid)
    .map((item) => ({
      key: item.msgctxt ? `${item.msgctxt}\u0004${item.msgid}` : item.msgid,
      msgid: item.msgid,
      msgstr: item.msgstr ?? '',
    }));
}

/**
 * Pairs not covered by an exception, and exceptions that cover nothing.
 * `exceptions.placeholders` names values that are never gendered words;
 * `exceptions.messages[key].placeholders` allows named pairs in one message.
 */
export function findProblems(entries, exceptions) {
  const anywhere = new Set(Object.keys(exceptions.placeholders ?? {}));
  const perMessage = exceptions.messages ?? {};
  const usedNames = new Set();
  const usedMessages = new Map(Object.keys(perMessage).map((key) => [key, new Set()]));
  const problems = [];
  for (const { key, msgid, msgstr } of entries) {
    for (const [article, name] of articlesBeforePlaceholders(msgstr)) {
      if (anywhere.has(name)) {
        usedNames.add(name);
        continue;
      }
      const allowed = perMessage[key]?.placeholders ?? [];
      if (allowed.includes(name)) {
        usedMessages.get(key).add(name);
        continue;
      }
      problems.push(
        `${JSON.stringify(msgid)} → ${JSON.stringify(msgstr)}: "${article} {${name}}" guesses the gender of {${name}}`,
      );
    }
  }
  for (const name of anywhere) {
    if (!usedNames.has(name)) problems.push(`exception for {${name}} no longer matches any message`);
  }
  for (const [key, used] of usedMessages) {
    const stale = (perMessage[key].placeholders ?? []).filter((name) => !used.has(name));
    if (stale.length)
      problems.push(
        `exception for ${JSON.stringify(key)} {${stale.join('} {')}} no longer matches the catalog`,
      );
  }
  return problems;
}

function main() {
  const entries = parsePo(readFileSync(CATALOG, 'utf8'));
  const exceptions = JSON.parse(readFileSync(EXCEPTIONS, 'utf8'));
  const problems = findProblems(entries, exceptions);
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(
      `\ncheck_el_placeholder_articles: ${problems.length} problem(s). Name the value with a noun of known gender (ο πράκτορας {agent}, η συνομιλία «{title}») or a colon form, or record a reviewed exception in scripts/i18n-el-article-exceptions.json.`,
    );
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
