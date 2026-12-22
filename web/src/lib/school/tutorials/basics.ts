import { vocab } from '@/lib/brand-vocabulary';
import { readStoredSettingsBrandName } from '@/hooks/use-settings-agent-name';
import {
  ConversationStage,
  type ConversationScene,
} from '@/components/clio/school/stages/conversation-stage';
import { localizedSteps, type Step, type Tutorial } from '../types';
import { ph, t } from '@lingui/core/macro';

const getSteps = localizedSteps<Step>(() => {
  const brandName = readStoredSettingsBrandName();
  const PLOT_REQUEST = t`Plot the vertical displacement at station BKL1.`;
  const TRACKS_REQUEST = t`Show the 2017 and 2019 Atlantic hurricane tracks.`;
  return [
  {
    id: 'welcome',
    title: t`Welcome to ${brandName}`,
    body: t`This two-minute walkthrough uses a practice conversation, so nothing you do in it is sent or saved. Press Esc to leave at any time.`,
  },
  {
    id: 'practice',
    scene: { turns: 0 } satisfies ConversationScene,
    anchor: 'practice-conversation',
    title: t`Practice conversation`,
    body: t`Its replies are scripted. Your real conversations open in this same space.`,
  },
  {
    id: 'model',
    scene: { turns: 0 } satisfies ConversationScene,
    anchor: 'model-picker',
    open: true,
    waitFor: 'change',
    title: t`Choose a model`,
    body: t`Browse models grouped by provider, or type to search all of them.`,
    tryIt: t`Choose another model.`,
  },
  {
    id: 'reasoning',
    scene: { turns: 0 } satisfies ConversationScene,
    anchor: 'reasoning-effort',
    open: true,
    waitFor: 'change',
    title: t`Reasoning effort`,
    body: t`Higher effort takes longer and suits harder problems. Lower effort answers sooner.`,
    tryIt: t`Pick a level.`,
  },
  {
    id: 'permissions',
    scene: { turns: 0 } satisfies ConversationScene,
    anchor: 'confirmation-policy',
    open: true,
    waitFor: 'change',
    title: t`Permission policy`,
    body: t`Decide what ${ph({ agent: vocab.agent })} may do without asking you first. Ask first is the safest choice.`,
    tryIt: t`Pick a policy.`,
  },
  {
    id: 'attach',
    scene: { turns: 0 } satisfies ConversationScene,
    anchor: 'add-context',
    open: true,
    title: t`Add files and data`,
    body: t`Upload files from this computer or add data from a connected source. To mention a workspace file, type @ in your message.`,
  },
  {
    id: 'send',
    scene: { turns: 0, draft: PLOT_REQUEST } satisfies ConversationScene,
    anchor: 'composer',
    waitFor: 'sent',
    title: t`Send a message`,
    body: t`A practice request is already typed in.`,
    tryIt: t`Press Enter or the send button.`,
  },
  {
    id: 'activity',
    scene: { turns: 1 } satisfies ConversationScene,
    anchor: 'tool-activity',
    avoid: ['[data-slot="markdown"]', '[data-tour="artifact-card"]'],
    waitFor: 'change',
    stay: true,
    title: t`See each step`,
    body: t`Every command, file edit and search gets its own row.`,
    tryIt: t`Open the row to see the script and its output.`,
  },
  {
    id: 'artifact',
    scene: { turns: 1 } satisfies ConversationScene,
    anchor: 'artifact-card',
    waitFor: 'artifact-opened',
    title: t`Files it creates`,
    body: t`Plots, tables and reports show up as file cards in the conversation.`,
    tryIt: t`Open the plot.`,
  },
  {
    id: 'viewer',
    scene: { turns: 1, viewer: true } satisfies ConversationScene,
    anchor: 'practice-artifact-viewer',
    title: t`Inspect files in place`,
    body: t`Zoom, comment and download from the toolbar. More has the rest.`,
  },
  {
    id: 'ask-data',
    scene: { turns: 1, draft: TRACKS_REQUEST } satisfies ConversationScene,
    anchor: 'composer',
    waitFor: 'sent',
    title: t`Ask for data`,
    body: t`Answers can include maps, charts and tables.`,
    tryIt: t`Send this request too.`,
  },
  {
    id: 'explore',
    scene: { turns: 2 } satisfies ConversationScene,
    anchor: 'interactive-surface',
    waitFor: 'interact',
    focus: 'canvas',
    spotlightFocus: true,
    title: t`Explore the results`,
    body: t`Maps, charts and tables work right in the conversation. Hover for values, scroll to zoom and drag to pan.`,
    tryIt: t`Zoom or pan the map.`,
  },
  {
    id: 'connectors',
    scene: { turns: 2, offer: true } satisfies ConversationScene,
    anchor: 'connector-offer',
    title: t`Bring in tools`,
    body: t`Connectors and plugins add tools to a conversation. Just ask, and ${ph({ agent: vocab.agent })} offers what fits, like this card, or browse Discover in Settings.`,
  },
  {
    id: 'select',
    scene: { turns: 2 } satisfies ConversationScene,
    anchor: 'interactive-surface',
    waitFor: 'referenced',
    focus: '[role="grid"], [role="table"], table',
    spotlightFocus: true,
    title: t`Select data`,
    body: t`The map and the table share one selection.`,
    tryIt: t`Click a table row, Shift+click another, then choose Reference this.`,
  },
  {
    id: 'referenced',
    scene: { turns: 2, referenced: true } satisfies ConversationScene,
    anchor: 'composer',
    title: t`Ask about your selection`,
    body: t`The points you selected go with your next message, so ${ph({ agent: vocab.agent })} works with exactly those.`,
  },
  {
    id: 'navigation',
    anchor: 'workspace-navigation',
    title: t`Workspaces and conversations`,
    body: t`The left bar lists your workspaces and conversations. Start a new conversation or search from the top.`,
  },
  {
    id: 'workbench',
    anchor: 'workbench-lists',
    title: t`Side panel`,
    body: t`Files, artifacts and activity open as tabs in a panel on the right. The button at the top right shows or hides it.`,
  },
  {
    id: 'settings',
    anchor: 'settings',
    title: t`Settings`,
    body: t`Models, connections and appearance are in Settings. To replay any tutorial, open Settings, then ${brandName} School.`,
  },
  ];
});

export const tutorial: Tutorial = {
  id: 'basics',
  placement: 'conversation',
  stage: ConversationStage,
  get steps() {
    return getSteps();
  },
};
