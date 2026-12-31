import { FolderIcon, FolderOpenIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  FileTree,
  FileTreeFile,
  FileTreeIcon,
  FileTreeName,
} from '@/components/ai-elements/file-tree';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@clio/view-kit/react/input-group';
import { ScrollArea } from '@clio/view-kit/react/scroll-area';
import { vocab } from '@/lib/brand-vocabulary';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { cn } from '@clio/view-kit/react/cn';
import { t } from '@lingui/core/macro';

const { product } = vocab;

export interface PathChoice {
  name: string;
  path: string;
  detail?: string;
  qualifiers?: readonly string[];
}

interface ClioPathPickerProps {
  value: string;
  onChange: (path: string) => void;
  knownFolders?: readonly PathChoice[];
  placeholder?: string;
  disabled?: boolean;
  inputLabel?: string;
  /** Lets an outside `<label htmlFor>` name the path field. */
  inputId?: string;
  /** Height and type for the field row, e.g. the 30px dialog field. */
  className?: string;
}

/** Edit one folder path directly or choose it with the service/native picker. */
export function ClioPathPicker({
  value,
  onChange,
  knownFolders = [],
  placeholder = t`Type, paste, or browse for a folder`,
  disabled,
  inputLabel = t`Folder path`,
  inputId,
  className,
}: ClioPathPickerProps) {
  const [browserOpen, setBrowserOpen] = useState(false);
  const [candidate, setCandidate] = useState(value);
  const folders = useMemo(() => uniqueFolders(knownFolders), [knownFolders]);

  const chooseFolder = async () => {
    if (inTauri()) {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === 'string') onChange(selected);
      return;
    }
    setCandidate(value);
    setBrowserOpen(true);
  };

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 gap-2">
        <InputGroup className={cn('min-w-0 flex-1', className)}>
          <InputGroupAddon>
            <FolderIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={inputId ? undefined : inputLabel}
            className={cn('h-full', className && 'text-menu md:text-menu')}
            disabled={disabled}
            id={inputId}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            data-hint={value || undefined}
            value={value}
          />
        </InputGroup>
        <Button
          className="h-auto self-stretch"
          disabled={disabled}
          onClick={() => void chooseFolder()}
          type="button"
          variant="outline"
        >
          <FolderOpenIcon aria-hidden="true" /> {t`Browse`}
        </Button>
      </div>
      <Dialog onOpenChange={setBrowserOpen} open={browserOpen}>
        <DialogContent className="grid max-h-[min(620px,calc(100dvh-var(--app-banner-offset,0px)-2rem))] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t`Choose a folder`}</DialogTitle>
            <DialogDescription>
              {t`Select a folder this agent service already exposes. Desktop can browse any local folder through the native picker.`}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="min-h-0 pr-3">
            {folders.length ? (
              <FileTree onSelect={setCandidate} selectedPath={candidate}>
                {folders.map((folder) => (
                  <FileTreeFile
                    key={folder.path}
                    name={folder.name}
                    path={folder.path}
                    data-hint={folder.detail || folder.path}
                  >
                    <FileTreeIcon>
                      <FolderIcon className="size-4 text-primary" />
                    </FileTreeIcon>
                    <FileTreeName>{folder.name}</FileTreeName>
                    {folder.qualifiers?.map((qualifier) => (
                      <span className="shrink-0 text-xs text-muted-foreground" key={qualifier}>
                        {qualifier}
                      </span>
                    ))}
                  </FileTreeFile>
                ))}
              </FileTree>
            ) : (
              <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
                {t`This service has not exposed any folders yet. Enter a path manually, or use ${product} for native folder browsing.`}
              </div>
            )}
          </ScrollArea>
          <DialogFooter>
            <Button onClick={() => setBrowserOpen(false)} type="button" variant="ghost">
              {t`Cancel`}
            </Button>
            <Button
              disabled={!candidate}
              onClick={() => {
                onChange(candidate);
                setBrowserOpen(false);
              }}
              type="button"
            >
              {t`Use this folder`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function uniqueFolders(folders: readonly PathChoice[]): PathChoice[] {
  return [
    ...new Map(
      folders
        .filter((folder) => folder.path)
        .map((folder) => [folderIdentity(folder.path), folder]),
    ).values(),
  ];
}

function folderIdentity(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/u, '').toLocaleLowerCase();
}
