import { AlertCircleIcon, CheckCircle2Icon } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import {
  isExternalAgentNonExternalSessionError,
  useAgentExternalSettings,
  useExternalAgents,
  useSessionExternalAgentSettings,
  useSetExternalAgentSetting,
  type ExternalAgentEntry,
  type ExternalAgentSetting,
  type ExternalAgentSettingsState,
} from '@/lib/external-agents';
import {
  formatExternalAgentSettingError,
  formatExternalAgentSettingsReadError,
} from '@/lib/friendly-error';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { AdjustIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { t } from '@lingui/core/macro';
import { StateView } from '@clio/view-kit/react/state-view';

const A2A_SETTINGS_EXTENSION_URI = 'urn:iowarp:clio:agent-settings:v1';

function isReadOnlyA2aSettingsState(state: ExternalAgentSettingsState | null | undefined): boolean {
  if (!state || state.protocol.trim().toLowerCase() !== 'a2a') return false;
  if (state.active || state.editable) return false;
  if (state.settings_extension?.trim() || state.extension_uri?.trim()) return false;
  const extensions = state.agent_card?.capabilities?.extensions;
  if (
    Array.isArray(extensions) &&
    extensions.some(
      (ext) => ext && typeof ext.uri === 'string' && ext.uri.trim() === A2A_SETTINGS_EXTENSION_URI,
    )
  ) {
    return false;
  }
  return true;
}

export interface ExternalAgentSettingsProps {
  /** Session ID bound to an external agent, if a live session is active. */
  sessionId?: string;
  /** External agent ID (used to show availability/protocol metadata even without an active session). */
  agentId?: string;
  /**
   * 'strip' renders compact inline controls beside the model picker in the composer / Code view.
   * 'panel' renders the full settings & Agent Card panel inside Settings -> Extensions or Code view.
   */
  variant?: 'strip' | 'panel';
  className?: string;
}

function SettingControl({
  setting,
  disabled,
  compact,
  onChange,
}: {
  setting: ExternalAgentSetting;
  disabled: boolean;
  compact: boolean;
  onChange: (value: string | boolean) => void;
}) {
  if (setting.type === 'boolean') {
    const checked = Boolean(setting.current_value);
    if (compact) {
      return (
        <button
          aria-pressed={checked}
          className={cn(
            'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs transition-colors',
            checked
              ? 'border-primary/40 bg-primary/10 text-foreground'
              : 'border-border bg-background text-muted-foreground hover:text-foreground',
            disabled && 'pointer-events-none opacity-60',
          )}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          {...hintProps(setting.description || setting.name)}
          type="button"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 rounded-full',
              checked ? 'bg-primary' : 'bg-muted-foreground/50',
            )}
          />
          <span className="truncate">{setting.name}</span>
        </button>
      );
    }
    return (
      <label className="flex cursor-pointer items-start justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm">
        <span className="min-w-0">
          <span className="block font-medium text-foreground">{setting.name}</span>
          {setting.description ? (
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {setting.description}
            </span>
          ) : null}
        </span>
        <input
          checked={checked}
          className="mt-1 size-4 accent-primary"
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
          type="checkbox"
        />
      </label>
    );
  }

  const currentStr = String(setting.current_value ?? '');
  const hasGroups = Array.isArray(setting.groups) && setting.groups.length > 0;
  const flatOptions = Array.isArray(setting.options) ? setting.options : [];

  if (compact) {
    return (
      <label
        className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-1.5 text-xs text-muted-foreground hover:border-foreground/30"
        {...hintProps(setting.description || setting.name)}
      >
        <span className="shrink-0 text-[11px]">{setting.name}:</span>
        <select
          aria-label={setting.name}
          className="max-w-36 cursor-pointer bg-transparent font-medium text-foreground outline-none disabled:cursor-not-allowed disabled:opacity-60"
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
          value={currentStr}
        >
          {hasGroups
            ? setting.groups!.map((group) => (
                <optgroup key={group.group} label={group.name}>
                  {group.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.name}
                    </option>
                  ))}
                </optgroup>
              ))
            : flatOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.name}
                </option>
              ))}
        </select>
      </label>
    );
  }

  return (
    <div className="rounded-md border border-border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-foreground">{setting.name}</div>
          {setting.description ? (
            <div className="mt-0.5 text-xs text-muted-foreground">{setting.description}</div>
          ) : null}
        </div>
        <select
          aria-label={setting.name}
          className="h-8 min-w-36 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-primary disabled:opacity-60"
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
          value={currentStr}
        >
          {hasGroups
            ? setting.groups!.map((group) => (
                <optgroup key={group.group} label={group.name}>
                  {group.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.name}
                    </option>
                  ))}
                </optgroup>
              ))
            : flatOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.name}
                </option>
              ))}
        </select>
      </div>
    </div>
  );
}

