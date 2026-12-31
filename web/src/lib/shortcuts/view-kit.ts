import { provideShortcuts } from '@clio/view-kit/react/shortcuts';
import { HeldKeyBadge, ShortcutKeys } from '@/components/clio/primitives/key-chip';
import '@/lib/a2ui/host';
import {
  useKeyPlatform,
  useKeysPresentation,
  useShortcut,
  useShortcutPresentation,
} from './hooks';

/**
 * Gives the parts the app shares with plugins' pages the app's shortcuts. Every entry point
 * imports this module for its effect, before it renders.
 */
provideShortcuts({
  useShortcut: useShortcutPresentation,
  useKeys: useKeysPresentation,
  HeldKeyBadge,
  ShortcutKeys,
  useKeyPlatform,
  useHandler: useShortcut,
});
