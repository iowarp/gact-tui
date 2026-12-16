import { type CodeLanguage, resolveCodeLanguage } from '@/lib/code-language';
import { getShikiHighlighter } from './shiki-core';

self.onmessage = async ({ data: { key, code, language } }: MessageEvent<{ key: string; code: string; language: CodeLanguage }>) => {
  try {
    const canonical = resolveCodeLanguage(language) ?? language;
    const h = await getShikiHighlighter(canonical);
    const lang = h.getLoadedLanguages().includes(canonical) ? canonical : 'text';
    const r = h.codeToTokens(code, { lang, theme: 'clio-syntax' });
    self.postMessage({ key, tokenized: { bg: r.bg ?? 'transparent', fg: r.fg ?? 'inherit', tokens: r.tokens } });
  } catch {
    self.postMessage({ key });
  }
};
