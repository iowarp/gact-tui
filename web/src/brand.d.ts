declare module '@brand' {
  export interface Brand {
    name: string;
    wordmark: string;
    tagline: string;
    taglineAccent: string;
    homeUrl: string | null;
    taglineAccentUrl: string | null;
    markGlyph: string;
    accent: string | null;
    productName: string;
    agentName: string;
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
  }
  export const brand: Brand;
  export default brand;
}
