import { localizedSteps, type Step, type Tutorial } from '../types';
import { t } from '@lingui/core/macro';

/** Runs on the real Extensions page: Discover shows the actual catalogue, never sample entries. */
const getSteps = localizedSteps<Step>(() => [
  {
    id: 'intro',
    anchor: 'extensions-show',
    title: t`Installed and Discover`,
    body: t`Installed shows what is on now. Discover lists everything your marketplaces offer, turned on or not.`,
  },
  {
    id: 'open-discover',
    anchor: 'extensions-show',
    press: 'button[data-segment-value="discover"]',
    title: t`Browse Discover`,
    body: t`Discover is your real catalogue: every connector and plugin from the marketplaces you added.`,
  },
  {
    id: 'turn-on',
    anchor: 'discover-card',
    title: t`Turn one on`,
    body: t`The + on a card turns it on. If it needs a sign-in or a key, it asks first. A conversation can also add one from Add package.`,
  },
  {
    id: 'add-marketplace',
    anchor: 'extensions-add',
    title: t`Add a marketplace`,
    body: t`Add, then Marketplace…, fetches plugins your lab shares from a git repository or folder. A third-party marketplace's plugins load once you trust it.`,
  },
  {
    id: 'done',
    anchor: 'extensions-show',
    title: t`All set`,
    body: t`Switch back to Installed anytime to inspect, update or turn off what you added.`,
  },
]);

export const tutorial: Tutorial = {
  id: 'marketplace',
  placement: 'window',
  live: true,
  get steps() {
    return getSteps();
  },
};
