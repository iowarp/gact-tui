import { provideShortcuts } from '@clio/view-kit/react/shortcuts';
import { HeldKeyBadge } from '@/components/clio/primitives/key-chip';
import { useKeysPresentation, useShortcutPresentation } from './hooks';

/**
 * Gives the parts the app shares with plugins' pages the app's shortcuts. Every entry point
 * imports this module for its effect, before it renders.
 */
provideShortcuts({
  useShortcut: useShortcutPresentation,
  useKeys: useKeysPresentation,
  HeldKeyBadge,
});
