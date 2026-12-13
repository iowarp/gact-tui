import { SidePanelStage } from '@/components/clio/school/stages/side-panel-stage';
import { detectKeyPlatform, getShortcut, shortcutText } from '@/lib/shortcuts/registry';
import { localizedSteps, type Step, type Tutorial } from '../types';
import { ph, t } from '@lingui/core/macro';

function rightPocketShortcut(): string {
  const def = getShortcut('right-pocket');
  return def ? shortcutText(def, detectKeyPlatform()) : 'Ctrl+Shift+B';
}

const getSteps = localizedSteps<Step>(() => [
  {
    id: 'intro',
    anchor: 'side-panel-area',
    title: t`Side panel`,
    body: t`Files, artifacts, runs and activity open in this panel so you can inspect work without losing your place. This panel uses sample data.`,
  },
  {
    id: 'open-files',
    anchor: 'workbench-lists',
    waitFor: 'press',
    press: '[data-strip-item="files"]',
    title: t`Switch views from the strip`,
    body: t`Each icon opens a list in the side panel: Activity, Runs, Files, Artifacts and more.`,
    tryIt: t`Select Files in the strip.`,
  },
  {
    id: 'open-script',
    anchor: 'side-panel-area',
    focus: '[data-workbench-list-view="files"] [role="tree"], [data-strip-item="files"]',
    spotlightFocus: true,
    waitFor: 'file-opened',
    title: t`Open a workspace file`,
    body: t`Clicking a file opens it right in the panel. Shift+click opens it in a separate tab.`,
    tryIt: t`Open scripts/plot_bkl1.py.`,
  },
  {
    id: 'tabs',
    anchor: 'side-panel-tabs',
    waitFor: 'tab-switched',
    title: t`Keep multiple tabs open`,
    body: t`Open files, artifacts and Shift+clicked items stay in the tab bar alongside Activity so you can jump back and forth.`,
    tryIt: t`Click a tab in the header.`,
  },
  {
    id: 'artifacts',
    anchor: 'side-panel-area',
    focus: '[data-workbench-list-view="artifacts"] [role="list"], [data-strip-item="artifacts"]',
    spotlightFocus: true,
    waitFor: 'artifact-opened',
    title: t`Inspect artifacts`,
    body: t`Plots, tables and reports created during a conversation are grouped under Artifacts.`,
    tryIt: t`Open Artifacts in the strip and click bkl1-vertical.png.`,
  },
  {
    id: 'toggle-shortcut',
    anchor: 'side-panel-toggle',
    title: t`Show or hide anytime`,
    body: t`Use the side panel button in the top-right corner or press ${ph({ shortcut: rightPocketShortcut() })} to fold the panel away when you want more room for the conversation.`,
  },
]);

export const tutorial: Tutorial = {
  id: 'side-panel',
  placement: 'side-panel',
  stage: SidePanelStage,
  get steps() {
    return getSteps();
  },
};
