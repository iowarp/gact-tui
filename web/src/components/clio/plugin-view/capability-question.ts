import type { PageCapability } from '@clio/core/v3';
import { vocab } from '@/lib/brand-vocabulary';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/**
 * The words of the question about what a page wants to use and its plugin does not list, shared by
 * the view that asks it itself and the permission card of a conversation.
 */

/** The question above a view. */
export function capabilityAskTitle({
  capability,
  plugin,
}: {
  capability: PageCapability;
  plugin: string;
}): string {
  switch (capability) {
    case 'live_connections':
      return t`Let ${plugin} open live audio and video connections?`;
    case 'microphone':
      return t`Let ${plugin} use your microphone?`;
    case 'camera':
      return t`Let ${plugin} use your camera?`;
    case 'answer':
      return t`Let ${plugin} read the agent’s answers as they are written?`;
    case 'thinking':
      return t`Let ${plugin} read the agent’s visible thinking as it is written?`;
    case 'send_messages':
      return t`Let ${plugin} send what you say as your message?`;
    case 'save_changes':
      return t`Let ${plugin} save what you change without you pressing Save?`;
  }
}

/** The same, naming what a yes allows, on the permission card of a conversation. */
export function capabilityAskAction({
  capability,
  view,
}: {
  capability: PageCapability;
  view: string;
}): string {
  switch (capability) {
    case 'live_connections':
      return t`Let the ${view} view open live audio and video connections`;
    case 'microphone':
      return t`Let the ${view} view use your microphone`;
    case 'camera':
      return t`Let the ${view} view use your camera`;
    case 'answer':
      return t`Let the ${view} view read the agent’s answers as they are written`;
    case 'thinking':
      return t`Let the ${view} view read the agent’s visible thinking as it is written`;
    case 'send_messages':
      return t`Let the ${view} view send what you say as your message`;
    case 'save_changes':
      return t`Let the ${view} view save what you change without you pressing Save`;
  }
}

/** Why it is asked, and what a yes means. */
export function capabilityAskReason({
  capability,
  plugin,
  view,
}: {
  capability: PageCapability;
  plugin: string;
  view: string;
}): string {
  switch (capability) {
    case 'live_connections':
      return t`${view} wants to open a live audio and video connection, and ${plugin} does not list it. ${agent} cannot limit where it goes, so what the view shows and hears can be sent to any computer.`;
    case 'microphone':
      return t`${view} wants to hear your microphone, and ${plugin} does not list it. ${agent} opens it, says above the view while it is on, and has a switch there to turn it off.`;
    case 'camera':
      return t`${view} wants to see your camera, and ${plugin} does not list it. ${agent} opens it, says above the view while it is on, and has a switch there to turn it off.`;
    case 'answer':
      return t`${view} wants to follow what the agent answers in this conversation, and ${plugin} does not list it. It can pass that on to the hosts ${plugin} may reach.`;
    case 'thinking':
      return t`${view} wants to follow what the agent thinks in this conversation, and ${plugin} does not list it. It can pass that on to the hosts ${plugin} may reach.`;
    case 'send_messages':
      return t`${view} wants what you say to ${agent} sent when you stop talking, and ${plugin} does not list it. Without it, the words wait in the message box until you send them.`;
    case 'save_changes':
      return t`${view} wants to save what you change in it as you work, and ${plugin} does not list it. Each save keeps the version before it. Without it, you press Save yourself.`;
  }
}
