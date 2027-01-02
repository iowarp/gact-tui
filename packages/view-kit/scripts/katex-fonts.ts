import type { Plugin } from 'vite';

/**
 * KaTeX names each of its fonts in three formats, and a stylesheet of the kit carries its fonts
 * in itself. Every engine CLIO shows a page in reads the first, so the other two stay out.
 */
export function katexFonts(): Plugin {
  return {
    name: 'view-kit-katex-fonts',
    // After Tailwind has put the imports in, before Vite puts the files in.
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/view-kit-markdown.css')) return;
      const kept = code.replace(
        /,\s*url\([^)]*KaTeX_[^)]*\.(?:woff|ttf)['"]?\)\s*format\(['"]?(?:woff|truetype)['"]?\)/gu,
        '',
      );
      if (kept === code) this.error('KaTeX names its fonts another way now.');
      return { code: kept, map: null };
    },
  };
}
