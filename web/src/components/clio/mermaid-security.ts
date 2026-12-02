import { MAX_DIAGRAM_SOURCE_CHARS } from '@/lib/runtime-limits';
import { workspaceFolderPath } from '@/lib/workspace-folder-reference';
import { t } from '@lingui/core/macro';

export interface DiagramFolderLink {
  id: string;
  label: string;
  path: string;
}

/** Extract explicit read-only navigation; arbitrary Mermaid click callbacks remain unsupported. */
export function parseDiagramSource(source: string): {
  source: string;
  folders: DiagramFolderLink[];
} {
  if (!source.trim()) throw new Error(t`Diagram source is empty`);
  if (source.length > MAX_DIAGRAM_SOURCE_CHARS)
    throw new Error(t`Diagram exceeds the rendering limit`);
  const folders: DiagramFolderLink[] = [];
  const rendered = source
    .split('\n')
    .filter((line) => {
      if (!/^\s*click\b/iu.test(line)) return true;
      const match = line.match(
        /^\s*click\s+([\w-]+)\s+(?:href\s+)?"(workspace-folder:[^"]+)"(?:\s+"([^"]*)")?\s*;?\s*$/u,
      );
      if (!match) throw new Error(t`Diagram contains an unsupported executable or HTML directive`);
      const path = workspaceFolderPath(match[2]!);
      if (path === undefined)
        throw new Error(t`Diagram clicks must name a relative workspace-folder target.`);
      if (folders.some((folder) => folder.id === match[1]))
        throw new Error(t`Diagram repeats a folder target for one node.`);
      folders.push({ id: match[1]!, path, label: match[3] || t`Open folder ${path}` });
      return false;
    })
    .join('\n');
  if (
    /<\s*(?:\/?[A-Za-z][^>]*|[!?][^>]*)>|%%\{|\bhref\b|javascript:|data:text\/html|url\s*\(|(?:^|[;\n])\s*click\b/imu.test(
      rendered,
    )
  ) {
    throw new Error(t`Diagram contains an unsupported executable or HTML directive`);
  }
  return { source: rendered, folders };
}

/** CSS that reaches outside the drawing: an import, or a url() that is not a #fragment. */
const EXTERNAL_CSS =
  /@import|url\s*\(\s*(?!['"]?\s*#)|(?:-webkit-)?image-set\s*\(|\bsrc\s*\(|expression\s*\(/iu;

/** Animations Mermaid's own stylesheet defines for animated edges. */
const MERMAID_KEYFRAMES = new Set(['dash', 'edge-animation-frame']);

/** Split a selector list at its top-level commas. */
function selectorList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') index += 1;
    else if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

/**
 * True when a selector only reaches the drawing: it starts at the SVG root's id and goes
 * down from there, never to the root's siblings with `+` or `~`.
 */
function scopedToDrawing(selector: string, rootId: string): boolean {
  const prefix = `#${rootId}`;
  if (!selector.startsWith(prefix)) return false;
  const rest = selector.slice(prefix.length);
  // The id must end here: `#mermaid-1x` is a different element.
  if (/^[\w\\-]/u.test(rest) || rest.charCodeAt(0) > 0x7f) return false;
  let depth = 0;
  let quote = '';
  for (let index = 0; index < rest.length; index += 1) {
    const char = rest[index];
    if (char === '\\') index += 1;
    else if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (depth === 0 && /[\s>+~]/u.test(char)) {
      // The first combinator after the root's own compound selector decides.
      const combinator = rest.slice(index).trimStart()[0];
      return combinator !== '+' && combinator !== '~';
    }
  }
  return true;
}

/** Rules from Mermaid's stylesheet that stay inside the drawing, or undefined if none can be read. */
function drawingRules(rules: CSSRuleList, rootId: string | null): string[] {
  const kept: string[] = [];
  for (const rule of [...rules]) {
    if (rule instanceof CSSStyleRule) {
      // A nested rule's `&` can name the root's siblings; Mermaid's stylesheet is flat.
      if (rule.cssRules?.length) continue;
      if (
        rootId &&
        selectorList(rule.selectorText).every((selector) => scopedToDrawing(selector, rootId))
      )
        kept.push(rule.cssText);
    } else if (rule instanceof CSSKeyframesRule) {
      if (MERMAID_KEYFRAMES.has(rule.name)) kept.push(rule.cssText);
    } else if (rule instanceof CSSMediaRule) {
      const inner = drawingRules(rule.cssRules, rootId);
      if (inner.length) kept.push(`@media ${rule.media.mediaText} {\n${inner.join('\n')}\n}`);
    }
    // Everything else (@import, @font-face, @layer, @property, ...) is dropped.
  }
  return kept;
}

/**
 * Reduce a `<style>` element to rules scoped to this drawing. Its text ends up in the app's
 * document (the text layer, the hidden render copy), where an unscoped rule would restyle
 * the whole app. Returns false when the element should be removed.
 */
function scopeStyleElement(style: Element, rootId: string | null): boolean {
  if (typeof CSSStyleSheet === 'undefined') return false;
  const sheet = new CSSStyleSheet();
  try {
    sheet.replaceSync(style.textContent ?? '');
  } catch {
    return false;
  }
  // Test the serialized rules, not the source: serializing resolves CSS escapes such as `u\72l(`.
  const text = drawingRules(sheet.cssRules, rootId).join('\n');
  if (!text || EXTERNAL_CSS.test(text)) return false;
  style.textContent = text;
  return true;
}

/** True when an inline style can load something from outside the drawing. */
function externalInlineStyle(node: Element, value: string): boolean {
  if (EXTERNAL_CSS.test(value)) return true;
  // The parsed declaration list has its escapes resolved.
  const parsed = (node as Partial<ElementCSSInlineStyle>).style?.cssText;
  return parsed ? EXTERNAL_CSS.test(parsed) : false;
}

export function sanitizeMermaidSvg(svg: string): SVGElement {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror'))
    throw new Error(t`Diagram renderer returned invalid SVG`);
  // Animation elements can set any attribute later (an href, an event handler), after
  // the attribute pass below has run; a drawing needs none of them.
  parsed
    .querySelectorAll(
      'script,foreignObject,iframe,object,embed,animate,set,animateMotion,animateTransform,animateColor',
    )
    .forEach((node) => node.remove());
  const root = parsed.documentElement;
  if (root.localName !== 'svg') throw new Error(t`Diagram renderer did not return SVG`);
  const rootId = root.getAttribute('id');
  parsed.querySelectorAll('style').forEach((node) => {
    if (!scopeStyleElement(node, rootId)) node.remove();
  });
  parsed.querySelectorAll('*').forEach((node) => {
    for (const attribute of [...node.attributes]) {
      if (
        /^on/iu.test(attribute.name) ||
        /^(?:href|xlink:href)$/iu.test(attribute.name) ||
        (attribute.name === 'style' && externalInlineStyle(node, attribute.value))
      ) {
        node.removeAttribute(attribute.name);
      }
    }
  });
  return root as unknown as SVGElement;
}
