import { useState, type ReactNode } from 'react';
import { TooltipProvider } from '../react/tooltip.js';
import { followPageLanguage } from './i18n.js';

/**
 * Goes around a page's parts, once, and is rendered after `connect`: it gives them the hover
 * names' shared delay and look, and the person's language.
 */
export function ViewKitProvider({ children }: { children: ReactNode }) {
  useState(followPageLanguage);
  return <TooltipProvider>{children}</TooltipProvider>;
}
