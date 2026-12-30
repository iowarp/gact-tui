import type { UnattendedTrust } from '@clio/core/v3';
import { CircleCheckIcon, CircleXIcon, MessageCircleQuestionIcon } from 'lucide-react';
import type { SessionBehaviorOption } from './session-behavior-options';
import { t } from '@lingui/core/macro';

/**
 * What answers when a plugin needs the person's trust and nobody is asked: in a conversation
 * on Automatic, or in a script's run.
 */
export const UNATTENDED_TRUST_OPTIONS = [
  {
    value: 'accept',
    label: t({ message: 'Accept', context: 'answer to an ask' }),
    description: t`Says yes for you and records it.`,
    icon: CircleCheckIcon,
  },
  {
    value: 'refuse',
    label: t({ message: 'Refuse', context: 'answer to an ask' }),
    description: t`Says no for you and records it.`,
    icon: CircleXIcon,
  },
  {
    value: 'ask',
    label: t`Ask me`,
    description: t`Waits for you, even on Automatic.`,
    icon: MessageCircleQuestionIcon,
  },
] satisfies readonly SessionBehaviorOption<UnattendedTrust>[];
