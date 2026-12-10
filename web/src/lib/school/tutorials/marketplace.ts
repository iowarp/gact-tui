import { MarketplaceStage } from '@/components/clio/school/stages/settings-stage';
import { localizedSteps, type Step, type Tutorial } from '../types';
import { t } from '@lingui/core/macro';

const getSteps = localizedSteps<Step>(() => [
  {
    id: 'intro',
    anchor: 'extensions-show',
    title: t`Installed and Discover`,
    body: t`Extensions and connectors has two views: Installed shows what is active now, and Discover browses available connectors. Everything here is scripted.`,
  },
  {
    id: 'open-add',
    anchor: 'extensions-add',
    waitFor: 'marketplace-dialog-opened',
    title: t`Add a plugin marketplace`,
    body: t`Marketplaces bundle plugins from a git repository or folder so your lab can share tools.`,
    tryIt: t`Open the Add menu and choose Marketplace.`,
  },
  {
    id: 'install-marketplace',
    anchor: 'marketplace-install',
    waitFor: 'marketplace-installed',
    title: t`Fetch the marketplace`,
    body: t`A sample repository URL is prefilled. Installing fetches the metadata; plugins do not load until you trust it.`,
    tryIt: t`Press Install.`,
  },
  {
    id: 'trust-marketplace',
    anchor: 'marketplace-row',
    waitFor: 'marketplace-trusted',
    title: t`Trust the marketplace`,
    body: t`Reviewing and trusting a third-party marketplace allows its plugins to load.`,
    tryIt: t`Switch to Marketplaces if needed, press Trust on earth-plugins, and confirm.`,
  },
  {
    id: 'open-discover',
    anchor: 'extensions-show',
    waitFor: 'discover-opened',
    title: t`Browse Discover`,
    body: t`Connectors add ready-made integrations without writing configuration by hand.`,
    tryIt: t`Switch to Discover, then choose Connectors.`,
  },
  {
    id: 'enable-connector',
    anchor: 'discover-card',
    waitFor: 'connector-enabled',
    title: t`Enable a connector`,
    body: t`Enabling a connector turns its tools on for your conversations.`,
    tryIt: t`Press the + button on the Geo connector card.`,
  },
  {
    id: 'review-installed',
    anchor: 'extensions-show',
    title: t`All set`,
    body: t`Switch back to Installed anytime to inspect, update, or turn off plugins and connectors.`,
  },
]);

export const tutorial: Tutorial = {
  id: 'marketplace',
  placement: 'window',
  stage: MarketplaceStage,
  get steps() {
    return getSteps();
  },
};
