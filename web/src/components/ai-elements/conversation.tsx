'use client';

import { cn } from '@clio/view-kit/react/cn';
import type { ComponentProps } from 'react';
import { t } from '@lingui/core/macro';

export type ConversationEmptyStateProps = Omit<ComponentProps<'div'>, 'title'> & {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
};

export const ConversationEmptyState = ({
  className,
  title = t`No messages yet`,
  description = t`Start a conversation to see messages here`,
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn(
      'flex size-full flex-col items-center justify-center gap-3 p-8 text-center',
      className,
    )}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-muted-foreground">{icon}</div>}
        <div className="space-y-1">
          <h3 className="font-medium text-sm">{title}</h3>
          {description && <p className="text-muted-foreground text-sm">{description}</p>}
        </div>
      </>
    )}
  </div>
);
