import type { CodeEngineCatalog, CodeRepoInspection, CodeSessionRecord } from '@clio/core/v3';
import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ph, t } from '@lingui/core/macro';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCodeDefaultModel, useCodeModelBlocker } from '@/hooks/use-code-model-options';
import { useCatalogQuery } from '@/hooks/use-provider-catalog';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { codeReq, getCodeModels, type CreateCodeSessionInput } from '@/lib/code-api';
import { buildModelOptions, findSelectedModelOption } from '@/lib/model-options';
import { queryKeys } from '@/lib/query-keys';
import { repositoryName } from '../code-child-facts';
import { ModelSelectField } from '../model-select-field';
import { DialogFrame } from '../primitives/dialog-frame';
import { engineBlocker, engineForModel } from './code-engine';
import { withCodeTabStorage } from './code-tab-storage';
import { CodeSurfaceIcon } from './icons';

const EMPTY_DRAFT = { repoPath: '', createWorktree: true, branchName: '', title: '' };
type ThreadDraft = typeof EMPTY_DRAFT & { model?: CodeSessionRecord['model'] };

export function CodeNewThread(props: {
  defaultRepo?: string;
  engineCatalog: CodeEngineCatalog;
  onClose: () => void;
  onCreate: (input: CreateCodeSessionInput) => Promise<CodeSessionRecord>;
  onSelect: (id: string) => void;
}) {
  const { settings, transport } = useCodeTransport();
  const draftKey = `clio.code.new-thread-draft:${settings.endpoint}`;
  const [draft, setDraft] = useState<ThreadDraft>(() => {
    const raw = withCodeTabStorage((s) => JSON.parse(s.getItem(draftKey) ?? 'null'));
    return raw && typeof raw === 'object'
      ? { ...EMPTY_DRAFT, ...raw }
      : { ...EMPTY_DRAFT, repoPath: props.defaultRepo ?? '' };
  });
  const { createWorktree, branchName, title } = draft;
  const [inspection, setInspection] = useState<CodeRepoInspection & { baseRef: string }>();
  const defaultModel = useCodeDefaultModel();
  const model = draft.model ?? defaultModel;
  const engine = engineForModel(props.engineCatalog, model?.provider_id);
  const problem = engineBlocker(engine);
  const modelProblem = useCodeModelBlocker(model);
  const warning =
    problem ||
    modelProblem ||
    (!model &&
      engine?.auth_mode === 'proxy' &&
      t`Choose a model before sending your first message.`);
  const { query, refresh } = useCatalogQuery(
    queryKeys.codeModels(settings.endpoint),
    (signal) => getCodeModels(transport, { signal }),
    (provider) => getCodeModels(transport, { refresh: true, provider }),
  );
  const options = useMemo(
    () =>
      buildModelOptions({
        activeCatalogProvider: model?.provider_id ?? '',
        activeModel: model?.model_id,
        activeProvider: model?.provider_id,
        providerCatalog: query.data,
        presets: [],
      }),
    [query.data, model?.provider_id, model?.model_id],
  );
  const path = draft.repoPath.trim();
  const action = useMutation({
    networkMode: 'always',
    mutationFn: async (kind: 'inspect' | 'create') => {
      if (kind === 'inspect') {
        setInspection(undefined);
        const url = `/v1/code/repos/inspect?path=${encodeURIComponent(path)}`;
        const info = await codeReq<CodeRepoInspection>(transport, 'GET', url);
        setInspection({ ...info, baseRef: info.branch || info.head_commit });
        return;
      }
      const created = await props.onCreate({
        repo_path: path || undefined,
        create_worktree: createWorktree,
        branch_name: createWorktree ? branchName.trim() || undefined : undefined,
        base_ref: createWorktree ? inspection?.baseRef || undefined : undefined,
        model,
        title: title.trim() || undefined,
      });
      withCodeTabStorage((s) => s.removeItem(draftKey));
      props.onSelect(created.id);
    },
  });
  const creating = action.isPending && action.variables === 'create';
  const update = (patch: Partial<ThreadDraft>) => {
    if ('repoPath' in patch) setInspection(undefined);
    const next = { ...draft, ...patch };
    setDraft(next);
    if (action.isError) action.reset();
    withCodeTabStorage((s) => s.setItem(draftKey, JSON.stringify(next)));
  };
  const field = (name: 'repoPath' | 'title' | 'branchName') => ({
    value: draft[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => update({ [name]: e.target.value }),
  });

  return (
    <DialogFrame
      bodyInset="edge"
      className="[--primary:var(--action)] [--ring:var(--action)] pointer-coarse:[&_button]:min-h-10 pointer-coarse:[&_input:not([type=checkbox])]:min-h-10"
      confirm={{
        label: t`Start thread`,
        pending: creating,
        pendingLabel: t`Creating…`,
        disabled: action.isPending || Boolean(problem),
        onConfirm: () => action.mutate('create'),
      }}
      icon={<CodeSurfaceIcon className="text-action" />}
      onOpenChange={(open) => {
        if (!open && !creating) props.onClose();
      }}
      open
      title={t`New code thread`}
    >
      <fieldset className="min-w-0 space-y-4" disabled={action.isPending}>
        <div className="space-y-1.5">
          <label className="font-medium" htmlFor="code-repo">{t`Repository path`}</label>
          <div className="flex gap-2">
            <Input
              className="min-w-0 flex-1 font-mono text-meta"
              data-initial-focus=""
              id="code-repo"
              placeholder={t`Use the workspace folder`}
              {...field('repoPath')}
            />
            <Button disabled={!path} onClick={() => action.mutate('inspect')} variant="outline">
              {action.isPending && !creating ? t`Inspecting…` : t`Inspect`}
            </Button>
          </div>
          {inspection ? (
            <div className="flex flex-wrap items-center gap-2 text-meta text-muted-foreground">
              <span className="truncate" data-hint={inspection.repo_root}>
                {repositoryName(inspection.repo_root)}
              </span>
              {createWorktree && inspection.branches.length ? (
                <label className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0">{t`Base branch`}</span>
                  <select
                    className="h-8 min-w-0 rounded-md border bg-background px-2 text-foreground"
                    onChange={(e) => setInspection({ ...inspection, baseRef: e.target.value })}
                    value={inspection.baseRef}
                  >
                    {!inspection.branch && (
                      <option value={inspection.head_commit}>
                        {inspection.head_commit.slice(0, 8)}
                      </option>
                    )}
                    {inspection.branches.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <span>{t`Current branch: ${ph({ branch: inspection.branch || inspection.head_commit.slice(0, 8) })}`}</span>
              )}
            </div>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <label className="font-medium" htmlFor="code-model">{t`Model`}</label>
          <ModelSelectField
            catalogStatus={query.isError ? 'error' : query.data ? 'ready' : 'loading'}
            id="code-model"
            modelId={model?.model_id}
            onChange={(o) => update({ model: { model_id: o.id, provider_id: o.providerId } })}
            onRetryCatalog={refresh.mutate}
            option={findSelectedModelOption(options, model?.provider_id, model?.model_id)}
            options={options}
            placeholder={t`Choose a model`}
            providerId={model?.provider_id}
            title={t`Choose a model`}
          />
          {warning && (
            <p className="text-meta text-warning" role="status">
              {warning}
            </p>
          )}
        </div>
        <label className="flex items-start gap-2.5">
          <input
            checked={createWorktree}
            className="mt-0.5 size-4 accent-action"
            onChange={(e) => update({ createWorktree: e.target.checked })}
            type="checkbox"
          />
          <span>
            <span className="font-medium">{t`Use a separate worktree`}</span>
            <span className="mt-0.5 block text-meta text-muted-foreground">
              {createWorktree
                ? t`Work on a new branch without changing your checkout.`
                : t`The agent edits your checkout directly.`}
            </span>
          </span>
        </label>
        <details className="border-t pt-3" open={title || branchName ? true : undefined}>
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground pointer-coarse:py-1.5">
            {createWorktree ? t`Name the thread or branch` : t`Name the thread`}
          </summary>
          <label className="mt-3 grid gap-1.5">
            {t`Thread title (optional)`}
            <Input {...field('title')} placeholder={t`Refactor auth middleware`} />
          </label>
          {createWorktree ? (
            <label className="mt-3 grid gap-1.5">
              {t`Branch name (optional)`}
              <Input {...field('branchName')} placeholder={t`Name automatically`} />
            </label>
          ) : null}
        </details>
      </fieldset>
      {action.isError && (
        <p className="mt-3 text-destructive [overflow-wrap:anywhere]" role="alert">
          {action.error instanceof Error ? action.error.message : String(action.error)}
        </p>
      )}
    </DialogFrame>
  );
}
