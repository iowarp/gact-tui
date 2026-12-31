import type { Plugin } from 'vite';

/** What a code block in a page colors. Any other language is shown as plain text. */
const LANGUAGES = [
  ...['shellscript', 'c', 'cmake', 'cpp', 'css', 'csv', 'diff', 'fortran-free-form', 'html'],
  ...['ini', 'javascript', 'json', 'julia', 'latex', 'log', 'make', 'markdown', 'matlab'],
  ...['python', 'r', 'rust', 'sql', 'toml', 'typescript', 'xml', 'yaml'],
];

/**
 * Keeps the grammars of these languages and leaves the other two hundred, 9 MB of them, out of
 * the kit: it is committed with clio-agent and travels with every install.
 */
export function pageLanguages(): Plugin {
  return {
    name: 'view-kit-languages',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/shiki\/dist\/langs-bundle-full-[^/]+\.mjs$/u.test(id)) return;
      const kept = code.replace(
        /\{\s*"?id"?:\s*"([^"]+)",[^{}]*?import\("[^"]+"\)[^{}]*?\},?/gu,
        (entry, name: string) => (LANGUAGES.includes(name) ? entry : ''),
      );
      const count = kept.match(/import\("/gu)?.length ?? 0;
      if (count < LANGUAGES.length || kept === code)
        this.error('shiki lists its languages another way now.');
      return { code: kept, map: null };
    },
  };
}
