import type { Artifact } from '@clio/core/v3';
import { isScientificDocument, paperTitle } from './scientific-document';

/** Recognize saved dashboards by their producer identity, including older filenames. */
export function isDashboardArtifact(artifact: Artifact): boolean {
  return artifact.producer?.['designation'] === 'dashboard-report';
}

/** Humanize a slugged plan markdown filename (e.g. `let-s-design-a-wing-...-81c86c926f4d.md`). */
export function humanizePlanFilename(name: string, pathHint?: string): string | null {
  const basename = name.split(/[\\/]+/u).at(-1) ?? name;
  const fullPath = `${pathHint ?? ''} ${name}`;
  const isPlanFile =
    /(?:^|[\\/])plans[\\/]/iu.test(fullPath) ||
    /-[0-9a-f]{10,16}\.md$/iu.test(basename);
  if (!isPlanFile) return null;
  const base = basename.replace(/\.md$/iu, '').replace(/-[0-9a-f]{8,16}$/iu, '');
  if (!base || !base.includes('-')) return null;
  const words = base
    .replace(/-/gu, ' ')
    .replace(/\blet s\b/giu, "let's")
    .replace(/\bdon t\b/giu, "don't")
    .replace(/\bcan t\b/giu, "can't")
    .replace(/\bwon t\b/giu, "won't")
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s+(?:with|and|for|of|in|to|the|a|an|on|at|by)$/iu, '')
    .trim();
  if (!words) return null;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function humanPlanArtifactName(artifact: Artifact): string | null {
  return humanizePlanFilename(
    artifact.name,
    artifact.producer?.['designation'] === 'plan' ? `plans/${artifact.uri ?? ''}` : artifact.uri,
  );
}

/**
 * Display an authored title while retaining the real filename for custody: a dashboard's
 * report title, a paper's `\title`, or a humanized plan title instead of a raw slug.
 */
export function artifactDisplayName(artifact: Artifact): string {
  if (isScientificDocument(artifact)) return paperTitle(artifact);
  const title = artifact.producer?.['title'];
  if (typeof title === 'string' && title.trim()) return title.trim();
  return humanPlanArtifactName(artifact) ?? artifact.name;
}
