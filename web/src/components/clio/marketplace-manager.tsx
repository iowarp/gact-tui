import type { MarketplaceSummary, PluginCheckReport, PluginMarketplace } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BoxIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { SlotButton } from './extension-parts';
import { CheckReport } from './plugin-check-report';
import { PluginMarketplaceDialog, type PluginMarketplaceInput } from './plugin-marketplace-dialog';
import { MarketplaceSignIns } from './plugin-sign-ins';
import { DialogFrame } from './primitives/dialog-frame';
import { t, ph, plural } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

type Confirm = { kind: 'trust' | 'uninstall'; marketplace: PluginMarketplace };

const shortCommit = (commit?: string) => (commit ? commit.slice(0, 7) : '');

/** Several of the service's sentences, one per line. */
const lines = (sentences: readonly string[]) => (
  <span className="whitespace-pre-line">{sentences.join('\n')}</span>
);

function formatDiagnostic(diagnostic: MarketplaceSummary['diagnostics'][number]): string {
  const message = diagnostic.message.trim() ? diagnostic.message : diagnostic.code;
  const plugin = diagnostic.plugin?.trim();
  if (!plugin) return message;
  const trimmed = message.trimStart();
  if (
    trimmed.startsWith(`${plugin}:`) &&
    (trimmed.length === plugin.length + 1 || /\s/.test(trimmed[plugin.length + 1] ?? ''))
  ) {
    return message;
  }
  return `${plugin}: ${message}`;
}

/** The service's own error and warning sentences for an install or update. */
function diagnosticProblems(summary: MarketplaceSummary): { errors: string[]; warnings: string[] } {
  return {
    errors: summary.diagnostics.filter((d) => d.severity === 'error').map(formatDiagnostic),
    warnings: summary.diagnostics.filter((d) => d.severity === 'warning').map(formatDiagnostic),
  };
}

function summaryText(summary: MarketplaceSummary): string {
  const parts = [
    plural(summary.plugins.length, { one: '# plugin', other: '# plugins' }),
    plural(summary.agents.length, { one: '# agent', other: '# agents' }),
  ];
  if (summary.pending_trust.length)
    parts.push(t`${ph({ count: summary.pending_trust.length })} waiting for trust`);
  return parts.join(', ');
}

