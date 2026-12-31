import { THEME_TOKENS } from '@clio/view-kit/react/theme-tokens';
import { mcpAppStyleVariables } from '../mcp-app-host-styles';

/**
 * CLIO's look as a plugin's page gets it: the MCP Apps style variables, and the theme's own
 * tokens as `--clio-<token>`, which the view kit's React parts read (`view-kit-react.css`).
 * The prefix leaves names such as `--primary` to the page.
 */
export function pageThemeVariables(): Record<string, string> {
  const computed = getComputedStyle(document.documentElement);
  const variables = mcpAppStyleVariables();
  for (const token of THEME_TOKENS) {
    const value = computed.getPropertyValue(`--${token}`).trim();
    if (value) variables[`--clio-${token}`] = value;
  }
  return variables;
}
