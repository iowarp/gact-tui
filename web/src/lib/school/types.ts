import { i18n } from '@lingui/core';
import type { ComponentType, RefObject } from 'react';
import type { TourAnchorId } from './anchors';

/**
 * Memoizes a tutorial's localized step array per active Lingui locale so step
 * copy resolves after non-English catalogs load while keeping `Step` references
 * stable across renders.
 */
export function localizedSteps<S extends Step<unknown, string>>(
  build: () => readonly S[],
): () => readonly S[] {
  let cachedLocale: string | undefined;
  let cached: readonly S[] | undefined;
  return () => {
    if (cached && cachedLocale === i18n.locale) return cached;
    cachedLocale = i18n.locale;
    cached = build();
    return cached;
  };
}

export type TutorialId =
  | 'basics'
  | 'side-panel'
  | 'providers'
  | 'marketplace'
  | 'relay'
  | 'remote-deploy';

export type Placement = 'conversation' | 'side-panel' | 'window';

export interface StageProps<Scene = unknown, Event extends string = string> {
  step: Step<Scene, Event>;
  stageRef: RefObject<HTMLDivElement | null>;
  onEvent: (event: Event) => void;
  onPlacementChange?: (placement: Placement) => void;
}

export interface Step<Scene = unknown, Event extends string = string> {
  id: string;
  title: string;
  body: string;
  anchor?: TourAnchorId;
  /** When set, the tutorial's practice stage is active and renders this scene. */
  scene?: Scene;
  /** Open the anchored trigger when the step starts. */
  open?: boolean;
  /** Wait for a stage event, an anchor text/state change, or a pointer/wheel interaction. */
  waitFor?: Event | 'change' | 'interact';
  /** Keep the step open after completion so the learner can keep exploring before Next. */
  stay?: boolean;
  /** CSS selector inside the anchor (or open stage layer) to scroll into view and keep uncovered. */
  focus?: string;
  /** Draw the spotlight ring around the matched `focus` control instead of the outer anchor. */
  spotlightFocus?: boolean;
  /** Additional anchor IDs or CSS selectors whose boxes the step card should avoid covering. */
  avoid?: readonly string[];
  /** CSS selector for the single control the learner should press; its accessible name is rendered as "Press <name>." */
  press?: string;
  /** Prompt shown under the body when `press` is not used. */
  tryIt?: string;
}

export interface Tutorial<Scene = unknown, Event extends string = string> {
  id: TutorialId;
  placement: Placement;
  stage?: ComponentType<StageProps<Scene, Event>>;
  /**
   * Runs over the real app instead of a practice stage: the spotlighted control
   * stays usable and the scrim keeps the rest of the window out of reach.
   */
  live?: boolean;
  steps: readonly Step<Scene, Event>[];
}

export interface CatalogEntry {
  id: TutorialId;
  level: 'basic' | 'advanced';
  title: string;
  summary: string;
  minutes: number;
  requires?: 'desktop';
  placement: Placement;
  /** The real page a live tutorial runs on; starting it opens that page first. */
  route?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  load: () => Promise<{ tutorial: Tutorial<any, any> }>;
}

export type TutorialStatus = 'completed' | 'dismissed';

export interface TutorialRecordEntry {
  status: TutorialStatus;
  at: string;
}

export interface SchoolRecord {
  install: 'new' | 'existing';
  autoStart: boolean;
  tutorials: Partial<Record<TutorialId, TutorialRecordEntry>>;
}

export type Resume = { to: string; state?: unknown } | (() => void);
