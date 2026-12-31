import { TransNoContext } from '@lingui/react/server';
import type { TransProps } from '@lingui/react';
import { i18n } from './i18n.js';

/** A message with elements in it (`<Trans>`), in the page's own language. */
export const Trans = (props: TransProps) => <TransNoContext {...props} lingui={{ i18n }} />;
