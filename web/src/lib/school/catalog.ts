import { inTauri } from '@/lib/transport/tauri-runtime';
import type { CatalogEntry, TutorialId } from './types';
import { t } from '@lingui/core/macro';

/**
 * Full CLIO School catalog. Tutorial step copy and stages are loaded lazily
 * via `entry.load()` only when a tutorial starts.
 */
export function schoolCatalog(): readonly CatalogEntry[] {
  return [
    {
      id: 'basics',
      level: 'basic',
      title: t`The basics`,
      summary: t`Walk through a conversation: pick a model, send a prompt, inspect tool runs, and explore interactive results.`,
      minutes: 2,
      placement: 'conversation',
      load: () => import('./tutorials/basics'),
    },
    {
      id: 'side-panel',
      level: 'basic',
      title: t`The side panel`,
      summary: t`Browse workspace files, open artifacts, switch tabs, and inspect conversation activity beside your chat.`,
      minutes: 1,
      placement: 'side-panel',
      load: () => import('./tutorials/side-panel'),
    },
    {
      id: 'providers',
      level: 'advanced',
      title: t`Model providers and servers`,
      summary: t`Connect a local or cluster model server, add a cloud API key, and switch your default model.`,
      minutes: 3,
      placement: 'window',
      load: () => import('./tutorials/providers'),
    },
    {
      id: 'marketplace',
      level: 'advanced',
      title: t`Extensions and marketplaces`,
      summary: t`Browse everything your marketplaces offer in Discover, turn on connectors and plugins, and add a marketplace.`,
      minutes: 2,
      placement: 'window',
      route: '/settings/plugins',
      load: () => import('./tutorials/marketplace'),
    },
    {
      id: 'relay',
      level: 'advanced',
      title: t`Remote tools and Compute`,
      summary: t`Connect a remote tool server by URL and add and test a compute site on the Compute page.`,
      minutes: 3,
      placement: 'window',
      load: () => import('./tutorials/relay'),
    },
    {
      id: 'remote-deploy',
      level: 'advanced',
      title: t`Deploy to a remote machine`,
      summary: t`Deploy and connect an agent over SSH on a cluster or remote workstation.`,
      minutes: 3,
      requires: 'desktop',
      placement: 'window',
      load: () => import('./tutorials/remote-deploy'),
    },
  ];
}

export function visibleSchoolCatalog(desktop = inTauri()): readonly CatalogEntry[] {
  return schoolCatalog().filter((entry) => entry.requires !== 'desktop' || desktop);
}

export function findCatalogEntry(id: TutorialId): CatalogEntry | undefined {
  return schoolCatalog().find((entry) => entry.id === id);
}
