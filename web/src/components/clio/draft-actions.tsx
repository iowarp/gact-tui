import { ExternalLinkIcon, FolderIcon, PaperclipIcon } from 'lucide-react';
import { useState } from 'react';
import { HeaderIconButton } from '@/components/clio/primitives/icon-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { t } from '@lingui/core/macro';

/** Workspace actions stay usable before the first message creates a session. */
export function ClioDraftActions({
  disabled,
  onOpen,
  onOpenSystemTerminal,
}: {
  disabled?: boolean;
  onOpen: (section: 'files' | 'resources') => void;
  onOpenSystemTerminal?: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu onOpenChange={setOpen} open={open}>
      <DropdownMenuTrigger asChild>
        <HeaderIconButton
          disabled={disabled}
          icon={<MoreIcon aria-hidden="true" />}
          label={t`New conversation actions`}
          tooltipQuiet={open}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
        <DropdownMenuItem onSelect={() => onOpen('files')}>
          <FolderIcon aria-hidden="true" /> {t`Workspace files`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onOpen('resources')}>
          <PaperclipIcon aria-hidden="true" /> {t`Attached resources`}
        </DropdownMenuItem>
        {onOpenSystemTerminal ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void onOpenSystemTerminal()}>
              <ExternalLinkIcon aria-hidden="true" /> {t`Open in system terminal`}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
