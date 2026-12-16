import type { BundledTheme, HighlighterGeneric } from 'shiki';
import { type CodeLanguage, loadLanguageGrammar, resolveCodeLanguage } from '@/lib/code-language';

export type ClioHighlighter = HighlighterGeneric<CodeLanguage, BundledTheme>;

const MARKDOWN_TOKEN_COLORS = [
  { scope: ['markup.heading', 'entity.name.section.markdown', 'punctuation.definition.heading.markdown'], settings: { foreground: 'var(--syntax-token-keyword)' } },
  { scope: ['punctuation.definition.list.begin.markdown'], settings: { foreground: 'var(--syntax-token-constant)' } },
  { scope: ['markup.quote'], settings: { foreground: 'var(--syntax-token-comment)' } },
  { scope: ['punctuation.definition.bold.markdown', 'punctuation.definition.italic.markdown', 'punctuation.definition.quote.begin.markdown', 'punctuation.definition.table.markdown', 'meta.separator.markdown'], settings: { foreground: 'var(--syntax-token-punctuation)' } },
];

let core: Promise<ClioHighlighter> | null = null;
const loaded = new Map<CodeLanguage, Promise<void>>();

export async function getShikiHighlighter(language: CodeLanguage): Promise<ClioHighlighter> {
  const canonical = resolveCodeLanguage(language) ?? language;
  const h = await (core ??= (async () => {
    const [{ createCssVariablesTheme, createHighlighterCore }, { createOnigurumaEngine }] =
      await Promise.all([import('shiki/core'), import('shiki/engine/oniguruma')]);
    const engine = await createOnigurumaEngine(() => import('shiki/wasm'));
    const theme = createCssVariablesTheme({ name: 'clio-syntax', variablePrefix: '--syntax-', variableDefaults: {}, fontStyle: true });
    theme.tokenColors = [...(theme.tokenColors ?? []), ...MARKDOWN_TOKEN_COLORS];
    return (await createHighlighterCore({ langs: [], themes: [theme], engine })) as unknown as ClioHighlighter;
  })());
  if (!h.getLoadedLanguages().includes(canonical)) {
    let p = loaded.get(canonical);
    if (!p) {
      p = loadLanguageGrammar(canonical).then(async (g) => { if (g) await h.loadLanguage(g as never); });
      loaded.set(canonical, p);
    }
    await p;
  }
  return h;
}
