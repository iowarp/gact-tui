import { FolderIcon } from 'lucide-react';
import { expect, it } from 'vitest';
import { matchingSettingsSections } from '@/lib/settings-window-route';

const sections = [
  { id: 'appearance', label: 'Appearance', group: 'App', icon: FolderIcon },
  { id: 'memory', label: 'Memory and instructions', group: 'Workspace', icon: FolderIcon },
  { id: 'models', label: 'Models', group: 'Agent', icon: FolderIcon },
  { id: 'fleet', label: 'Helper models', group: 'Agent', host: 'models', icon: FolderIcon },
  {
    id: 'data-sources',
    label: 'Data sources',
    group: 'Agent',
    keywords: 'drive github globus sign in',
    icon: FolderIcon,
  },
];

it('keeps a host page listed when a search matches a page folded into it', () => {
  expect([...matchingSettingsSections(sections, 'helper')]).toEqual(['models']);
  expect(matchingSettingsSections(sections, 'settings').size).toBe(sections.length - 1);
});
