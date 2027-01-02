/** The fonts of a page, for a copy of it that can read no file: each is put in as its bytes. */

const unquoted = (text: string) => text.replaceAll(/["']/gu, '').trim();
/** What tells one face from another, as `document.fonts` and a rule both have it. */
const faceKey = (family: string, weight: string, style: string) =>
  [
    unquoted(family).toLowerCase(),
    { normal: '400', '': '400', bold: '700' }[weight] ?? weight,
    style || 'normal',
  ].join('|');

/** A font's file as an address with the file in it. One is read once for all pictures. */
const files = new Map<string, Promise<string>>();
function inlined(address: string): Promise<string> {
  let file = files.get(address);
  if (!file) {
    file = fetch(address)
      .then((response) => {
        if (!response.ok) throw new Error(`${response.status}`);
        return response.blob();
      })
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener('load', () => resolve(reader.result as string));
            reader.addEventListener('error', () => reject(reader.error));
            reader.readAsDataURL(blob);
          }),
      );
    file.catch(() => files.delete(address));
    files.set(address, file);
  }
  return file;
}

function facesIn(rules: CSSRuleList): CSSFontFaceRule[] {
  return [...rules].flatMap((rule) => {
    if (rule instanceof CSSFontFaceRule) return [rule];
    if (rule instanceof CSSImportRule) return rule.styleSheet ? facesIn(rule.styleSheet.cssRules) : [];
    return rule instanceof CSSGroupingRule ? facesIn(rule.cssRules) : [];
  });
}

/**
 * The `@font-face` rules of a stylesheet. A page has no origin of its own, so it may not read the
 * rules of a stylesheet it links; it may read the file again.
 */
async function facesOf(sheet: CSSStyleSheet): Promise<CSSFontFaceRule[]> {
  try {
    return facesIn(sheet.cssRules);
  } catch {
    if (!sheet.href) return [];
  }
  try {
    const own = new CSSStyleSheet();
    own.replaceSync(await (await fetch(sheet.href)).text());
    return facesIn(own.cssRules);
  } catch {
    return [];
  }
}

/** One face with its first file put in, or nothing when it cannot be read. */
async function embedded(rule: CSSFontFaceRule, base: string): Promise<string | undefined> {
  const source = rule.style.getPropertyValue('src');
  const [, address] = /url\(\s*["']?([^"')]+)["']?\s*\)/u.exec(source) ?? [];
  if (!address) return undefined;
  try {
    const file = address.startsWith('data:')
      ? address
      : await inlined(new URL(address, base).href);
    const described = ['font-family', 'font-weight', 'font-style', 'font-stretch', 'unicode-range']
      .map((name) => [name, rule.style.getPropertyValue(name)] as const)
      .filter(([, value]) => value)
      .map(([name, value]) => `${name}:${value};`);
    return `@font-face{${described.join('')}src:url(${file});}`;
  } catch {
    return undefined;
  }
}

/**
 * The faces the page has in use, as rules with the fonts in them, and how many it has that no
 * stylesheet names or that could not be read. A font a script made from bytes is one of those:
 * nothing gives its bytes back, so text in it is drawn in the next font of its list.
 */
export async function pageFonts(): Promise<{ css: string; missing: number }> {
  const used = new Set<string>();
  for (const face of document.fonts)
    if (face.status === 'loaded') used.add(faceKey(face.family, face.weight, face.style));
  if (!used.size) return { css: '', missing: 0 };
  const found = new Set<string>();
  const css: string[] = [];
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets])
    for (const rule of await facesOf(sheet)) {
      const value = (name: string) => rule.style.getPropertyValue(name);
      const key = faceKey(value('font-family'), value('font-weight'), value('font-style'));
      if (!used.has(key)) continue;
      const text = await embedded(rule, sheet.href ?? document.baseURI);
      if (!text) continue;
      found.add(key);
      css.push(text);
    }
  return { css: css.join('\n'), missing: used.size - found.size };
}
