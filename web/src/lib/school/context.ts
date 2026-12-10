import { createContext, useContext, useEffect } from 'react';
import { usePracticeLayer } from './practice/practice-layer-context';
import { defaultSchoolRecord } from './record';
import type { Resume, SchoolRecord, TutorialId } from './types';

export interface StartTutorialOptions {
  resume?: Resume;
}

export interface SchoolControls {
  record: SchoolRecord;
  active: boolean;
  activeId?: TutorialId;
  /**
   * A tutorial is running, about to start, or fresh-install detection is still
   * deciding: other first-run prompts wait so nothing covers the tutorial.
   */
  holdPrompts: boolean;
  /** Manually start (or restart) a tutorial. */
  start: (id: TutorialId, options?: StartTutorialOptions) => void;
  /**
   * Automatic first-open trigger for a user click. Returns true when it
   * intercepted the action and started the tutorial (the caller should return
   * without performing the action yet; `resume` runs when the tutorial ends).
   */
  intercept: (id: TutorialId, resume?: Resume) => boolean;
  /**
   * Non-blocking first-open offer (e.g. Side panel): lets the user's action
   * proceed immediately and offers the tutorial via a dismissible toast.
   */
  offer: (id: TutorialId) => void;
  setAutoStart: (autoStart: boolean) => void;
}

export const SchoolContext = createContext<SchoolControls>({
  record: defaultSchoolRecord('existing'),
  active: false,
  activeId: undefined,
  holdPrompts: false,
  start: () => undefined,
  intercept: () => false,
  offer: () => undefined,
  setAutoStart: () => undefined,
});

export function useSchool(): SchoolControls {
  return useContext(SchoolContext);
}

/**
 * Automatic first-open mount trigger for a taught feature (e.g. Providers,
 * Extensions, Remote tools, Relay Compute). Never fires inside a PracticeLayer.
 */
export function useSchoolTrigger(
  id: TutorialId,
  options?: { enabled?: boolean; resume?: Resume },
): void {
  const practice = usePracticeLayer();
  const { intercept } = useSchool();
  const enabled = options?.enabled ?? true;
  const resume = options?.resume;

  useEffect(() => {
    if (practice || !enabled) return;
    intercept(id, resume);
  }, [enabled, id, intercept, practice, resume]);
}
