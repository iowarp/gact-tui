import { t, ph } from '@lingui/core/macro';
import { DeployStage } from '@/components/clio/school/stages/deploy-stage';
import { vocab } from '@/lib/brand-vocabulary';
import { localizedSteps, type Step, type Tutorial } from '../types';

const getSteps = localizedSteps<Step>(() => [
  {
    id: 'intro',
    anchor: 'agent-list',
    title: t`Run agents on remote machines`,
    body: t`Deploy installs an agent on a lab workstation or cluster login node over SSH and connects through a private tunnel.`,
  },
  {
    id: 'open-deploy',
    anchor: 'deploy-open',
    avoid: ['[data-tour="agent-list"]'],
    waitFor: 'press',
    title: t`Open the Deploy dialog`,
    body: t`Start a new deployment from the agents list. Everything in this walkthrough is scripted.`,
    tryIt: t`Press Deploy ${ph({ agent: vocab.agent })} to open the deployment dialog.`,
  },
  {
    id: 'choose-target',
    anchor: 'deploy-target',
    waitFor: 'press',
    title: t`Choose Remote host`,
    body: t`You can start the bundled local agent or deploy onto a remote machine reached over SSH.`,
    tryIt: t`Select Remote host.`,
  },
  {
    id: 'choose-host',
    anchor: 'deploy-host',
    waitFor: 'change',
    title: t`Pick an SSH host`,
    body: t`Choose the practice host Lab cluster from the SSH host selector. You can also manage saved SSH hosts and jump routes here.`,
    tryIt: t`Select Lab cluster from the SSH host list.`,
  },
  {
    id: 'review-options',
    anchor: 'deploy-options',
    focus: '[data-tour="deploy-options"]',
    spotlightFocus: true,
    title: t`Port and lifecycle options`,
    body: t`Choose the remote port and whether the agent should keep running after you close the app.`,
  },
  {
    id: 'start-deploy',
    anchor: 'deploy-submit',
    waitFor: 'deploy-started',
    title: t`Start the deployment`,
    body: t`Once a host is selected, press Deploy and connect to begin authenticating and installing over SSH.`,
    tryIt: t`Press Deploy and connect to start the scripted deployment.`,
  },
  {
    id: 'watch-progress',
    anchor: 'deploy-progress',
    focus: '[data-slot="ssh-authentication"]',
    waitFor: 'deploy-ready',
    title: t`Authenticate and watch stages`,
    body: t`A practice password is prefilled for the SSH prompt. Submit it and watch each stage complete until the tunnel connects.`,
    tryIt: t`Press Continue on the password prompt.`,
  },
  {
    id: 'connected',
    anchor: 'agent-list',
    title: t`Connected to your remote agent`,
    body: t`Your newly deployed remote agent now appears in the agents list as Connected—ready to run tools directly on the remote host.`,
  },
]);

export const tutorial: Tutorial = {
  id: 'remote-deploy',
  placement: 'window',
  stage: DeployStage,
  get steps() {
    return getSteps();
  },
};