/** Report an installed marketplace's outcome, diagnostics, and trust state. */
export function reportMarketplaceInstallSummary(summary: MarketplaceSummary): void {
  const problems = diagnosticProblems(summary);
  if (problems.errors.length) {
    toast.error(t`Installed ${ph({ marketplace: summary.marketplace })} with errors`, {
      description: lines(problems.errors),
    });
    return;
  }
  const description = !summary.trusted
    ? t`${ph({ summary: summaryText(summary) })}. Trust it to load its plugins.`
    : summary.pending_trust.length
      ? t`${ph({ summary: summaryText(summary) })}. Changed executable parts wait for the trust step.`
      : summaryText(summary);
  if (problems.warnings.length) {
    toast.warning(t`Installed ${ph({ marketplace: summary.marketplace })} with warnings`, {
      description: lines([description, ...problems.warnings]),
    });
    return;
  }
  toast.success(t`Installed ${ph({ marketplace: summary.marketplace })}`, { description });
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
export function useMarketplaceManager(options?: { onInstalled?: () => void }): MarketplaceManager {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { captureOrigin, canApplyLiveUi, canInvalidateEndpointCache } = useConnectionActionOrigin();
  const [installing, setInstalling] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>();
  const [report, setReport] = useState<PluginCheckReport>();
  const captureActionOrigin = () => ({ origin: captureOrigin(), settings });
  const invalidate = (
    originSettings: { endpoint: string; token?: string } = settings,
    origin?: ConnectionActionOrigin,
  ) =>
    invalidatePluginDependents(queryClient, originSettings, [], {
      includeEndpointReads: canInvalidateEndpointCache(origin),
    });
  /** Whether this connection lists the marketplace as pinned to its installed commit. */
  const knownPinned = (
    name: string,
    originSettings: { endpoint: string; token?: string } = settings,
  ) =>
    queryClient
      .getQueryData<
        PluginMarketplace[]
      >(queryKeys.key('plugin-marketplaces', originSettings.endpoint, connectionScope(originSettings)))
      ?.some((marketplace) => marketplace.name === name && marketplace.pinned) ?? false;
  const install = useMutation({
    mutationFn: (input: PluginMarketplaceInput) => repository.installPluginMarketplace(input),
    onMutate: captureActionOrigin,
    onSuccess: async (summary, _input, context) => {
      const origin = context?.origin;
      const originSettings = context?.settings ?? settings;
      if (canApplyLiveUi(origin)) {
        setInstalling(false);
        options?.onInstalled?.();
      }
      await invalidate(originSettings, origin);
      if (!canApplyLiveUi(origin)) return;
      reportMarketplaceInstallSummary(summary);
    },
  });
  const trust = useMutation({
    mutationFn: (name: string) => repository.trustPluginMarketplace(name),
    onMutate: captureActionOrigin,
    onSuccess: async (_value, _name, context) => {
      await invalidate(context?.settings ?? settings, context?.origin);
    },
    onError: (error: Error, _name, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      toast.error(t`Trust step failed`, { description: error.message });
    },
    onSettled: (_data, _error, _name, context) => {
      if (canApplyLiveUi(context?.origin)) setConfirm(undefined);
    },
  });
  const reportUpdateSummary = (
    summary: MarketplaceSummary,
    originSettings: { endpoint: string; token?: string } = settings,
  ) => {
    const name = summary.marketplace;
    const problems = diagnosticProblems(summary);
    if (problems.errors.length) {
      toast.error(
        summary.updated === false
          ? t`Could not update ${ph({ name })}`
          : t`Updated ${ph({ name })} with errors`,
        { description: lines(problems.errors) },
      );
      return;
    }
    if (summary.updated === false && summary.held_reason === 'clio_version_too_old') {
      toast.info(t`Update held for ${ph({ name: summary.marketplace })}`, {
        description: summary.required_clio_version
          ? t`Requires ${ph({ agent: vocab.agent })} ${ph({ required: summary.required_clio_version })} (installed: ${ph({ current: summary.clio_version ?? '' })}).`
          : summary.message || t`Requires a newer ${ph({ agent: vocab.agent })} version.`,
      });
      return;
    }
    const commit = shortCommit(summary.commit);
    const warnings = problems.warnings;
    const withWarnings = (description: string) => lines([description, ...warnings]);
    if (summary.pinned || summary.held_reason === 'pinned' || knownPinned(name, originSettings)) {
      toast.info(t`${ph({ name })} stays pinned`, {
        description: withWarnings(
          commit
            ? t`It stays on commit ${ph({ commit })}. Unpin it to follow its branch.`
            : t`It stays on its pinned commit. Unpin it to follow its branch.`,
        ),
      });
      return;
    }
    if (summary.updated === false) {
      toast.info(
        summary.up_to_date
          ? t`${ph({ name })} is already up to date`
          : t`${ph({ name })} did not change`,
        {
          description: withWarnings(
            summary.message ||
              (commit ? t`It stays on commit ${ph({ commit })}.` : summaryText(summary)),
          ),
        },
      );
      return;
    }
    const description = summary.pending_trust.length
      ? t`${ph({ summary: summaryText(summary) })}. Changed executable parts wait for the trust step.`
      : summaryText(summary);
    if (warnings.length) {
      toast.warning(t`Updated ${ph({ name })} with warnings`, {
        description: withWarnings(description),
      });
      return;
    }
    toast.success(t`Updated ${ph({ name })}`, { description });
  };
  const update = useMutation({
    mutationFn: (name: string) => repository.updatePluginMarketplace(name),
    onMutate: captureActionOrigin,
    onSuccess: async (summary, _name, context) => {
      const originSettings = context?.settings ?? settings;
      await invalidate(originSettings, context?.origin);
      if (!canApplyLiveUi(context?.origin)) return;
      reportUpdateSummary(summary, originSettings);
    },
    onError: (error: Error, _name, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      toast.error(t`Update failed`, { description: error.message });
    },
  });
  const configure = useMutation({
    mutationFn: (args: { name: string; input: { ref?: string; pinned?: boolean } }) =>
      repository.configurePluginMarketplace(args.name, args.input),
    onMutate: captureActionOrigin,
    onSuccess: async (marketplace, _args, context) => {
      await invalidate(context?.settings ?? settings, context?.origin);
      if (!canApplyLiveUi(context?.origin)) return;
      toast.success(t`Updated settings for ${ph({ name: marketplace.name })}`, {
        description: marketplace.pinned
          ? t`Pinned to current commit.`
          : marketplace.ref
            ? t`Following branch ${ph({ branch: marketplace.ref })}.`
            : t`Following default branch.`,
      });
    },
    onError: (error: Error, _args, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      toast.error(t`Could not update marketplace settings`, { description: error.message });
    },
  });
  const reloadMany = async (names: string[]) => {
    if (!names.length || reloading) return;
    const { origin, settings: originSettings } = captureActionOrigin();
    setReloading(true);
    let attempted = false;
    try {
      for (const name of names) {
        if (!canApplyLiveUi(origin)) break;
        attempted = true;
        try {
          const summary = await repository.updatePluginMarketplace(name);
          if (canApplyLiveUi(origin)) reportUpdateSummary(summary, originSettings);
        } catch (error) {
          if (canApplyLiveUi(origin)) {
            toast.error(t`Update failed`, {
              description: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
      if (attempted) await invalidate(originSettings, origin);
    } finally {
      if (canApplyLiveUi(origin)) setReloading(false);
    }
  };
  const uninstall = useMutation({
    mutationFn: (name: string) => repository.uninstallPluginMarketplace(name),
    onMutate: captureActionOrigin,
    onSuccess: async (_value, name, context) => {
      await invalidate(context?.settings ?? settings, context?.origin);
      if (!canApplyLiveUi(context?.origin)) return;
      toast.success(t`Uninstalled ${name}`);
    },
    onError: (error: Error, _name, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      toast.error(t`Uninstall failed`, { description: error.message });
    },
    onSettled: (_data, _error, _name, context) => {
      if (canApplyLiveUi(context?.origin)) setConfirm(undefined);
    },
  });
  const check = useMutation({
    mutationFn: (name: string) => repository.checkPlugins({ installed: name }),
    onMutate: captureActionOrigin,
    onSuccess: (result, _name, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      setReport(result);
    },
    onError: (error: Error, _name, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      toast.error(t`Plugin check failed`, { description: error.message });
    },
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
    openInstall: () => {
      // A new install form starts clean: the last attempt's refusal belongs to that attempt.
      // An install still running keeps its state so its outcome still reaches this form.
      if (!install.isPending) install.reset();
      setInstalling(true);
    },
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
                ? t`The update changes parts that run on this service: agents, commands, servers or hooks. Until you trust it, the installed version keeps running.`
                : t`Its plugins can run commands, start servers and run hooks on this service. Trust only sources you know. An update that changes executable parts asks again.`
              : t`Its plugins and agents leave the + menu. Conversations already running keep their pinned plugins until they end.`}
          </p>
          {confirm?.kind === 'trust' ? (
            <MarketplaceSignIns name={confirm.marketplace.name} />
          ) : null}
          {target?.source ? (
            <p className="mt-2 truncate font-mono text-xs text-faint">{target.source}</p>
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
  if (pendingUpdates || marketplace.agents_pending_trust)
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