/**
 * Shared settings surface for ANY connected external agent (ACP Session Config Options
 * or A2A Agent Card + urn:iowarp:clio:agent-settings:v1).
 *
 * Rendered both inline beside the model picker (`variant="strip"`) and inside
 * Settings -> Extensions / Code view (`variant="panel"`).
 */
export function ExternalAgentSettings({
  sessionId,
  agentId,
  variant = 'panel',
  className,
}: ExternalAgentSettingsProps) {
  const agentsQuery = useExternalAgents(Boolean(agentId || variant === 'panel'));
  const sessionSettingsQuery = useSessionExternalAgentSettings(sessionId, Boolean(sessionId));
  const agentSettingsQuery = useAgentExternalSettings(agentId, Boolean(!sessionId && agentId));

  const rawState = sessionId ? sessionSettingsQuery.data : agentSettingsQuery.data;
  const effectiveSessionId = sessionId;
  const activeQuery = sessionId ? sessionSettingsQuery : agentSettingsQuery;
  const state =
    activeQuery.isError && isExternalAgentNonExternalSessionError(activeQuery.error)
      ? null
      : rawState;
  const setSetting = useSetExternalAgentSetting(effectiveSessionId);
  const { scope, captureOrigin, canApplyLiveUi, isMounted } = useConnectionActionOrigin();
  const [pendingTargets, setPendingTargets] = useState<Record<string, number>>({});
  const currentSessionIdRef = useRef(effectiveSessionId);
  useLayoutEffect(() => {
    currentSessionIdRef.current = effectiveSessionId;
  }, [effectiveSessionId]);

  const currentTargetKey = effectiveSessionId ? `${scope}\0${effectiveSessionId}` : '';
  const isTargetPending = currentTargetKey ? (pendingTargets[currentTargetKey] ?? 0) > 0 : false;

  const agent: ExternalAgentEntry | undefined = (agentsQuery.data ?? []).find(
    (entry) => entry.id === (agentId ?? state?.agent_id),
  );
  const settings = state?.settings ?? [];
  const protocol = (state?.protocol ?? agent?.protocol ?? '').toUpperCase();
  const canEdit = Boolean(effectiveSessionId) && Boolean(state?.active);

  const cardCaps = state?.agent_card?.capabilities;
  const capabilityBadges: Array<{ key: string; label: string; title?: string }> = [];
  if (cardCaps && typeof cardCaps === 'object') {
    if (cardCaps.streaming) {
      capabilityBadges.push({ key: 'streaming', label: t`Streaming` });
    }
    if (cardCaps.pushNotifications) {
      capabilityBadges.push({ key: 'pushNotifications', label: t`Push notifications` });
    }
    if (cardCaps.stateTransitionHistory) {
      capabilityBadges.push({ key: 'stateTransitionHistory', label: t`State history` });
    }
    if (Array.isArray(cardCaps.extensions)) {
      for (const ext of cardCaps.extensions) {
        if (ext && typeof ext.uri === 'string' && ext.uri.trim()) {
          const shortLabel = ext.uri.split(':').slice(-2).join(':');
          capabilityBadges.push({
            key: `ext:${ext.uri}`,
            label: shortLabel || ext.uri,
            title: ext.description ? `${ext.uri} — ${ext.description}` : ext.uri,
          });
        }
      }
    }
  }

  const handleChange = (setting: ExternalAgentSetting, value: string | boolean) => {
    if (!effectiveSessionId || !canEdit) return;
    const origin = captureOrigin();
    const targetSessionId = effectiveSessionId;
    const targetKey = `${origin.scope}\0${targetSessionId}`;

    setPendingTargets((current) => ({
      ...current,
      [targetKey]: (current[targetKey] ?? 0) + 1,
    }));

    void setSetting
      .mutateAsync({ settingId: setting.id, value })
      .catch((error: unknown) => {
        if (!canApplyLiveUi(origin) || currentSessionIdRef.current !== targetSessionId) {
          return;
        }
        toast.error(formatExternalAgentSettingError(error));
      })
      .finally(() => {
        if (!isMounted()) return;
        setPendingTargets((current) => {
          const remaining = (current[targetKey] ?? 0) - 1;
          if (remaining <= 0) {
            const { [targetKey]: _removed, ...rest } = current;
            return rest;
          }
          return { ...current, [targetKey]: remaining };
        });
      });
  };

  const readError =
    activeQuery.isError &&
    activeQuery.error &&
    !isExternalAgentNonExternalSessionError(activeQuery.error)
      ? activeQuery.error
      : null;
  const readErrorCopy = readError
    ? formatExternalAgentSettingsReadError(readError, Boolean(state))
    : null;
  const handleRetry = () => {
    void activeQuery.refetch();
  };
  const readErrorView = readErrorCopy ? (
    <StateView
      action={{
        disabled: activeQuery.isFetching,
        label: activeQuery.isFetching ? t`Retrying…` : t`Retry`,
        onClick: handleRetry,
      }}
      className={
        variant === 'strip'
          ? 'w-fit max-w-full rounded-md border border-destructive/30 bg-destructive/5 px-2 py-0.5 text-xs'
          : 'rounded-md border border-destructive/30 bg-destructive/5'
      }
      detail={readErrorCopy.detail}
      kind="error"
      size="row"
      title={readErrorCopy.title}
      wrapDetail
    />
  ) : null;

  if (variant === 'strip') {
    if (!effectiveSessionId) return null;
    // Skip duplicate model option in the compact strip when CLIO's own model picker is beside it
    const stripSettings = settings.filter((item) => item.category !== 'model');
    if (stripSettings.length === 0 && !readErrorView) return null;
    return (
      <div
        aria-label={t`Connected agent settings`}
        className={cn('inline-flex max-w-full flex-wrap items-center gap-1.5', className)}
        data-slot="external-agent-settings-strip"
      >
        {stripSettings.map((setting) => (
          <SettingControl
            compact
            disabled={!canEdit || isTargetPending}
            key={setting.id}
            onChange={(value) => handleChange(setting, value)}
            setting={setting}
          />
        ))}
        {readErrorView}
      </div>
    );
  }

  return (
    <div
      className={cn('space-y-3', className)}
      data-slot="external-agent-settings-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AdjustIcon aria-hidden="true" className="size-4 text-muted-foreground" />
          <span>{t`Connected agent settings`}</span>
          {protocol ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {protocol}
            </span>
          ) : null}
        </div>
        {agent ? (
          agent.availability.available ? (
            <span className="inline-flex items-center gap-1 text-xs text-success">
              <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
              {t`Available`}
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1 text-xs text-muted-foreground"
              {...hintProps(agent.availability.message)}
            >
              <AlertCircleIcon aria-hidden="true" className="size-3.5" />
              {t`Unavailable`}
            </span>
          )
        ) : null}
      </div>

      {agent && !agent.availability.available ? (
        <div
          className="rounded-md border border-border bg-muted/40 p-3 text-xs"
          role="status"
        >
          <p className="font-medium text-foreground">{agent.availability.message}</p>
          {agent.availability.fix ? (
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
              {agent.availability.fix}
            </p>
          ) : null}
        </div>
      ) : null}

      {state?.agent_card ? (
        <div className="rounded-md border border-border p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-medium text-foreground">
              {state.agent_card.name || state.agent_id}
            </span>
            {state.agent_card.version ? (
              <span className="text-muted-foreground">v{state.agent_card.version}</span>
            ) : null}
          </div>
          {state.agent_card.description ? (
            <p className="mt-1 text-muted-foreground">{state.agent_card.description}</p>
          ) : null}
          {capabilityBadges.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1" data-slot="a2a-card-capabilities">
              {capabilityBadges.map((cap) => (
                <span
                  className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  key={cap.key}
                  {...hintProps(cap.title ?? cap.label)}
                >
                  {cap.label}
                </span>
              ))}
            </div>
          ) : null}
          {Array.isArray(state.agent_card.skills) && state.agent_card.skills.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {state.agent_card.skills.map((skill, index) => (
                <span
                  className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground"
                  key={skill.id ?? skill.name ?? index}
                  {...hintProps(skill.description)}
                >
                  {skill.name || skill.id}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {effectiveSessionId || state || readErrorView || activeQuery.isLoading ? (
        activeQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">{t`Loading agent settings…`}</p>
        ) : (
          <>
            {readErrorView}
            {settings.length > 0 ? (
              <div className="space-y-2">
                {settings.map((setting) => (
                  <SettingControl
                    compact={false}
                    disabled={!canEdit || isTargetPending}
                    key={setting.id}
                    onChange={(value) => handleChange(setting, value)}
                    setting={setting}
                  />
                ))}
              </div>
            ) : !readErrorView ? (
              <p className="text-xs text-muted-foreground">
                {isReadOnlyA2aSettingsState(state)
                  ? t`This A2A agent did not advertise configurable settings (Agent Card is read-only).`
                  : effectiveSessionId
                    ? t`No configurable settings reported for this session yet.`
                    : t`Start a session with this agent to view and change its live settings.`}
              </p>
            ) : null}
          </>
        )
      ) : (
        <p className="text-xs text-muted-foreground">
          {t`Start a session with this agent to view and change its live settings.`}
        </p>
      )}
    </div>
  );
}
