import type { CapabilityVersions } from '@clio/core/v3';
import { plural, ph, t } from '@lingui/core/macro';
import type { BranchComparison } from './github-releases';

/** The branch source builds are compared with when the service names none. */
export const SOURCE_INTEGRATION_BRANCH = 'develop';

/** A runtime built from a commit rather than a published release. */
export interface SourceBuild {
  commit: string;
  short: string;
  /** The checkout's branch, when the service names one. */
  branch?: string;
  /** The GitHub `owner/repo` already holding the commit, when the service vouches for it. */
  repository?: string;
}

/**
 * The commit a connected runtime was built from, or undefined for a release.
 * `versions.source_commit` is authoritative when present (null means a release);
 * older services only suffix `backend_build` with the checkout's commit.
 */
export function sourceBuildOf(versions: CapabilityVersions | undefined): SourceBuild | undefined {
  if (!versions || versions.source_commit === null) return undefined;
  const commit =
    versions.source_commit?.trim() ||
    /\+g?([0-9a-f]{7,40})$/iu.exec(versions.backend_build ?? '')?.[1];
  if (!commit) return undefined;
  const branch = versions.source_branch?.trim();
  const repository = versions.source_repository?.trim();
  return {
    commit,
    short: commit.slice(0, 7),
    branch: branch && branch !== 'HEAD' ? branch : undefined,
    repository: repository || undefined,
  };
}

/**
 * What a source build is running, and where it stands against its branch on
 * GitHub when that is known, never "up to date": a release check cannot know.
 * It is named as on a branch only when the commit is on it.
 */
export function sourceBuildLabel(build: SourceBuild, comparison?: BranchComparison): string {
  const short = build.short;
  const base = comparison?.base ?? build.branch ?? SOURCE_INTEGRATION_BRANCH;
  switch (comparison?.status) {
    case 'identical':
      return t`${ph({ branch: base })} at ${ph({ short })}, latest on ${ph({ branch: base })}`;
    case 'behind':
      return plural(comparison.behind, {
        one: `${ph({ branch: base })} at ${ph({ short })}, # commit behind`,
        other: `${ph({ branch: base })} at ${ph({ short })}, # commits behind`,
      });
    case 'ahead':
      return plural(comparison.ahead, {
        one: `commit ${ph({ short })}, # commit ahead of ${ph({ branch: base })}`,
        other: `commit ${ph({ short })}, # commits ahead of ${ph({ branch: base })}`,
      });
    case 'diverged':
      return t`commit ${ph({ short })}, not on ${ph({ branch: base })}`;
    default:
      return build.branch
        ? t`${ph({ branch: build.branch })} at ${ph({ short })}`
        : t`commit ${ph({ short })}`;
  }
}
