import type { AgentResolution, SessionSettings, ToolCallers, ToolPermission } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { HelpIcon } from '@clio/view-kit/react/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import {
  EVERY_OTHER_TOOL,
  SETTING_KEYS,
  settingSourceText,
  toolMapping,
  toolValue,
  withTool,
  type ToolMapping,
  type ToolValueSource,
} from '@/lib/session-settings';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { CALLERS_TEXT, PERMISSION_TEXT } from './plugin-tool-settings-text';
import { StateView } from '@clio/view-kit/react/state-view';
import type { ChangeSettings } from './session-settings-view';
import { SettingsGroupLabel } from './settings-row';
import { CALLERS_ICON, PERMISSION_ICON } from './settings-tools-columns';
import { callersOptions, permissionOptions } from './settings-tools-options';
import { ToolFilterField } from './settings-tools-picker';
import { ChoicePicker, type PickerOption } from '@clio/view-kit/react/option-picker';
import { localizedBuiltinToolTitle } from './tool-presentation';
import { plural, t } from '@lingui/core/macro';

/** `submit` ends a turn, and `*` never covers it. */
const NOT_LISTED = new Set([EVERY_OTHER_TOOL, 'submit']);

interface ToolName {
  name: string;
  title: string;
}

/** The tools the agent has, those it last ran with (a server's included) and those a setting names. */
function useToolNames(
  sessionId: string,
  resolution: AgentResolution | undefined,
  mappings: readonly ToolMapping<string>[],
): ToolName[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const recorded = useQuery({
    queryKey: queryKeys.key('session-toolset', settings.endpoint, sessionId),
    queryFn: async ({ signal }) =>
      (await repository.effectiveAgentToolset(sessionId, signal)) ?? null,
  }).data;
  return useMemo(() => {
    const titles = new Map<string, string>();
    for (const tool of recorded?.tools ?? []) titles.set(tool.name, tool.title);
    for (const tool of resolution?.tools ?? [])
      if (!titles.has(tool.name)) titles.set(tool.name, '');
    for (const mapping of mappings)
      for (const name of Object.keys(mapping)) if (!titles.has(name)) titles.set(name, '');
    return [...titles]
      .filter(([name]) => !NOT_LISTED.has(name))
      .map(([name, title]) => ({
        name,
        title: localizedBuiltinToolTitle(name, title) ?? (title.trim() || name),
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [mappings, recorded, resolution]);
}

/** Which tools the model may call, and whether itself, from its scripts or both. */
export function SessionSettingsTools({
  data,
  change,
  editable,
  resolution,
  sessionId,
}: {
  data: SessionSettings;
  change: ChangeSettings;
  editable: (key: string) => boolean;
  resolution?: AgentResolution;
  sessionId: string;
}) {
  const [filter, setFilter] = useState('');
  const [all, setAll] = useState(false);
  const permissions = data.settings[SETTING_KEYS.permissions];
  const callers = data.settings[SETTING_KEYS.callers];
  const maps = useMemo(
    () => ({
      permission: {
        own: toolMapping<ToolPermission>(data.own[SETTING_KEYS.permissions]),
        now: toolMapping<ToolPermission>(permissions?.value),
      },
      callers: {
        own: toolMapping<ToolCallers>(data.own[SETTING_KEYS.callers]),
        now: toolMapping<ToolCallers>(callers?.value),
      },
    }),
    [callers?.value, data.own, permissions?.value],
  );
  const mappings = useMemo(() => [maps.permission.now, maps.callers.now], [maps]);
  const tools = useToolNames(sessionId, resolution, mappings);
  if (!permissions && !callers) return null;
  const needle = filter.trim().toLocaleLowerCase();
  const isSet = ({ name }: ToolName) => name in maps.permission.now || name in maps.callers.now;
  const shown = needle
    ? tools.filter((tool) => `${tool.title}\n${tool.name}`.toLocaleLowerCase().includes(needle))
    : all
      ? tools
      : tools.filter(isSet);
  const hidden = tools.length - shown.length;
  const row = (tool: ToolName) => (
    <ToolRow change={change} editable={editable} key={tool.name} maps={maps} tool={tool} />
  );
  return (
    <>
      <SettingsGroupLabel
        info={t`A blocked tool is hidden from the agent, and a call to it is refused. The agent can call a tool itself, from a script it writes, or both.`}
      >
        {t`Tools the agent may call`}
      </SettingsGroupLabel>
      {[permissions, callers].find((setting) => setting?.source === 'managed') ? (
        <p className="pb-1 text-label text-muted-foreground">
          {settingSourceText(
            [permissions, callers].find((setting) => setting?.source === 'managed'),
          )}
        </p>
      ) : null}
      <ToolFilterField className="mb-1" onChange={setFilter} value={filter} />
      <div
        aria-hidden="true"
        className={cn(ROW, 'py-1 text-label text-muted-foreground @max-md/agent-settings:hidden')}
      >
        <span>{t`Tool`}</span>
        <span>{COLUMN.permission}</span>
        <span>{COLUMN.callers}</span>
      </div>
      <ul aria-label={t`Tools the agent may call`} className="min-w-0">
        {needle ? null : row({ name: EVERY_OTHER_TOOL, title: t`Every other tool` })}
        {shown.map(row)}
      </ul>
      {needle && !shown.length ? (
        <StateView kind="empty" size="row" title={t`No tool matches.`} />
      ) : null}
      {!needle && (hidden || all) ? (
        <Button
          aria-expanded={all}
          className="mt-1.5 -ml-2 cursor-pointer"
          onClick={() => setAll(!all)}
          size="xs"
          variant="ghost"
        >
          {all
            ? t`Show only tools with a setting`
            : plural(tools.length, { one: 'Show # tool', other: 'Show all # tools' })}
        </Button>
      ) : null}
    </>
  );
}

const COLUMN = { permission: t`Permission`, callers: t`Called by` };
const ROW =
  'grid min-w-0 gap-x-3 @max-md/agent-settings:grid-cols-2 @md/agent-settings:grid-cols-[minmax(0,1fr)_10.5rem_10.5rem]';

type Choice<Value extends string> = Value | 'inherit' | 'service';

interface ToolMaps {
  permission: { own: ToolMapping<ToolPermission>; now: ToolMapping<ToolPermission> };
  callers: { own: ToolMapping<ToolCallers>; now: ToolMapping<ToolCallers> };
}

function ToolRow({
  tool,
  maps,
  change,
  editable,
}: {
  tool: ToolName;
  maps: ToolMaps;
  change: ChangeSettings;
  editable: (key: string) => boolean;
}) {
  const every = tool.name === EVERY_OTHER_TOOL;
  const id = useId();
  const permission = toolValue(tool.name, maps.permission.now, maps.permission.own);
  const callers = toolValue(tool.name, maps.callers.now, maps.callers.own);
  const runsScripts = tool.name === 'run_python';
  return (
    <li
      aria-labelledby={id}
      className={cn(ROW, 'gap-y-1.5 border-b border-border/70 py-2')}
      data-session-tool={tool.name}
    >
      <div className="min-w-0 @max-md/agent-settings:col-span-2" id={id}>
        <div className="text-ui leading-snug break-words">{tool.title}</div>
        {every ? (
          <div className="text-label text-pretty text-muted-foreground">
            {t`Tools without a line of their own`}
          </div>
        ) : tool.title === tool.name ? null : (
          <div className="font-mono text-label break-all text-muted-foreground">{tool.name}</div>
        )}
      </div>
      <ToolChoice
        disabled={!editable(SETTING_KEYS.permissions)}
        everySet={!every && Boolean(maps.permission.own[EVERY_OTHER_TOOL])}
        from={permission.from}
        icon={permission.value ? PERMISSION_ICON[permission.value] : HelpIcon}
        label={permission.value ? PERMISSION_TEXT[permission.value].label : undefined}
        column={COLUMN.permission}
        decides={t`Plugin and approval mode`}
        name={t`Permission: ${tool.title}`}
        onChoose={(value) =>
          change({
            [SETTING_KEYS.permissions]: withTool(maps.permission.own, tool.name, value),
          })
        }
        options={permissionOptions()}
        own={maps.permission.own[tool.name]}
      />
      <ToolChoice
        disabled={!editable(SETTING_KEYS.callers)}
        everySet={!every && Boolean(maps.callers.own[EVERY_OTHER_TOOL])}
        from={callers.from}
        icon={callers.value ? CALLERS_ICON[callers.value] : HelpIcon}
        label={callers.value ? CALLERS_TEXT[callers.value].label : undefined}
        column={COLUMN.callers}
        decides={t`Its plugin decides`}
        name={t`Called by: ${tool.title}`}
        onChoose={(value) =>
          change({ [SETTING_KEYS.callers]: withTool(maps.callers.own, tool.name, value) })
        }
        // A script cannot start itself.
        options={callersOptions().filter((option) => !runsScripts || option.value !== 'code')}
        own={maps.callers.own[tool.name]}
      />
    </li>
  );
}

const SOURCE_TEXT: Record<ToolValueSource, string> = {
  own: t`This conversation`,
  service: t`Service setting`,
  every: t`As every other tool`,
  none: '',
};

/** One value of a tool: the choice, and under it what decides it now. */
function ToolChoice<Value extends string>({
  name,
  column,
  decides,
  options,
  own,
  from,
  label,
  icon,
  everySet,
  disabled,
  onChoose,
}: {
  name: string;
  /** The column's name, shown over the choice where the columns stack. */
  column: string;
  /** What decides when no setting names the tool. */
  decides: string;
  options: PickerOption<Value>[];
  /** The conversation's own entry; `null` leaves the tool to the service. */
  own: Value | null | undefined;
  from: ToolValueSource;
  label?: string;
  icon: PickerOption<Value>['icon'];
  /** The conversation says something of every other tool, so leaving one out follows that. */
  everySet: boolean;
  disabled: boolean;
  /** `undefined` takes the tool out of the conversation's settings. */
  onChoose: (value: Value | null | undefined) => void;
}) {
  const decidesDetail = t`The service and the plugin decide.`;
  const inherit: PickerOption<Choice<Value>> = {
    value: 'inherit',
    label: everySet ? t`As every other tool` : t`No setting here`,
    description: everySet ? t`Follows the line for every other tool.` : decidesDetail,
    icon: HelpIcon,
  };
  const service: PickerOption<Choice<Value>> = {
    value: 'service',
    label: t`Leave to the service`,
    description: decidesDetail,
    icon: HelpIcon,
  };
  const selected: Choice<Value> =
    own === undefined ? 'inherit' : own === null ? (everySet ? 'service' : 'inherit') : own;
  const source =
    from === 'none'
      ? decides
      : from === 'service' && own
        ? t`The service blocks it`
        : SOURCE_TEXT[from];
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <span
        aria-hidden="true"
        className="px-0.5 text-label text-muted-foreground @md/agent-settings:hidden"
      >
        {column}
      </span>
      <ChoicePicker<Choice<Value>>
        disabled={disabled}
        icon={icon}
        isDefault={from !== 'own'}
        label={label ?? t`No setting`}
        name={name}
        onChoose={(value) =>
          onChoose(value === 'inherit' ? undefined : value === 'service' ? null : value)
        }
        options={[...options, inherit, ...(everySet ? [service] : [])]}
        search={name}
        selected={selected}
      />
      <span className="px-0.5 text-label text-pretty text-muted-foreground">{source}</span>
    </div>
  );
}
