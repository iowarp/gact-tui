import type { MarketplaceSummary, PluginCheckReport, PluginMarketplace } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BoxIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { SlotButton } from './extension-parts';
import { CheckReport } from './plugin-check-report';
import { PluginMarketplaceDialog, type PluginMarketplaceInput } from './plugin-marketplace-dialog';
import { DialogFrame } from './primitives/dialog-frame';
import { t, ph, plural } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

type Confirm = { kind: 'trust' | 'uninstall'; marketplace: PluginMarketplace };

function summaryText(summary: MarketplaceSummary): string {
  const parts = [
    plural(summary.plugins.length, { one: '# plugin', other: '# plugins' }),
    plural(summary.agents.length, { one: '# agent', other: '# agents' }),
  ];
  if (summary.pending_trust.length)
    parts.push(t`${ph({ count: summary.pending_trust.length })} waiting for trust`);
  return parts.join(', ');
}

/** What the page can ask of a marketplace; each change asks first where it widens trust or removes. */
export interface MarketplaceManager {
  busy: boolean;
  updating: (name: string) => boolean;
  checking: (name: string) => boolean;
  configuring: (name: string) => boolean;
  reloading: boolean;
  openInstall: () => void;
  /** Ask before trusting a marketplace or its waiting update. */
  requestTrust: (marketplace: PluginMarketplace) => void;
  requestUninstall: (marketplace: PluginMarketplace) => void;
  update: (name: string) => void;
  reloadMany: (names: string[]) => Promise<void>;
  configure: (name: string, input: { ref?: string; pinned?: boolean }) => void;
  check: (name: string) => void;
  /** The install and confirmation dialogs; render once. */
  dialogs: ReactNode;
  /** The latest plugin check, or nothing. */
  report: ReactNode;
}

