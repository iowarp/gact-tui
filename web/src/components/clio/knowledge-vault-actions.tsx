import type { WorkspaceReference } from '@clio/core/v3';
import {
  FileTextIcon,
  FolderIcon,
  LinkIcon,
  NetworkIcon,
  PaperclipIcon,
  PlayIcon,
  SquareIcon,
} from 'lucide-react';
import { useContext, useMemo, type ReactNode, type RefObject } from 'react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@clio/view-kit/react/dropdown-menu';
import type { useRepository } from '@/hooks/use-repository';
import { copyText } from '@clio/view-kit/react/clipboard';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { FrameCommentsUnavailable } from './comments/frame-comments';
import { FrameTalkTake } from './file-viewer-take';
import { attempt, useAddToMessage, useOpenTake, type CopyTake } from './file-viewer-take-hooks';
import type { KnowledgeOpened } from './knowledge-note-body';
import { PresentationNavigation } from './presentation-navigation';
import { MenuRow } from './primitives/menu-row';
import { t } from '@lingui/core/macro';

/** Jump letters of the vault's … rows (KnowledgeVaultMenuRows). */
const VAULT_LETTERS = 'RSLNA';

export type KnowledgeVaultSource = Awaited<
  ReturnType<ReturnType<typeof useRepository>['connectedSources']>
>[number];

export interface KnowledgeVaultMenu {
  mode: string;
  selected: string;
  focus: string;
  setFocus: (path: string) => void;
  attachments: boolean;
  setAttachments: (attachments: boolean) => void;
  refresh: () => void;
  sync?: { running: boolean; pending: boolean; toggle: () => void };
}

/** Talk and Take for a vault: @ and Open once a note is open, Copy ▾ and the vault's … rows. */
export function KnowledgeVaultTake({
  source,
  workspaceId,
  selected,
  opened,
  region,
  menu,
}: {
  source?: KnowledgeVaultSource;
  workspaceId: string;
  selected: string;
  opened?: KnowledgeOpened;
  region: RefObject<Element | null>;
  menu: KnowledgeVaultMenu;
}) {
  const copy = useKnowledgeCopy(source, selected, opened);
  const rows = <KnowledgeVaultMenuRows {...menu} />;
  const comments = <FrameCommentsUnavailable reason={t`Not available for a vault`} />;
  if (opened)
    return (
      <KnowledgeNoteTake
        opened={opened}
        workspaceId={workspaceId}
        region={region}
        comments={comments}
        copy={copy}
        menu={rows}
      />
    );
  return <FrameTalkTake comments={comments} copy={copy} menu={rows} menuLetters={VAULT_LETTERS} />;
}

function KnowledgeNoteTake({
  opened,
  workspaceId,
  region,
  comments,
  copy,
  menu,
}: {
  opened: KnowledgeOpened;
  workspaceId: string;
  region: RefObject<Element | null>;
  comments: ReactNode;
  copy: CopyTake;
  menu: ReactNode;
}) {
  const navigation = useContext(PresentationNavigation);
  const resource = opened.resource;
  const reference = useMemo<WorkspaceReference>(
    () => ({
      kind: 'resource',
      id: resource.id,
      label: resource.name,
      detail: t`Obsidian knowledge note`,
      revision: String(resource.revision),
      media_type: resource.detected_mime,
      navigation: { resource },
    }),
    [resource],
  );
  const addToMessage = useAddToMessage(reference, workspaceId, region);
  const openResource = navigation?.onOpenResource;
  const open = useOpenTake({ kind: 'resource', resource, workspaceId }, [], {
    tab: openResource ? () => openResource(resource) : undefined,
  });
  return (
    <FrameTalkTake
      addToMessage={addToMessage}
      comments={comments}
      copy={copy}
      open={open}
      menu={menu}
      menuLetters={VAULT_LETTERS}
    />
  );
}

/** Copy ▾: the note's contents, its path in the vault and the vault's folder. */
function useKnowledgeCopy(
  source: KnowledgeVaultSource | undefined,
  selected: string,
  opened: KnowledgeOpened | undefined,
): CopyTake {
  const folder = source?.local_path || source?.root;
  const copyValue = (value: string, done: string) => void attempt(() => copyText(value), done);
  const contents = () => opened && copyValue(opened.text, t`Copied the contents.`);
  const notePath = () => selected && copyValue(selected, t`Copied the note path.`);
  const vaultPath = () => folder && copyValue(folder, t`Copied the vault folder path.`);
  return {
    rows: [
      {
        id: 'contents',
        label: t`Contents`,
        icon: <FileTextIcon />,
        accelerator: 'C',
        reason: opened ? undefined : t`Open a note first`,
        onSelect: contents,
      },
      {
        id: 'note',
        label: t`Note path`,
        icon: <LinkIcon />,
        accelerator: 'P',
        reason: selected ? undefined : t`Choose a note first`,
        onSelect: notePath,
      },
      {
        id: 'vault',
        label: t`Vault folder path`,
        icon: <FolderIcon />,
        accelerator: 'V',
        reason: folder ? undefined : t`Vault folder unknown`,
        onSelect: vaultPath,
      },
    ],
    face: opened
      ? { label: t`Copy contents`, run: contents }
      : selected
        ? { label: t`Copy note path`, run: notePath }
        : { label: t`Copy vault folder path`, run: vaultPath },
  };
}

function KnowledgeVaultMenuRows({
  mode,
  selected,
  focus,
  setFocus,
  attachments,
  setAttachments,
  refresh,
  sync,
}: KnowledgeVaultMenu) {
  return (
    <>
      <DropdownMenuItem data-accelerator="R" onSelect={refresh}>
        <MenuRow icon={<RefreshIcon />} label={t`Refresh`} accelerator="R" />
      </DropdownMenuItem>
      {sync ? (
        <DropdownMenuItem data-accelerator="S" disabled={sync.pending} onSelect={sync.toggle}>
          <MenuRow
            icon={sync.running ? <SquareIcon /> : <PlayIcon />}
            label={sync.running ? t`Stop sync` : t`Start sync`}
            accelerator="S"
          />
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        data-accelerator="L"
        disabled={!selected}
        onSelect={() => setFocus(selected)}
      >
        <MenuRow
          icon={<NetworkIcon />}
          label={t`Show its linked notes`}
          description={selected ? undefined : t`Choose a note first`}
          checked={Boolean(focus) && focus === selected}
          accelerator="L"
        />
      </DropdownMenuItem>
      <DropdownMenuItem data-accelerator="N" disabled={!focus} onSelect={() => setFocus('')}>
        <MenuRow
          icon={<FileTextIcon />}
          label={t`Show all notes`}
          checked={!focus}
          accelerator="N"
        />
      </DropdownMenuItem>
      {mode === 'graph' ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-accelerator="A"
            onSelect={(event) => {
              event.preventDefault();
              setAttachments(!attachments);
            }}
          >
            <MenuRow
              icon={<PaperclipIcon />}
              label={t`Show attachments`}
              checked={attachments}
              accelerator="A"
            />
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}
