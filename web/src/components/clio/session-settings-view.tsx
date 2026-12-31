import { TransportError, type AgentResolution, type SessionSettingsPatch } from '@clio/core/v3';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { useSessionSettings, settingsNotOffered } from '@/hooks/use-session-settings';
import {
  SETTING_KEYS,
  settingSourceText,
  settingValueText,
  unknownSettings,
} from '@/lib/session-settings';
import { useLiveStore } from '@/store/live-store';
import { StateView } from '@clio/view-kit/react/state-view';
import { SessionSettingsModels } from './session-settings-models';
import { SamplingSettings, TurnTimeoutSetting } from './session-settings-numbers';
import { SessionSettingsTools } from './session-settings-tools';
import { BehaviorsSetting } from './session-settings-behaviors';
import { UnattendedTrustSetting } from './session-settings-trust';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { t } from '@lingui/core/macro';

/** Sends a change; a key the service refuses shows its reason above the settings. */
export type ChangeSettings = (changes: SessionSettingsPatch) => void;

/**
 * The settings of one conversation: which tools the model may call, the models of its
 * helpers and subagents, sampling and the turn's time limit. Every value says where it
 * comes from. A key this build does not know is shown, not edited.
 */
export function SessionSettingsView({
  sessionId,
  resolution,
}: {
  sessionId: string;
  resolution?: AgentResolution;
}) {
  const { view, update } = useSessionSettings(sessionId);
  const session = useLiveStore((state) => state.entities.sessions[sessionId]);
  const root = useLiveStore((state) =>
    view.data && view.data.root_session_id !== sessionId
      ? state.entities.sessions[view.data.root_session_id]
      : undefined,
  );
  if (view.isPending) return <StateView kind="loading" title={t`Loading settings`} />;
  if (!view.data) {
    return settingsNotOffered(view.error) ? (
      <StateView
        detail={t`Update the service to give one conversation settings of its own.`}
        kind="unavailable"
        title={t`This service has no settings for one conversation`}
      />
    ) : (
      <StateView
        action={{ label: t`Retry`, onClick: () => void view.refetch() }}
        detail={view.error?.message}
        kind="error"
        title={t`The settings couldn’t be loaded`}
      />
    );
  }
  const data = view.data;
  const working = session?.state === 'running';
  const change: ChangeSettings = (changes) => update.mutate(changes);
  /** Whether `key` can be changed now: not locked, not saving, not read by a running turn. */
  const editable = (key: string) =>
    !update.isPending &&
    data.settings[key]?.source !== 'managed' &&
    !(working && data.fixed_while_running.includes(key));
  const rows = { data, change, editable };
  const other = unknownSettings(data);
  const shared = data.root_session_id !== sessionId;
  const rootTitle = root?.title;
  return (
    <section
      aria-label={t`Settings for this conversation`}
      className="min-w-0 px-3.5 pb-4"
      data-slot="session-settings"
    >
      <h2 className="pt-3 text-ui font-semibold">{t`Settings for this conversation`}</h2>
      <p className="pt-1 text-meta leading-snug text-muted-foreground">
        {shared
          ? rootTitle
            ? t`Shared with “${rootTitle}”, which this conversation came from. A change applies to both.`
            : t`Shared with the conversation this one came from. A change applies to both.`
          : t`They apply to this conversation and its subagents, and change nothing else.`}
      </p>
      {working ? (
        <p className="pt-1 text-meta leading-snug text-muted-foreground" role="status">
          {t`The agent is working. Settings that are dimmed can change when it finishes.`}
        </p>
      ) : null}
      {update.error ? (
        // Stays in view: the changed row may be far below.
        <Alert className="sticky top-2 z-10 mt-2 shadow-sm" variant="destructive">
          <AlertTitle>{t`The setting was not changed`}</AlertTitle>
          <AlertDescription>{refusalText(update.error)}</AlertDescription>
        </Alert>
      ) : null}
      <SessionSettingsTools {...rows} resolution={resolution} sessionId={sessionId} />
      <BehaviorsSetting sessionId={sessionId} />
      <UnattendedTrustSetting {...rows} />
      <SessionSettingsModels {...rows} resolution={resolution} />
      <SettingsGroupLabel>{t`Sampling and time`}</SettingsGroupLabel>
      {data.settings[SETTING_KEYS.turnTimeout] ? <TurnTimeoutSetting {...rows} /> : null}
      {data.settings[SETTING_KEYS.sampling] ? <SamplingSettings {...rows} /> : null}
      {other.length ? (
        <>
          <SettingsGroupLabel>{t`Other settings`}</SettingsGroupLabel>
          {other.map(([key, setting]) => (
            <SettingsRow key={key} note={settingSourceText(setting)} title={otherSettingTitle(key)}>
              <span
                className="min-w-0 text-meta whitespace-pre-wrap break-words"
                data-slot="settings-value"
              >
                {settingValueText(setting.value)}
              </span>
            </SettingsRow>
          ))}
        </>
      ) : null}
    </section>
  );
}

/** A name a person can read for a setting this window shows and does not edit. */
function otherSettingTitle(key: string): string {
  switch (key) {
    case 'sandbox.write':
      return t`Folders its commands may write`;
    case 'sandbox.env':
      return t`Variables its commands see`;
    case 'sandbox.network':
      return t`Hosts it may reach`;
    default:
      return key;
  }
}

function refusalText(error: Error): string {
  if (!(error instanceof TransportError)) return error.message;
  if (error.code === 'session_setting_turn_running')
    return t`The agent is working and reads this setting when it starts. Change it when the agent finishes, or stop it first.`;
  if (error.code === 'session_setting_needs_person')
    return t`This conversation runs from a script and nobody watches it, so a tool cannot wait for approval. Allow the tool or block it.`;
  return error.message;
}
