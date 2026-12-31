import { z } from 'zod';
import {
  behaviorActivitySchema,
  behaviorsSchema,
  type Behavior,
  type BehaviorActivity,
} from './behavior-domain.js';
import {
  myPluginsSchema,
  pluginExamplesSchema,
  pluginFileSchema,
  pluginSettingsSchema,
  type MyPlugins,
  type PluginAppliesTo,
  type PluginExample,
  type PluginFile,
  type PluginRoleModel,
  type PluginSettingValue,
  type PluginSettings,
} from './plugin-question-contract.js';
import { PluginRepository, type PluginFileAddress } from './plugin-repository.js';
import { sessionTimelineSchema, type SessionTimeline } from './turn-timeline-domain.js';

const MINE = '/v1/plugins/mine';

/** The most rows of activity read at once. */
const ACTIVITY_ROWS = 500;

/** Accepting the version of a plugin file that waits. */
export interface PluginFileAcceptance extends PluginFileAddress {
  version: string;
  /** Later edits to its code apply without a question. */
  keep_applying?: boolean;
  applies_to?: PluginAppliesTo;
}

/** A new plugin file that starts as an example; with a workspace, in its project. */
export interface NewPluginFile {
  name: string;
  example: string;
  /** For a viewer: the type of the files it opens, such as `.cif`. */
  file_type?: string;
  workspace_id?: string;
}

const pluginPath = (marketplace: string, plugin: string, ...rest: string[]) =>
  `/v1/plugins/${[marketplace, plugin, ...rest].map(encodeURIComponent).join('/')}`;

/** The person's own plugins, what is set for a plugin, and what its behaviors do. */
export class PluginFilesRepository extends PluginRepository {
  /** The person's plugin files and, with a workspace, its project's. */
  public myPlugins(workspaceId = '', signal?: AbortSignal): Promise<MyPlugins> {
    const query = workspaceId ? `?${new URLSearchParams({ workspace_id: workspaceId })}` : '';
    return this.transport.request({
      method: 'GET',
      path: `${MINE}${query}`,
      decode: (value) => myPluginsSchema.parse(value),
      signal,
    });
  }

  /** What a new plugin file can start as. */
  public pluginExamples(signal?: AbortSignal): Promise<PluginExample[]> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/plugins/examples',
      decode: (value) => pluginExamplesSchema.parse(value).examples,
      signal,
    });
  }

  /** Write a new plugin file. It waits to be accepted, like any other. */
  public startPluginFile(input: NewPluginFile): Promise<PluginFile> {
    return this.changeFile('POST', MINE, input);
  }

  /** Delete a plugin's file, which takes the plugin out of every conversation. */
  public removePluginFile({ ref, workspace_id: workspace }: PluginFileAddress): Promise<string> {
    const query = new URLSearchParams({ ref, ...(workspace ? { workspace_id: workspace } : {}) });
    return this.transport.request({
      method: 'DELETE',
      path: `${MINE}?${query}`,
      decode: (value) => z.object({ removed: z.string() }).parse(value).removed,
    });
  }

  /** Use the version that waits, from the next message on. */
  public acceptPluginFile(input: PluginFileAcceptance): Promise<PluginFile> {
    return this.changeFile('POST', `${MINE}/accept`, input);
  }

  /** Say no to the version that waits: it is not asked about again. */
  public declinePluginFile(input: PluginFileAddress & { version: string }): Promise<PluginFile> {
    return this.changeFile('POST', `${MINE}/decline`, input);
  }

  /** Have later edits to a plugin's code apply without a question, or ask about each again. */
  public keepApplyingPluginFile(file: PluginFileAddress, on: boolean): Promise<PluginFile> {
    return this.changeFile('PATCH', MINE, { ...file, keep_applying: on });
  }

  private changeFile(method: 'POST' | 'PATCH', path: string, body: object): Promise<PluginFile> {
    return this.transport.request({
      method,
      path,
      body,
      decode: (value) => pluginFileSchema.parse(value),
    });
  }

  /** What the person can set for a plugin and its models, as they are now. Never a secret. */
  public pluginSettings(
    marketplace: string,
    plugin: string,
    signal?: AbortSignal,
  ): Promise<PluginSettings> {
    return this.transport.request({
      method: 'GET',
      path: pluginPath(marketplace, plugin, 'settings'),
      decode: (value) => pluginSettingsSchema.parse(value),
      signal,
    });
  }

  /** Set one setting of a plugin; `null` goes back to its default. */
  public setPluginSetting(
    marketplace: string,
    plugin: string,
    name: string,
    value: PluginSettingValue | null,
  ): Promise<PluginSettings> {
    return this.transport.request({
      method: value === null ? 'DELETE' : 'PUT',
      path: pluginPath(marketplace, plugin, 'settings', name),
      ...(value === null ? {} : { body: { value } }),
      decode: (answer) => pluginSettingsSchema.parse(answer),
    });
  }

  /** Choose the model of one of a plugin's roles; `null` goes back to what it would use. */
  public setPluginRole(
    marketplace: string,
    plugin: string,
    role: string,
    model: PluginRoleModel | null,
  ): Promise<PluginSettings> {
    return this.transport.request({
      method: model === null ? 'DELETE' : 'PUT',
      path: pluginPath(marketplace, plugin, 'roles', role),
      ...(model === null ? {} : { body: { model } }),
      decode: (answer) => pluginSettingsSchema.parse(answer),
    });
  }

  /** The behaviors a conversation has, in the order they run, with their modes. */
  public behaviors(sessionId: string, signal?: AbortSignal): Promise<Behavior[]> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/hooks?${new URLSearchParams({ session_id: sessionId })}`,
      decode: (value) => behaviorsSchema.parse(value).hooks,
      signal,
    });
  }

  /** What behaviors did in a conversation and its subagents, the newest first. */
  public pluginActivity(sessionId: string, signal?: AbortSignal): Promise<BehaviorActivity> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/plugin-activity?limit=${ACTIVITY_ROWS}`,
      decode: (value) => behaviorActivitySchema.parse(value),
      signal,
    });
  }

  /** Where the time of each turn of a conversation went. */
  public sessionTimeline(sessionId: string, signal?: AbortSignal): Promise<SessionTimeline> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/timeline`,
      decode: (value) => sessionTimelineSchema.parse(value),
      signal,
    });
  }
}
