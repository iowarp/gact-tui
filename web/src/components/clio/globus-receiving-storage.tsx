import type { GlobusDestination } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { vocab } from '@/lib/brand-vocabulary';
import { useConnectionSettings } from '@/providers/connection-provider';
import { HostPathPicker } from './host-path-picker';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { SourceField, sourceInputClass } from './source-form-parts';
import { SourceProviderLogo } from './source-provider-logo';
import { t, ph } from '@lingui/core/macro';

/** Configure the host destination beside the Globus source that needs it. */
export function GlobusReceivingStorageControl({ hostLabel }: { hostLabel: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="text-meta"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex min-h-[26px] cursor-pointer items-center text-muted-foreground hover:text-foreground">
        {t`Receiving storage on ${hostLabel}`}
      </summary>
      <p className="mt-1 text-caption leading-[1.45] text-faint">
        {t`Globus downloads need a receiving collection on this host. Other sources download directly into workspace storage.`}
      </p>
      {open ? <GlobusReceivingStorage hostLabel={hostLabel} /> : null}
    </details>
  );
}

/** Receiving storage belongs to the connected host and is reused by every workspace. */
export function GlobusReceivingStorage({ hostLabel }: { hostLabel: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const key = ['globus-receiving-storage', connectionScope(settings)];
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => repository.globusDestination(signal),
    retry: false,
  });
  const [draft, setDraft] = useState<GlobusDestination>();
  const save = useMutation({
    mutationFn: (input: GlobusDestination) => repository.saveGlobusDestination(input),
    onSuccess: (result) => {
      client.setQueryData(key, result);
      setDraft(undefined);
    },
  });
  const current = draft ??
    query.data?.destination ?? {
      collection_id: '',
      collection_root: '',
      local_root: query.data?.storage_root ?? '',
    };
  const change = (name: keyof GlobusDestination, value: string) => {
    save.reset();
    setDraft({ ...current, [name]: value });
  };
  return (
    <section className="space-y-3 py-4" aria-label={t`Globus receiving storage`}>
      <div className="flex items-center gap-3">
        <SourceProviderLogo provider="globus" />
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">{t`Globus receiving storage`}</h3>
          <p className="text-xs text-muted-foreground">{hostLabel}</p>
        </div>
        <InfoTip label={t`About Globus receiving storage`}>
          {t`${ph({ agent: vocab.agent })} detects Globus Connect Personal on this host. Institutional collections can be connected once here. Every workspace reuses this receiving collection; transfers are checked before files become available in the workspace.`}
        </InfoTip>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {query.isPending
          ? t`Checking this host…`
          : query.data?.origin === 'detected'
            ? t`Globus Connect Personal detected`
            : query.data?.origin === 'configured'
              ? t`Receiving collection saved`
              : t`No receiving collection found on this host`}
      </p>
      <details>
        <summary className="cursor-pointer text-sm">{t`Connect an existing collection`}</summary>
        <form
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(current);
          }}
        >
          <SourceField label={t`Collection ID`} htmlFor="receiving-collection">
            <Input
              id="receiving-collection"
              className={sourceInputClass}
              value={current.collection_id}
              required
              onChange={(e) => change('collection_id', e.target.value)}
            />
          </SourceField>
          <SourceField label={t`Collection folder`} htmlFor="receiving-collection-root">
            <Input
              id="receiving-collection-root"
              className={sourceInputClass}
              value={current.collection_root}
              required
              onChange={(e) => change('collection_root', e.target.value)}
            />
          </SourceField>
          <SourceField
            label={t`Same folder on ${hostLabel}`}
            htmlFor="receiving-local-root"
            aside={
              <InfoTip label={t`About the receiving folder`}>
                {t`This maps the collection folder to the same directory on this host. It must contain the source storage folder shown below. Sign-in stays in each source's trusted setup.`}
              </InfoTip>
            }
          >
            <div className="flex gap-2">
              <Input
                id="receiving-local-root"
                className={sourceInputClass}
                value={current.local_root}
                required
                onChange={(e) => change('local_root', e.target.value)}
              />
              <HostPathPicker
                targetId="local"
                hostLabel={hostLabel}
                label={t`Receiving folder`}
                path={current.local_root}
                onChoose={(path) => change('local_root', path)}
              />
            </div>
          </SourceField>
          <p className="break-all text-xs text-muted-foreground">
            {t`Source storage: ${ph({ storage_root: query.data?.storage_root ?? '' })}`}
          </p>
          <Button type="submit" disabled={save.isPending || query.isPending}>
            {save.isPending ? t`Saving…` : t`Save receiving storage`}
          </Button>
        </form>
      </details>
      {(query.error || save.error) && (
        <p role="alert" className="text-sm text-destructive">
          {(query.error || save.error)?.message}
        </p>
      )}
    </section>
  );
}
