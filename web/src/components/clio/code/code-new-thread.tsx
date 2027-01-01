import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import type { Workspace } from '@clio/core/v3';
import {
  FolderGit2Icon,
  FolderOpenIcon,
  GitBranchIcon,
  Loader2Icon,
  SparklesIcon,
} from 'lucide-react';

import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ModelSelectField } from '@/components/clio/model-select-field';
import { useProviderGroups } from '@/hooks/use-provider-groups';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import {
  externalAgentKey,
  useCreateExternalAgentSession,
  type ExternalAgentEntry,
} from '@/lib/external-agents';
import {
  compactModelName,
  findSelectedModelOption,
  type ClioModelOption,
} from '@/lib/model-options';
import { queryKeys } from '@/lib/query-keys';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useCodeRepoInfo } from './code-api';
import { CodeInlineError } from './code-git-error';

export interface CodeNewThreadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: ExternalAgentEntry | undefined;
  workspaces: readonly Workspace[];
  defaultWorkspaceId?: string;
  defaultRepoPath?: string;
  onCreated: (sessionId: string) => void;
}

const CUSTOM_WORKSPACE_VALUE = '__custom_path__';

function normalizeFsPath(raw: string): string {
  return raw.trim().replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase();
}

function isPathInsideWorkspace(candidatePath: string, workspacePath: string | undefined): boolean {
  if (!workspacePath) return false;
  const candidate = normalizeFsPath(candidatePath);
  const root = normalizeFsPath(workspacePath);
  if (!candidate || !root) return false;
  return candidate === root || candidate.startsWith(`${root}/`);
}

function findWorkspaceContainingPath(
  workspaces: readonly Workspace[],
  candidatePath: string,
  preferredWorkspaceId?: string,
): Workspace | undefined {
  if (preferredWorkspaceId) {
    const preferred = workspaces.find((ws) => ws.id === preferredWorkspaceId);
    if (preferred && isPathInsideWorkspace(candidatePath, preferred.path)) {
      return preferred;
    }
  }
  let best: Workspace | undefined;
  let bestLength = -1;
  for (const ws of workspaces) {
    if (!isPathInsideWorkspace(candidatePath, ws.path)) continue;
    const len = normalizeFsPath(ws.path ?? '').length;
    if (len > bestLength) {
      best = ws;
      bestLength = len;
    }
  }
  return best;
}

