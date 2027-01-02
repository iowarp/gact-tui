import {
  interfaceScale,
  isDarkTheme,
  readThemeColor,
  readThemeFont,
} from '../react/theme-values.js';
import { renderPeleDiagram } from './diagram-renderer.js';
import { sanitizeMermaidSvg } from './mermaid-security.js';

export type MermaidTheme = 'default' | 'dark' | 'forest' | 'neutral' | 'base';

export interface MermaidConfig {
  maxWidth?: number;
  theme?: MermaidTheme;
  darkMode?: boolean;
  htmlLabels?: boolean;
  look?: 'classic' | 'handdrawn';
  themeVariables?: Record<string, string>;
  flowchart?: {
    curve?: 'linear' | 'cardinal';
    padding?: number;
    htmlLabels?: boolean;
  };
  sequence?: {
    diagramMarginX?: number;
    diagramMarginY?: number;
    actorMargin?: number;
    width?: number;
    height?: number;
    boxMargin?: number;
    useMaxWidth?: boolean;
  };
  fontFamily?: string;
  fontSize?: number;
  logLevel?: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
}

/** Mermaid parses colors itself, so it gets the active theme's tokens resolved to sRGB. */
export function themedMermaidConfig(): MermaidConfig {
  return {
    theme: 'base',
    darkMode: isDarkTheme(),
    htmlLabels: false,
    fontFamily: readThemeFont('typeface-ui'),
    fontSize: 16 * interfaceScale(),
    flowchart: { curve: 'linear', htmlLabels: false, padding: 14 },
    themeVariables: {
      background: 'transparent',
      primaryColor: readThemeColor('accent'),
      primaryBorderColor: readThemeColor('primary'),
      primaryTextColor: readThemeColor('foreground'),
      lineColor: readThemeColor('muted-foreground'),
      secondaryColor: readThemeColor('muted'),
      tertiaryColor: readThemeColor('card'),
      textColor: readThemeColor('foreground'),
    },
  };
}

/**
 * The drawing of a diagram, as SVG that is safe to put in the page: by Pele, and by Mermaid for
 * the syntax Pele does not have.
 *
 * `place` gives Mermaid an element in the page to measure text in, or `null` when the drawing is
 * not wanted any more; the answer is `undefined` then.
 */
export async function drawDiagram(
  chart: string,
  id: string,
  config: MermaidConfig,
  place: () => HTMLElement | null,
): Promise<string | undefined> {
  const pele = await renderPeleDiagram(chart, `diagram-${id}`, config.maxWidth);
  if (pele) return pele;
  // Most diagrams never need it.
  const mermaid = (await import('mermaid')).default;
  const container = place();
  if (!container) return undefined;
  // The caller passes the app theme's colors as themeVariables on `base`.
  const explicitTheme = config.theme;
  const resolvedMermaidTheme =
    (!explicitTheme || explicitTheme === 'default') && config.darkMode
      ? 'dark'
      : (explicitTheme ?? 'default');

  // Initialize Mermaid
  // Note: startOnLoad must be false so we can manually render
  mermaid.initialize({
    startOnLoad: false,
    theme: resolvedMermaidTheme,
    themeVariables: config.themeVariables,
    look: config.look === 'handdrawn' ? 'handDrawn' : 'classic',
    // Mermaid 12 lays out flowchart, state, class and ER diagrams with ELK by
    // default; keep the Dagre layout the diagram regions and exports expect.
    layout: 'dagre',
    // Mermaid 11 gives this root-level setting precedence over the
    // deprecated flowchart option. SVG text labels also rasterize
    // reliably in the shared zoom/pan canvas.
    htmlLabels: config.htmlLabels ?? config.flowchart?.htmlLabels ?? false,
    flowchart: {
      htmlLabels: config.flowchart?.htmlLabels ?? false,
      ...(config.flowchart?.padding != null
        ? { padding: config.flowchart.padding }
        : {}),
    },
    sequence: config.sequence,
    // i18n-ignore: CSS font stack
    fontFamily: config.fontFamily ?? 'Inter, sans-serif',
    fontSize: config.fontSize ?? 14,
    logLevel: config.logLevel ?? 'error',
    securityLevel: 'strict',
    // Diagram front matter and directives may not change these. themeCSS and the font
    // settings are written into the drawing's stylesheet, the rest widen what reaches it.
    secure: [
      'secure',
      'securityLevel',
      'startOnLoad',
      'maxTextSize',
      'suppressErrorRendering',
      'maxEdges',
      'themeCSS',
      'fontFamily',
      'altFontFamily',
      'htmlLabels',
      'dompurifyConfig',
    ],
  });
  container.innerHTML = '';
  // An id of its own for each drawing.
  const { svg } = await mermaid.render(`mermaid-${id}-${Date.now()}`, chart, container);
  container.innerHTML = '';
  // Invalid SVG (markup that escapes the <svg>) throws and shows as a render error.
  return new XMLSerializer().serializeToString(sanitizeMermaidSvg(svg));
}
