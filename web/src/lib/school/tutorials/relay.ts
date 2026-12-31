import { t, ph } from '@lingui/core/macro';
import { RelayStage } from '@/components/clio/school/stages/relay-stage';
import { vocab } from '@/lib/brand-vocabulary';
import { localizedSteps, type Step, type Tutorial } from '../types';

const getSteps = localizedSteps<Step>(() => [
  {
    id: 'intro',
    anchor: 'remote-tools',
    title: t`Reach tools on another machine`,
    body: t`Remote tool servers expose tools running on a lab server, cluster login node, or remote gateway over HTTPS.`,
  },
  {
    id: 'open-add',
    anchor: 'remote-tools',
    focus: '[data-slot="settings-group-add"]',
    spotlightFocus: true,
    waitFor: 'press',
    title: t`Add a remote server by URL`,
    body: t`Point ${ph({ agent: vocab.agent })} at a remote tool server to bring its tools into your workspace.`,
    tryIt: t`Press the + button on Remote tool servers.`,
  },
  {
    id: 'add-remote',
    anchor: 'remote-add',
    waitFor: 'remote-added',
    title: t`Save the practice relay`,
    body: t`The name and URL are prefilled for practice so nothing leaves this browser.`,
    tryIt: t`Press Add to connect the practice relay server.`,
  },
  {
    id: 'connected',
    anchor: 'remote-tools',
    title: t`Remote server connected`,
    body: t`lab-relay now appears in Remote tool servers with its tools ready for conversations and plugin pages.`,
  },
  {
    id: 'open-page',
    anchor: 'plugin-page',
    waitFor: 'page-opened',
    title: t`Open a plugin page`,
    body: t`Some remote servers and plugins provide interactive pages—like Compute—for inspecting queues and running actions.`,
    tryIt: t`Press Open Compute to open the Compute plugin page.`,
  },
  {
    id: 'page-action',
    anchor: 'plugin-page',
    focus: 'button',
    spotlightFocus: true,
    waitFor: 'page-action',
    title: t`Run a live page action`,
    body: t`Buttons on a plugin page send structured actions directly to the server and update the view in place.`,
    tryIt: t`Press Refresh site status on the Compute page.`,
  },
  {
    id: 'done',
    anchor: 'plugin-page',
    title: t`Remote tools ready`,
    body: t`You added a remote tool server by URL and ran an interactive plugin page action—all without touching your real setup.`,
  },
]);

export const tutorial: Tutorial = {
  id: 'relay',
  placement: 'window',
  stage: RelayStage,
  get steps() {
    return getSteps();
  },
};
