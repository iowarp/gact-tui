declare module '@brand' {
  export interface Brand {
    name: string;
    wordmark: string;
    tagline: string;
    homeUrl: string | null;
    markGlyph: string;
    accent: string | null;
    productName: string;
    agentName: string;
    /** `common` when the active language reads the agent's name as a noun with an article. */
    agentNameType: 'proper' | 'common';
    workspaceNoun: string;
    desktopReleaseUrl: string | null;
    agentReleaseUrl: string | null;
    agentPort: number;
    themeTokens: Record<string, string>;
    landing: {
      eyebrow: string;
      headline: string;
      description: string;
    };
    workspace: {
      greeting: string;
      /** The welcome composer's invitation; `{agent}` names the chosen agent. */
      placeholder: string | null;
    };
    logoSvg: string | null;
    logoImage: string | null;
    iconSvg: string | null;
    faviconSvg: string | null;
    wordmarkImage: string | null;
    /** A mark the UI draws itself in theme colours; `clio` is the CLIO ring mark. */
    drawnMark: 'clio' | null;
  }
  export const brand: Brand;
  /** The agent name's grammar in a language, before that language is active. */
  export function agentNameTypeIn(locale: string): Brand['agentNameType'];
  export default brand;
}
