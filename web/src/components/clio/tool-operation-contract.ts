import { vocab } from '@/lib/brand-vocabulary';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/** Semantic input declarations for the supported tools; layout belongs to shared readers. */
export type OperationFamily =
  | 'task'
  | 'wait'
  | 'assignment'
  | 'search'
  | 'memory'
  | 'value'
  | 'declared'
  | 'ack';
export interface OperationDefinition {
  action: string;
  family: OperationFamily;
  subjects?: readonly string[];
  query?: string;
  instruction?: string;
  presentedAction?: boolean;
  /** The action without its subject, when `action` leads into one ("Read result of"). */
  standalone?: string;
}

const define = (
  action: string,
  family: OperationFamily = 'declared',
  ...subjects: string[]
): OperationDefinition => ({ action, family, subjects });
const search = (action: string, ...subjects: string[]): OperationDefinition => ({
  ...define(action, 'search', ...subjects),
  query: 'query',
});

/** One declaration per canonical operation, including plugin-loaded tools. No callable aliases. */
export const TOOL_OPERATIONS: Readonly<Record<string, OperationDefinition>> = {
  spawn_agent_task: define(
    t({ message: 'Delegate', context: 'verb: tool action' }),
    'assignment',
    'name',
  ),
  spawn_agents_parallel: define(
    t({ message: 'Delegate', context: 'verb: tool action' }),
    'assignment',
  ),
  run_flow: define(t`Run flow`, 'task', 'flow'),
  run_workflow: define(t`Run workflow`, 'task', 'workflow'),
  query_tasks: search(t`Search tasks`),
  observe_tasks: define(t({ message: 'Check', context: 'verb: tool action' }), 'task', 'tasks'),
  wait_tasks: define(t`Wait for`, 'wait', 'tasks'),
  get_task_result: { ...define(t`Read result of`, 'task', 'handle'), standalone: t`Read result` },
  send_agent_message: {
    ...define(t`Send message to`, 'task', 'target'),
    standalone: t`Send message`,
  },
  cancel_tasks: define(t({ message: 'Cancel', context: 'verb: tool action' }), 'task', 'tasks'),
  pause_agent: define(t({ message: 'Pause', context: 'verb: tool action' }), 'ack', 'handle'),
  resume_agent: define(t({ message: 'Resume', context: 'verb: tool action' }), 'ack', 'handle'),
  restart_agent: define(t({ message: 'Restart', context: 'verb: tool action' }), 'task', 'handle'),
  ask_user: {
    ...define(t({ message: 'Ask', context: 'verb: tool action' })),
    standalone: t`Ask a question`,
    presentedAction: true,
  },
  make_plugin: define(t`Create plugin`, 'value', 'name'),
  cron_create: {
    ...define(t({ message: 'Schedule', context: 'verb: tool action' })),
    instruction: 'prompt',
  },
  cron_list: define(t`List schedules`),
  cron_delete: define(t`Cancel schedule`, 'ack', 'schedule_id'),
  set_goal: { ...define(t`Start goal`), instruction: 'condition' },
  goal_status: define(t`Check goal`),
  wait_for: define(t`Continue after`, 'ack', 'tasks'),
  set_loop: {
    ...define(t({ message: 'Monitor', context: 'verb: tool action' })),
    instruction: 'prompt',
  },
  loop_wakeup: define(t`Next check`, 'ack'),
  fs_list_directory: define(
    t({ message: 'List', context: 'verb: tool action' }),
    'declared',
    'path',
  ),
  list_directory: define(
    t({ message: 'List', context: 'verb: tool action' }),
    'declared',
    'path',
    'directory',
  ),
  fs_search_text: search(t({ message: 'Search', context: 'verb: tool action' }), 'path'),
  search_text: search(t({ message: 'Search', context: 'verb: tool action' }), 'path'),
  grep: { ...search(t({ message: 'Search', context: 'verb: tool action' }), 'path'), query: 'pattern' },
  fs_glob: { ...search(t`Find files`, 'path'), query: 'pattern' },
  glob: { ...search(t`Find files`, 'path'), query: 'pattern' },
  find_files: { ...search(t`Find files`, 'path'), query: 'pattern' },
  fs_read_file: define(t`Read file`, 'declared', 'path'),
  read_file: define(t`Read file`, 'declared', 'path', 'file_path', 'file'),
  fs_write_file: { ...define(t`Write file`, 'declared', 'path'), instruction: 'content' },
  write_file: { ...define(t`Write file`, 'declared', 'path', 'file_path', 'file'), instruction: 'content' },
  fs_edit_file: define(t`Edit file`, 'declared', 'path'),
  edit_file: define(t`Edit file`, 'declared', 'path', 'file_path', 'file'),
  fs_git_commit: define(t`Commit`, 'declared', 'path'),
  shell_bash: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  run_bash: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  run_command: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  bash: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  shell: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  exec: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  execute_command: define(t`Run command`, 'declared', 'description', 'purpose', 'command', 'cmd'),
  // The script's description/purpose/label or first meaningful line is its declared subject.
  run_code: define(t`Run script`, 'declared', 'description', 'purpose', 'label', 'code', 'script'),
  run_script: define(t`Run script`, 'declared', 'description', 'purpose', 'label', 'code', 'script'),
  run_python: define(t`Run script`, 'declared', 'description', 'purpose', 'label', 'code', 'script'),
  execute_script: define(
    t`Run script`,
    'declared',
    'description',
    'purpose',
    'label',
    'code',
    'script',
  ),
  view_image: define(t`View image`, 'declared', 'path'),
  view_pdf: define(t`View PDF`, 'declared', 'path'),
  prepare_document: define(
    t({ message: 'Render', context: 'verb: tool action' }),
    'declared',
    'path',
  ),
  prepare_execution_runtime: define(t`Inspect execution environment`),
  prepare_document_runtime: define(t`Prepare document tools`),
  workspace_resource_list: define(t`List uploads`),
  workspace_resource_inspect: define(
    t({ message: 'Inspect', context: 'verb: tool action' }),
    'declared',
    'resource_id',
  ),
  workspace_resource_wait: define(t`Wait for conversion`),
  workspace_resource_read: define(
    t({ message: 'Read', context: 'verb: tool action' }),
    'declared',
    'resource_id',
  ),
  workspace_resource_search: search(
    t({ message: 'Search', context: 'verb: tool action' }),
    'resource_id',
  ),
  workspace_resource_structure: define(
    t({ message: 'Inspect', context: 'verb: tool action' }),
    'declared',
    'resource_id',
  ),
  connected_data_status: define(t`Check connections`),
  connected_data_connect: define(
    t({ message: 'Connect', context: 'verb: tool action' }),
    'declared',
    'label',
  ),
  connected_data_index: {
    ...define(t`Refresh index of`, 'declared', 'source_id'),
    standalone: t`Refresh index`,
  },
  connected_data_download: define(t`Download from`, 'declared', 'source_id'),
  connected_data_open: define(
    t({ message: 'Open', context: 'verb: tool action' }),
    'declared',
    'path',
  ),
  connected_data_write: {
    ...define(t({ message: 'Save', context: 'verb: tool action' }), 'declared', 'path'),
    instruction: 'content',
  },
  connected_data_ndp_organizations: search(t`Find publishers`),
  connected_data_search_ndp: search(t`Search datasets`),
  connected_data_ndp_endpoint_connect: define(
    t({ message: 'Connect', context: 'verb: tool action' }),
    'declared',
    'name',
  ),
  connected_data_ndp_endpoint_operations: search(t`Find actions`),
  connected_data_ndp_endpoint_request: define(
    t({ message: 'Request', context: 'verb: tool action' }),
    'declared',
    'operation_id',
  ),
  connected_data_ndp_upload_artifact: define(
    t({ message: 'Upload', context: 'verb: tool action' }),
    'declared',
    'artifact_id',
  ),
  create_memory: define(
    t({ message: 'Remember', context: 'verb: tool action' }),
    'memory',
    'subject',
  ),
  update_memory: define(t({ message: 'Correct', context: 'verb: tool action' }), 'memory'),
  forget_memory: define(t({ message: 'Forget', context: 'verb: tool action' }), 'memory', 'name'),
  memory_search: search(t`Search memories`),
  memory_read: define(t({ message: 'Read', context: 'verb: tool action' }), 'memory', 'name'),
  propose_memory_change: define(t`Propose memory change`, 'memory', 'target'),
  clio_search: search(t`Search ${agent}`),
  clio_search_read: define(
    t({ message: 'Read', context: 'verb: tool action' }),
    'declared',
    'path',
  ),
  session_search: search(t`Search conversations`),
  session_read_summary: define(t`Read conversation summary`),
  session_read_context_frame: define(t`Read retained context`),
  recall_context: search(t({ message: 'Recall', context: 'verb: tool action' })),
  create_a2ui_surface: define(t`Create widget`, 'declared', 'surface_id'),
  update_a2ui_components: {
    ...define(t`Update layout of`, 'declared', 'surface_id'),
    standalone: t`Update layout`,
  },
  update_a2ui_data_model: define(
    t({ message: 'Update', context: 'verb: tool action' }),
    'declared',
    'surface_id',
  ),
  inspect_a2ui_surface: define(
    t({ message: 'Inspect', context: 'verb: tool action' }),
    'declared',
    'surface_id',
  ),
  capture_a2ui_surface: define(t`Inspect rendered widget`, 'declared', 'surface_id'),
  look_at_view: { ...define(t`Look at view`, 'declared', 'view'), presentedAction: true },
  delete_a2ui_surface: define(t`Remove widget`, 'ack', 'surface_id'),
  publish_dashboard_report: define(t`Save dashboard`, 'declared', 'report_id'),
  create_artifact: {
    ...define(t({ message: 'Keep', context: 'verb: tool action' }), 'declared', 'name'),
    standalone: t`Keep a result`,
  },
  raise_alert_card: { ...define(t`Notify parent about`, 'declared', 'title'), instruction: 'body' },
  list_models: define(t`Find models`, 'value'),
  refresh_provider_models: define(t`Refresh model catalogs`),
  usage: define(t`Read usage`, 'value', 'account'),
  get_weather_forecast: {
    ...define(t`Weather for`, 'declared', 'location'),
    standalone: t`Weather`,
  },
  plan_exit: define(t`Review plan`),
  write_todos: define(t`Update todos`),
  load_skill: { ...define(t`Load skill`, 'declared', 'skill_id'), presentedAction: true },
  web_search: search(t`Search web`),
  web_fetch: define(
    t({ message: 'Read', context: 'verb: tool action' }),
    'declared',
    'target',
    'url',
  ),
  literature_search: search(t`Search literature`),
  literature_lookup: define(t`Look up`, 'declared', 'id'),
  // The shared browser's site permission, held as the script's own row while it waits.
  browser_host: define(t`Open website`, 'declared', 'host'),
  browser_navigate: define(t`Open website`, 'declared', 'url'),
  browser_open: define(t`Open browser page`, 'declared', 'url'),
  browser_close: define(t`Close browser page`, 'ack', 'page'),
  browser_click: define(t`Click on page`, 'declared', 'selector', 'text'),
  browser_type: define(t`Type on page`, 'declared', 'selector'),
  browser_press_key: define(t`Press key on page`, 'declared', 'key'),
  browser_scroll: define(t`Scroll page`, 'declared', 'direction'),
  browser_snapshot: define(t`Inspect page`, 'declared', 'page'),
  browser_screenshot: define(t`Capture page`, 'declared', 'page'),
  browser_evaluate: define(t`Run script on page`, 'declared', 'page'),
  browser_back: define(t`Go back`, 'ack', 'page'),
  browser_forward: define(t`Go forward`, 'ack', 'page'),
  browser_reload: define(t`Reload page`, 'ack', 'page'),
  browser_wait: define(t`Wait on page`, 'declared', 'selector', 'text'),
};