/** The single owner of marketplace installation, trust, updates, checks and removal. */
export function useMarketplaceManager(options?: {
  onInstalled?: () => void;
}): MarketplaceManager {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const [installing, setInstalling] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>();
  const [report, setReport] = useState<PluginCheckReport>();
  const invalidate = () =>
    Promise.all(
      (
        [
          'plugin-marketplaces',
          'plugin-marketplace-updates',
          'plugins',
          'agents',
          'agent-resolution',
          'session-agent',
        ] as const
      ).map((namespace) =>
        queryClient.invalidateQueries({ queryKey: queryKeys.key(namespace, settings.endpoint) }),
      ),
    );
  const install = useMutation({
    mutationFn: (input: PluginMarketplaceInput) => repository.installPluginMarketplace(input),
    onSuccess: async (summary) => {
      setInstalling(false);
      options?.onInstalled?.();
      await invalidate();
      toast.success(t`Installed ${ph({ marketplace: summary.marketplace })}`, {
        description: summary.trusted
          ? summaryText(summary)
          : t`${ph({ summary: summaryText(summary) })}. Trust it to load its plugins.`,
      });
    },
  });
  const trust = useMutation({
    mutationFn: (name: string) => repository.trustPluginMarketplace(name),
    onSuccess: async () => {
      await invalidate();
    },
    onError: (error: Error) => toast.error(t`Trust step failed`, { description: error.message }),
    onSettled: () => setConfirm(undefined),
  });
  const reportUpdateSummary = (summary: MarketplaceSummary) => {
    if (summary.updated === false && summary.held_reason === 'clio_version_too_old') {
      toast.info(t`Update held for ${ph({ name: summary.marketplace })}`, {
        description: summary.required_clio_version
          ? t`Requires ${ph({ agent: vocab.agent })} ${ph({ required: summary.required_clio_version })} (installed: ${ph({ current: summary.clio_version ?? '' })}).`
          : summary.message || t`Requires a newer ${ph({ agent: vocab.agent })} version.`,
      });
      return;
    }
    toast.success(t`Updated ${ph({ name: summary.marketplace })}`, {
      description: summary.pending_trust.length
        ? t`${ph({ summary: summaryText(summary) })}. Changed executable parts wait for the trust step.`
        : summaryText(summary),
    });
  };
  const update = useMutation({
    mutationFn: (name: string) => repository.updatePluginMarketplace(name),
    onSuccess: async (summary) => {
      await invalidate();
      reportUpdateSummary(summary);
    },
    onError: (error: Error) => toast.error(t`Update failed`, { description: error.message }),
  });
  const configure = useMutation({
    mutationFn: (args: { name: string; input: { ref?: string; pinned?: boolean } }) =>
      repository.configurePluginMarketplace(args.name, args.input),
    onSuccess: async (marketplace) => {
      await invalidate();
      toast.success(t`Updated settings for ${ph({ name: marketplace.name })}`, {
        description: marketplace.pinned
          ? t`Pinned to current commit.`
          : marketplace.ref
            ? t`Following branch ${ph({ branch: marketplace.ref })}.`
            : t`Following default branch.`,
      });
    },
    onError: (error: Error) =>
      toast.error(t`Could not update marketplace settings`, { description: error.message }),
  });
  const reloadMany = async (names: string[]) => {
    if (!names.length || reloading) return;
    setReloading(true);
    try {
      for (const name of names) {
        try {
          const summary = await repository.updatePluginMarketplace(name);
          reportUpdateSummary(summary);
        } catch (error) {
          toast.error(t`Update failed`, {
            description: error instanceof Error ? error.message : String(error),
          });
        }
      }
      await invalidate();
    } finally {
      setReloading(false);
    }
  };
  const uninstall = useMutation({
    mutationFn: (name: string) => repository.uninstallPluginMarketplace(name),
    onSuccess: async (_value, name) => {
      await invalidate();
      toast.success(t`Uninstalled ${name}`);
    },
    onError: (error: Error) => toast.error(t`Uninstall failed`, { description: error.message }),
    onSettled: () => setConfirm(undefined),
  });
  const check = useMutation({
    mutationFn: (name: string) => repository.checkPlugins({ installed: name }),
    onSuccess: setReport,
    onError: (error: Error) => toast.error(t`Plugin check failed`, { description: error.message }),
  });
  const busy =
    trust.isPending || update.isPending || uninstall.isPending || configure.isPending || reloading;
  const target = confirm?.marketplace;
  const trustingUpdate = confirm?.kind === 'trust' && Boolean(target?.trusted);
  return {
    busy,
    updating: (name) => update.isPending && update.variables === name,
    checking: (name) => check.isPending && check.variables === name,
    configuring: (name) => configure.isPending && configure.variables?.name === name,
    reloading,
    openInstall: () => setInstalling(true),
    requestTrust: (marketplace) => setConfirm({ kind: 'trust', marketplace }),
    requestUninstall: (marketplace) => setConfirm({ kind: 'uninstall', marketplace }),
    update: (name) => update.mutate(name),
    reloadMany,
    configure: (name, input) => configure.mutate({ name, input }),
    check: (name) => check.mutate(name),
    report: report ? <CheckReport onClose={() => setReport(undefined)} report={report} /> : null,
    dialogs: (
      <>
        {installing ? (
          <PluginMarketplaceDialog
            error={install.error?.message}
            onInstall={(input) => install.mutate(input)}
            onOpenChange={setInstalling}
            open
            pending={install.isPending}
          />
        ) : null}
        <DialogFrame
          icon={<BoxIcon />}
          onOpenChange={(open) => (open ? undefined : setConfirm(undefined))}
          open={Boolean(confirm)}
          title={
            confirm?.kind === 'trust'
              ? trustingUpdate
                ? t`Trust the update from ${ph({ name: target?.name ?? '' })}?`
                : t`Trust ${ph({ name: target?.name ?? '' })}?`
              : t`Uninstall ${ph({ name: target?.name ?? '' })}?`
          }
          confirm={{
            label:
              confirm?.kind === 'trust'
                ? trustingUpdate
                  ? t`Trust update`
                  : t`Trust marketplace`
                : t`Uninstall`,
            tone: confirm?.kind === 'uninstall' ? 'destructive' : 'default',
            disabled: busy,
            onConfirm: () => {
              if (!confirm) return;
              if (confirm.kind === 'trust') trust.mutate(confirm.marketplace.name);
              else uninstall.mutate(confirm.marketplace.name);
            },
          }}
        >
          <p className="leading-5 text-muted-foreground">
            {confirm?.kind === 'trust'
              ? trustingUpdate
                ? t`The update changes parts that run on this service: commands, servers or hooks. Until you trust it, the installed version keeps running.`
                : t`Its plugins can run commands, start servers and run hooks on this service. Trust only sources you know. An update that changes executable parts asks again.`
              : t`Its plugins and agents leave the + menu. Conversations already running keep their pinned plugins until they end.`}
          </p>
          {target?.source ? (
            <p className="mt-2 truncate font-mono text-xs text-faint">
              {target.source}
            </p>
          ) : null}
        </DialogFrame>
      </>
    ),
  };
}

/** The Trust or Update button a marketplace row and pane offer, or nothing. */
export function marketplaceSlot(
  marketplace: PluginMarketplace,
  pendingUpdates: number,
  manager: MarketplaceManager,
): ReactNode {
  if (!marketplace.trusted)
    return (
      <SlotButton
        disabled={manager.busy}
        label={t`Trust ${ph({ name: marketplace.name })}`}
        onClick={() => manager.requestTrust(marketplace)}
      >
        {t`Trust`}
      </SlotButton>
    );
  if (pendingUpdates)
    return (
      <SlotButton
        disabled={manager.busy}
        label={t`Trust the update from ${ph({ name: marketplace.name })}`}
        onClick={() => manager.requestTrust(marketplace)}
      >
        {t`Trust`}
      </SlotButton>
    );
  return (
    <SlotButton
      disabled={manager.busy}
      label={t`Reload ${ph({ name: marketplace.name })}`}
      onClick={() => manager.update(marketplace.name)}
    >
      {manager.updating(marketplace.name) ? t`Reloading…` : t`Reload`}
    </SlotButton>
  );
}
