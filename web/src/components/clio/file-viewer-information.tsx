import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import { ToolbarAction } from '@clio/view-kit/react/viewer-toolbar';
import { FileViewerInformationHost } from '@clio/view-kit/a2ui/file-viewer-context';

/** Contributes format details to the common file information instead of another header. */
export function FileViewerInformation({ children, label }: { children: ReactNode; label: string }) {
  const host = useContext(FileViewerInformationHost);
  if (host !== undefined) return host ? createPortal(children, host) : null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <ToolbarAction label={label}>
          <InfoIcon aria-hidden="true" />
        </ToolbarAction>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-1.5">
        {children}
      </PopoverContent>
    </Popover>
  );
}