export function CodeNewThreadDialog({
  open,
  onOpenChange,
  agent,
  workspaces,
  defaultWorkspaceId,
  defaultRepoPath,
  onCreated,
}: CodeNewThreadDialogProps) {
  const { t } = useLingui();
  const desktop = inTauri();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const repository = useRepository();
  const createSession = useCreateExternalAgentSession();
  const { configuration: modelConfiguration, catalog, options: modelOptions } = useProviderGroups();
  const sessionDefaults = useQuery({
    queryKey: queryKeys.sessionDefaults(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
    enabled: open,
  });

  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>('');
  const [repoPath, setRepoPath] = useState<string>('');
  const [baseBranch, setBaseBranch] = useState<string>('');
  const [branchName, setBranchName] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [chosenModel, setChosenModel] = useState<{ providerId: string; modelId: string } | null>(
    null,
  );
  const [pickingFolder, setPickingFolder] = useState(false);

  const selectedWorkspace = useMemo(
    () =>
      selectedWorkspaceId && selectedWorkspaceId !== CUSTOM_WORKSPACE_VALUE
        ? workspaces.find((ws) => ws.id === selectedWorkspaceId)
        : undefined,
    [selectedWorkspaceId, workspaces],
  );

  useEffect(() => {
    if (!open) return;
    createSession.reset();
    setChosenModel(null);
    const trimmedDefaultRepo = defaultRepoPath?.trim() || '';
    if (trimmedDefaultRepo) {
      const containingWorkspace = findWorkspaceContainingPath(
        workspaces,
        trimmedDefaultRepo,
        defaultWorkspaceId,
      );
      setSelectedWorkspaceId(
        containingWorkspace ? containingWorkspace.id : CUSTOM_WORKSPACE_VALUE,
      );
      setRepoPath(trimmedDefaultRepo);
    } else {
      const preferredWorkspace =
        (defaultWorkspaceId ? workspaces.find((ws) => ws.id === defaultWorkspaceId) : undefined) ??
        workspaces[0];
      if (preferredWorkspace) {
        setSelectedWorkspaceId(preferredWorkspace.id);
        setRepoPath(preferredWorkspace.path || '');
      } else {
        setSelectedWorkspaceId(CUSTOM_WORKSPACE_VALUE);
        setRepoPath('');
      }
    }
    setBaseBranch('');
    setBranchName('');
    setTitle('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only on open
  }, [open, defaultWorkspaceId, defaultRepoPath]);

  const effectivePath = repoPath.trim();
  const repoQuery = useCodeRepoInfo(
    agent && externalAgentKey(agent),
    {
      path: effectivePath || undefined,
      workspaceId: !effectivePath && selectedWorkspace ? selectedWorkspace.id : undefined,
    },
    open && Boolean(agent?.id && (effectivePath || selectedWorkspace)),
  );

  const repoInfo = repoQuery.data;

  useEffect(() => {
    if (!repoInfo?.is_git_repo) {
      setBaseBranch('');
      return;
    }
    if (!baseBranch || (repoInfo.branches.length > 0 && !repoInfo.branches.includes(baseBranch))) {
      setBaseBranch(repoInfo.branch || repoInfo.branches[0] || '');
    }
  }, [repoInfo, baseBranch]);

  const handleWorkspaceChange = (value: string) => {
    setSelectedWorkspaceId(value);
    setBaseBranch('');
    if (value === CUSTOM_WORKSPACE_VALUE) {
      return;
    }
    const ws = workspaces.find((item) => item.id === value);
    setRepoPath(ws?.path ?? '');
  };

  const handlePickFolder = async () => {
    if (!desktop || pickingFolder) return;
    setPickingFolder(true);
    try {
      const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
      const selected = await openDialog({ directory: true, multiple: false });
      const picked = typeof selected === 'string' ? selected : undefined;
      if (picked) {
        const matchingWorkspace = findWorkspaceContainingPath(workspaces, picked);
        setSelectedWorkspaceId(matchingWorkspace ? matchingWorkspace.id : CUSTOM_WORKSPACE_VALUE);
        setRepoPath(picked);
        setBaseBranch('');
      }
    } finally {
      setPickingFolder(false);
    }
  };

  const defaultProviderId = sessionDefaults.data?.provider_id?.trim() || undefined;
  const defaultModelId = sessionDefaults.data?.model_id?.trim() || undefined;
  const configProviderId = modelConfiguration.data?.provider_id?.trim() || undefined;
  const configModelId = modelConfiguration.data?.model?.trim() || undefined;
  const inheritedLoading = sessionDefaults.isPending && !sessionDefaults.data;
  const hasSessionDefaultPair = Boolean(defaultProviderId && defaultModelId);
  const inheritedProviderId = inheritedLoading
    ? undefined
    : hasSessionDefaultPair
      ? defaultProviderId
      : defaultProviderId
        ? defaultProviderId
        : configProviderId;
  const inheritedModelId = inheritedLoading
    ? undefined
    : hasSessionDefaultPair
      ? defaultModelId
      : defaultProviderId
        ? defaultProviderId === configProviderId
          ? configModelId
          : undefined
        : configModelId;
  const effectiveProviderId = chosenModel ? chosenModel.providerId : inheritedProviderId;
  const effectiveModelId = chosenModel ? chosenModel.modelId : inheritedModelId;
  const selectedModel = findSelectedModelOption(modelOptions, effectiveProviderId, effectiveModelId);
  const modelCatalogStatus =
    catalog.isPending && !catalog.data
      ? 'loading'
      : catalog.error && !catalog.data
        ? 'error'
        : 'ready';
  const modelPlaceholder = selectedModel
    ? `${selectedModel.providerName ? `${selectedModel.providerName} / ` : ''}${compactModelName(selectedModel.id, selectedModel.label)}`
    : effectiveModelId || t`Choose model`;

  const handleChooseModel = (choice: ClioModelOption) => {
    setChosenModel({ providerId: choice.providerId, modelId: choice.id });
  };

  const canSubmit = Boolean(
    agent &&
      agent.availability.available &&
      !createSession.isPending &&
      (effectivePath || selectedWorkspace?.id),
  );

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!agent || !canSubmit) return;
    const workspaceIdForRequest =
      selectedWorkspace &&
      (!effectivePath || isPathInsideWorkspace(effectivePath, selectedWorkspace.path))
        ? selectedWorkspace.id
        : undefined;
    try {
      const created = await createSession.mutateAsync({
        agentId: externalAgentKey(agent),
        workspaceId: workspaceIdForRequest,
        repoPath: effectivePath || undefined,
        title: title.trim() || undefined,
        baseBranch: repoInfo?.is_git_repo && baseBranch.trim() ? baseBranch.trim() : undefined,
        branchName: repoInfo?.is_git_repo && branchName.trim() ? branchName.trim() : undefined,
        providerId: chosenModel?.providerId,
        modelId: chosenModel?.modelId,
      });
      onOpenChange(false);
      onCreated(created.session.id);
    } catch {
      // Error displayed inline via createSession.error
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderGit2Icon className="size-4 text-muted-foreground" />
              {t`New code thread`}
            </DialogTitle>
            <DialogDescription>
              {t`Start an isolated coding thread backed by a dedicated worktree for a workspace or repository folder.`}
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            {workspaces.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="code-new-workspace">{t`Workspace`}</Label>
                <Select value={selectedWorkspaceId} onValueChange={handleWorkspaceChange}>
                  <SelectTrigger id="code-new-workspace" className="w-full cursor-pointer">
                    <SelectValue placeholder={t`Select a workspace`} />
                  </SelectTrigger>
                  <SelectContent>
                    {workspaces.map((ws) => (
                      <SelectItem key={ws.id} value={ws.id} className="cursor-pointer">
                        <span className="truncate font-medium">{ws.name}</span>
                        {ws.path ? (
                          <span className="ml-2 truncate text-[11px] text-muted-foreground">
                            {ws.path}
                          </span>
                        ) : null}
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_WORKSPACE_VALUE} className="cursor-pointer">
                      {t`Custom folder path`}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="code-new-repo-path">{t`Repository or folder path`}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="code-new-repo-path"
                  value={repoPath}
                  onChange={(event) => {
                    const nextPath = event.target.value;
                    setRepoPath(nextPath);
                    const matched = findWorkspaceContainingPath(workspaces, nextPath);
                    setSelectedWorkspaceId(matched ? matched.id : CUSTOM_WORKSPACE_VALUE);
                  }}
                  placeholder={t`Path to a Git repository or folder`}
                  className="font-mono text-xs"
                />
                {desktop ? (
                  <NamedTooltip label={t`Browse for a folder`}>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={handlePickFolder}
                      disabled={pickingFolder}
                      aria-label={t`Browse for a folder`}
                      className="shrink-0 cursor-pointer"
                    >
                      {pickingFolder ? (
                        <Loader2Icon className="size-4 animate-spin" />
                      ) : (
                        <FolderOpenIcon className="size-4" />
                      )}
                    </Button>
                  </NamedTooltip>
                ) : null}
              </div>

              {repoQuery.isFetching ? (
                <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Loader2Icon className="size-3 animate-spin" />
                  {t`Inspecting repository...`}
                </p>
              ) : repoQuery.isError ? (
                <CodeInlineError error={repoQuery.error} />
              ) : repoInfo ? (
                repoInfo.is_git_repo ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <GitBranchIcon className="size-3" />
                      {repoInfo.branch || t`Detached HEAD`}
                    </span>
                    <span>
                      {t`Creates an isolated Git worktree so your main checkout stays clean.`}
                    </span>
                  </div>
                ) : (
                  <p className="rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    {t`This folder is not a Git repository. Code edits will run without Git branch isolation or diff controls.`}
                  </p>
                )
              ) : null}
            </div>

            {repoInfo?.is_git_repo ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="code-new-base-branch">{t`Base branch`}</Label>
                  {repoInfo.branches.length > 0 ? (
                    <Select value={baseBranch} onValueChange={setBaseBranch}>
                      <SelectTrigger id="code-new-base-branch" className="w-full cursor-pointer">
                        <SelectValue placeholder={t`Select base branch`} />
                      </SelectTrigger>
                      <SelectContent>
                        {repoInfo.branches.map((branch) => (
                          <SelectItem key={branch} value={branch} className="cursor-pointer font-mono text-xs">
                            {branch}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id="code-new-base-branch"
                      value={baseBranch}
                      onChange={(event) => setBaseBranch(event.target.value)}
                      placeholder={repoInfo.branch || t`Default branch`}
                      className="font-mono text-xs"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="code-new-branch-name">{t`Worktree branch (optional)`}</Label>
                  <Input
                    id="code-new-branch-name"
                    value={branchName}
                    onChange={(event) => setBranchName(event.target.value)}
                    placeholder={t`Auto-generated`}
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="code-new-model">{t`Model`}</Label>
              <ModelSelectField
                catalogStatus={modelCatalogStatus}
                id="code-new-model"
                inherited={!chosenModel}
                modelId={effectiveModelId}
                onChange={handleChooseModel}
                onRetryCatalog={(id) => catalog.refreshCatalog(id)}
                option={selectedModel}
                options={modelOptions}
                placeholder={modelPlaceholder}
                providerId={effectiveProviderId}
                title={t`Choose model`}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="code-new-title">{t`Thread title (optional)`}</Label>
              <Input
                id="code-new-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t`e.g. Fix parser edge case`}
              />
            </div>

            {createSession.error ? <CodeInlineError error={createSession.error} /> : null}
          </div>

          <DialogFooter className="mt-5">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={createSession.isPending}
              className="cursor-pointer"
            >
              {t`Cancel`}
            </Button>
            <Button type="submit" disabled={!canSubmit} className="cursor-pointer">
              {createSession.isPending ? (
                <>
                  <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
                  {t`Creating...`}
                </>
              ) : (
                <>
                  <SparklesIcon className="mr-1.5 size-3.5" />
                  {t`Create code thread`}
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
