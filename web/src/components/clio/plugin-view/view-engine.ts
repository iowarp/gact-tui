import { viewEngineSchema, type ViewEngine } from '@clio/core/v3';
import { inTauri } from '@/lib/transport/tauri-runtime';

/**
 * The browser engine a plugin's page is shown in, as the opening is asked with: the service
 * answers how well that engine keeps a page in. The desktop app asks its own process, which
 * knows the webview; a browser is known by what it calls itself.
 */

const OTHER: ViewEngine = { name: 'other', version: '' };

/** The engine of a browser, from its user agent and, in Chromium, its list of brands. */
function browserEngine(): ViewEngine {
  const agent = navigator.userAgent;
  // Every browser on an iPhone or iPad is Safari's engine; an iPad may say it is a Mac.
  const apple =
    /iPhone|iPad|iPod/u.test(agent) || (/Mac/u.test(agent) && navigator.maxTouchPoints > 1);
  const { userAgentData } = navigator as {
    userAgentData?: { brands: { brand: string; version: string }[] };
  };
  const chromium = userAgentData?.brands.find(({ brand }) => brand === 'Chromium')?.version;
  const version = (pattern: RegExp) => pattern.exec(agent)?.[1] ?? '';
  if (apple) return { name: 'safari', version: version(/Version\/([\d.]+)/u) };
  if (chromium) return { name: 'chromium', version: chromium };
  if (/Chrom(?:e|ium)\//u.test(agent))
    return { name: 'chromium', version: version(/Chrom(?:e|ium)\/([\d.]+)/u) };
  if (/Firefox\//u.test(agent)) return { name: 'firefox', version: version(/Firefox\/([\d.]+)/u) };
  if (/Safari\//u.test(agent)) return { name: 'safari', version: version(/Version\/([\d.]+)/u) };
  return OTHER;
}

let known: Promise<ViewEngine> | undefined;

async function desktopEngine(): Promise<ViewEngine> {
  const { invoke } = await import('@tauri-apps/api/core');
  return viewEngineSchema.parse(await invoke('view_engine'));
}

export function viewEngine(): Promise<ViewEngine> {
  known ??= inTauri()
    ? desktopEngine().catch((error: unknown) => {
        // Unnamed, the opening promises no more than any engine gives.
        console.warn('The desktop app did not say which engine it shows pages in:', error);
        return OTHER;
      })
    : Promise.resolve(viewEngineSchema.catch(OTHER).parse(browserEngine()));
  return known;
}
