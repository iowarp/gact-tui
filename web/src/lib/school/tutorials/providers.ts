import { ProvidersStage } from '@/components/clio/school/stages/settings-stage';
import { localizedSteps, type Step, type Tutorial } from '../types';
import { ph, t } from '@lingui/core/macro';

const getSteps = localizedSteps<Step>(() => [
  {
    id: 'intro',
    anchor: 'provider-servers',
    title: t`Model servers and cloud providers`,
    body: t`Providers lists the local or cluster model servers you run and opens the model picker for cloud accounts. Everything here is scripted.`,
  },
  {
    id: 'open-add-server',
    anchor: 'provider-servers',
    focus: '[data-slot="settings-group-add"]',
    spotlightFocus: true,
    waitFor: 'press',
    title: t`Add a model server`,
    body: t`Connect an OpenAI-compatible server such as vLLM or llama.cpp running on a lab machine or cluster node.`,
    tryIt: t`Press the + button next to Model servers.`,
  },
  {
    id: 'save-server',
    anchor: 'provider-servers',
    focus: '[data-tour="provider-add-server"]',
    waitFor: 'server-added',
    stay: true,
    title: t`Check and save the address`,
    body: t`A practice GPU node address is prefilled. Adding it verifies connectivity and lists the models served there.`,
    tryIt: t`Press Add, then Done.`,
  },
  {
    id: 'use-server',
    anchor: 'provider-servers',
    waitFor: 'default-changed',
    title: t`Make it your default`,
    body: t`Once a server is reachable, you can switch to it with one click.`,
    tryIt: t`Press Use on ${ph({ name: t`GPU node` })}.`,
  },
  {
    id: 'open-cloud-picker',
    anchor: 'provider-cloud',
    waitFor: 'press',
    title: t`Set up a cloud provider`,
    body: t`Cloud accounts like OpenAI and Anthropic are configured right inside the model picker.`,
    tryIt: t`Press Open model picker.`,
  },
  {
    id: 'save-cloud-key',
    anchor: 'provider-cloud',
    waitFor: 'key-added',
    title: t`Add a practice API key`,
    body: t`Pick OpenAI or Anthropic in the left column. A practice key is prefilled so nothing leaves this browser.`,
    tryIt: t`Choose a cloud provider and save its key.`,
  },
  {
    id: 'done',
    anchor: 'provider-cloud',
    title: t`Ready to switch anytime`,
    body: t`Verified cloud models and local servers both appear in the conversation model picker whenever you want to switch.`,
  },
]);

export const tutorial: Tutorial = {
  id: 'providers',
  placement: 'window',
  stage: ProvidersStage,
  get steps() {
    return getSteps();
  },
};
