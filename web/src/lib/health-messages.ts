import type { ServiceIntegrationHealth } from '@clio/core/v3';
import { vocab } from '@/lib/brand-vocabulary';
import { ph, t } from '@lingui/core/macro';

/**
 * Health rows in the interface language, by the stable message keys `/v1/health` sends
 * beside its English: `summary_key` (`health.<row family>.<reason or state>`) and
 * `next_action_key` (`health.no_action`, `health.next.<id>`) with `next_action_params`.
 * The English here follows clio-agent's catalog (runtime/health_wording.py and
 * runtime/health_remedies.py); params are paths, commands, settings or a provider's name
 * and are inserted unchanged. A key this table does not know, or a row without one,
 * shows the server's own text.
 */
type Params = Readonly<Record<string, string>>;
type HealthMessages = Pick<
  ServiceIntegrationHealth,
  'summary' | 'summary_key' | 'next_action' | 'next_action_key' | 'next_action_params'
>;

function summaries(): Record<string, string> {
  const { agent } = vocab;
  return {
    'health.api.ready': t`${agent}'s service is running.`,
    'health.api.degraded': t`${agent}'s service isn't fully working.`,
    'health.api.unavailable': t`${agent}'s service can't be reached.`,
    'health.api.skipped': t`${agent}'s service is running.`,
    'health.doctor.ready': t`${agent} has checked its services.`,
    'health.doctor.degraded': t`${agent} couldn't check its services.`,
    'health.doctor.doctor_boot_collection_in_progress': t`${agent} is still checking its services.`,
    'health.agent.ready': t`The agent is ready.`,
    'health.agent.degraded': t`The agent couldn't start, so conversations can't run.`,
    'health.lm_provider.ready': t`The language model is ready.`,
    'health.lm_provider.degraded': t`The language model isn't fully working, so conversations may fail.`,
    'health.lm_provider.unavailable': t`The language model can't be reached, so conversations can't run.`,
    'health.lm_provider.skipped': t`The language model is set up; ${agent} checks it when a conversation starts.`,
    'health.lm_provider.lm_provider_unconfigured': t`Choose a language model when starting a session.`,
    'health.lm_provider.lm_provider_status_pending': t`${agent} is still checking the language model.`,
    'health.lm_provider.auth_absent': t`Sign in to the language model provider to use it.`,
    'health.lm_provider.auth_unverified': t`${agent} couldn't confirm the language model sign-in.`,
    'health.lm_provider.auth_check_required': t`${agent} confirms the language model sign-in when a conversation starts.`,
    'health.lm_provider.codex_sdk_not_installed': t`The language model's software isn't installed.`,
    'health.lm_provider.sdk_package_absent': t`The language model's software isn't installed.`,
    'health.lm_provider.cli_binary_absent': t`The language model's software isn't installed.`,
    'health.arc.ready': t`Conversation memory is working.`,
    'health.arc.degraded': t`Conversation memory isn't fully working. Conversations may stop working until it recovers.`,
    'health.arc.unavailable': t`Conversation memory is unavailable. Conversations may stop working until it recovers.`,
    'health.arc.clio_core_starting': t`Conversation memory is still starting.`,
    'health.clio_core.ready': t`Memory storage is running.`,
    'health.clio_core.degraded': t`Memory storage isn't fully working. Conversations may stop working until it recovers.`,
    'health.clio_core.unavailable': t`Memory storage isn't running. Conversations may stop working until it recovers.`,
    'health.clio_core.clio_core_starting': t`Memory storage is still starting.`,
    'health.clio_core_attach.ready': t`${agent} is connected to memory storage.`,
    'health.clio_core_attach.degraded': t`${agent} couldn't connect to memory storage. Conversations may stop working until it recovers.`,
    'health.clio_core_config_adoption.ready': t`Memory storage uses this ${agent}'s settings.`,
    'health.clio_core_config_adoption.degraded': t`Memory storage is running with settings from an earlier start.`,
    'health.clio_core_ram_cap.ready': t`Memory storage keeps its memory use within a set limit.`,
    'health.clio_core_ram_cap.degraded': t`Memory storage may use more of this computer's memory than intended.`,
    'health.clio_core_liveness.ready': t`${agent} is watching its connection to memory storage.`,
    'health.clio_core_liveness.degraded': t`${agent} lost its connection to memory storage.`,
    'health.clio_core_liveness.clio_core_store_quarantined': t`Part of the stored memory was set aside because it couldn't be read.`,
    'health.clio_core_daemon_memory.ready': t`Memory storage's memory use is normal.`,
    'health.clio_core_daemon_memory.degraded': t`Memory storage is using a lot of this computer's memory.`,
    'health.clio_core_daemon_replaced.ready': t`Memory storage was restarted and is working.`,
    'health.clio_core_daemon_replaced.degraded': t`Memory storage was restarted unexpectedly.`,
    'health.clio_core_daemon_log_flood.ready': t`Memory storage's log is back to normal.`,
    'health.clio_core_daemon_log_flood.degraded': t`Memory storage is writing too much to its log and may slow ${agent} down.`,
    'health.clio_core_metadata_restore.ready': t`Stored memory was checked and repaired where needed.`,
    'health.clio_core_metadata_restore.degraded': t`Some saved conversations couldn't be read back.`,
    'health.clio_core_metadata_restore.unavailable': t`Stored memory couldn't be read fully, so some conversations may be missing.`,
    'health.clio_core_search.ready': t`Searching memory works.`,
    'health.clio_core_search.degraded': t`Searching memory isn't working.`,
    'health.clio_core_write.ready': t`Saving to memory works.`,
    'health.clio_core_write.degraded': t`Saving to memory isn't working.`,
    'health.cte_store_location.ready': t`Memory is stored where ${agent} expects it.`,
    'health.cte_store_location.degraded': t`Memory storage still points at its old folder.`,
    'health.cte_store_location.cte_store_relocation_pending': t`Memory storage moves to its new folder the next time ${agent} starts.`,
    'health.cte_store_location.cte_store_location_elsewhere': t`Memory is stored in another folder and used there.`,
    'health.cte_cold_tier_disk.ready': t`There is room to store memory.`,
    'health.cte_cold_tier_disk.degraded': t`Memory storage is running out of space.`,
    'health.cte_cold_tier_disk.cte_cold_tier_occupancy_unmeasurable': t`Memory storage has space set aside; this computer can't show how much is used.`,
    'health.cte_metadata_log.ready': t`Memory storage's index is a normal size.`,
    'health.cte_metadata_log.degraded': t`Memory storage's index is very large and may slow ${agent} down.`,
    'health.file_policy.ready': t`The agent reads and writes files only in allowed folders.`,
    'health.file_policy.degraded': t`The file access rules have a problem, so file tools may not work.`,
    'health.gateway.ready': t`Tools are available to the agent.`,
    'health.gateway.degraded': t`No tools are available to the agent.`,
    'health.gateway.unavailable': t`Tools couldn't be loaded for the agent.`,
    'health.mcp_launchers.ready': t`The programs that start tools are available.`,
    'health.mcp_launchers.degraded': t`Some programs that start tools are missing, so those tools won't run.`,
    'health.mcp_launcher.ready': t`The program that starts these tools is available.`,
    'health.mcp_launcher.degraded': t`The program that starts some tools is missing, so those tools won't run.`,
    'health.mcp_launcher.unavailable': t`The program that starts some tools is missing, so those tools won't run.`,
    'health.mcp_yaml.ready': t`The tool settings file can be read.`,
    'health.mcp_yaml.degraded': t`A tool settings file can't be read, so the tools it lists aren't available.`,
    'health.hdf5.ready': t`HDF5 files can be read.`,
    'health.hdf5.degraded': t`HDF5 files can't be read.`,
    'health.parquet.ready': t`Parquet files can be read.`,
    'health.parquet.degraded': t`Parquet files can't be read.`,
    'health.certificates.ready': t`${agent} can check the certificates of websites and services.`,
    'health.certificates.degraded': t`${agent} can't open secure connections, because a certificate setting is wrong.`,
    'health.managed_policy.ready': t`Your organization's policy applies on this computer.`,
    'health.managed_policy.degraded': t`The managed policy of this computer needs attention.`,
    'health.managed_policy.policy_not_loaded': t`The managed policy of this computer can't be used, and ${agent} does not start without it.`,
    'health.managed_policy.setting_ignored': t`Your own hooks.managed_config was ignored: only the managed policy names the administrator's hooks file.`,
    'health.managed_policy.variable_ignored': t`CLIO_MANAGED_POLICY_PATH was ignored, because this computer has a managed policy.`,
    'health.managed_policy.earlier_sign_ins_need_store': t`Your earlier sign-ins are in files the rules for secrets do not let ${agent} use, and this computer has no credential store to move them to.`,
    'health.managed_policy.earlier_sign_ins_need_unlock': t`Your earlier sign-ins are in files the rules for secrets do not let ${agent} use. Unlock the encrypted vault to move them into it.`,
    'health.managed_policy.earlier_sign_ins_not_moved': t`Your earlier sign-ins are in files the rules for secrets do not let ${agent} use, and could not be moved. Sign in again.`,
    'health.managed_policy.policy_changeable': t`The person who runs ${agent} can change the managed policy, so it does not hold them to anything.`,
    'health.managed_policy.policy_ignored': t`A second policy was ignored, because another one on this computer applies.`,
    'health.sandbox.ready': t`Agent commands run with operating-system protection.`,
    'health.sandbox.degraded': t`Operating-system protection is off; the agent still follows workspace access rules.`,
    'health.sandbox.skipped': t`Operating-system protection isn't set up; the agent still follows workspace access rules.`,
    'health.sandbox.sandbox_fence_pending_restart': t`Restart ${agent} to turn on operating-system protection.`,
    'health.sandbox.sandbox_check_failed': t`Agent commands run with less operating-system protection than this computer can give, because a check of it failed.`,
    'health.sandbox.sandbox_weaker_than_before': t`Agent commands run with less operating-system protection than ${agent} used here before.`,
    'health.sandbox.sandbox_proxy_failed': t`${agent} could not open the proxy that holds the programs it starts to its network rules.`,
    'health.sandbox_conformance.ready': t`Every agent process runs with the configured protection.`,
    'health.sandbox_conformance.degraded': t`Some agent processes run without the configured protection.`,
    'health.sandbox_conformance.skipped': t`There is no protection to check because it isn't set up.`,
    'health.fence_ssh.ready': t`Protected commands can use ssh.`,
    'health.fence_ssh.degraded': t`Protected commands can't use ssh.`,
    'health.fence_ssh.skipped': t`Protected commands don't need ssh support on this computer.`,
    'health.compaction_prompt.ready': t`Long conversations can be summarized to save space.`,
    'health.compaction_prompt.degraded': t`The conversation summary prompt is broken, so long conversations may not fit.`,
    'health.browser.ready': t`The agent's web browser is installed.`,
    'health.browser.degraded': t`The agent's web browser needs attention.`,
    'health.browser.unavailable': t`The agent's web browser can't be used.`,
    'health.browser.skipped': t`The agent's web browser is installed the first time it opens a page.`,
    'health.browser.browser_runtime_preparing': t`The agent's web browser is being installed.`,
    'health.browser.browser_runtime_install_failed': t`The agent's web browser couldn't be installed.`,
    'health.ripgrep.ready': t`Fast file search is available.`,
    'health.ripgrep.degraded': t`Fast file search isn't available, so searching files is slower.`,
    'health.managed_packages.ready': t`Document tools are installed.`,
    'health.managed_packages.degraded': t`Document tools couldn't be installed, so documents can't be previewed.`,
    'health.managed_packages.skipped': t`Document tools are installed the first time you open a document.`,
    'health.managed_packages.managed_packages_preparing': t`Document tools are getting ready in the background.`,
    'health.managed_packages.managed_packages_not_prepared': t`Document tools aren't set up yet; they are installed the first time you use them.`,
    'health.managed_packages.managed_packages_python_missing': t`Document tools need repair because their Python environment is missing.`,
    'health.child_reaper.ready': t`${agent}'s background processes stop when ${agent} stops.`,
    'health.child_reaper.degraded': t`Some background processes may keep running after ${agent} stops.`,
    'health.child_processes.ready': t`${agent}'s background processes are running normally.`,
    'health.child_processes.degraded': t`${agent}'s background processes need attention.`,
    'health.child_processes.no_children': t`No background processes are running.`,
    'health.child_parentage.ready': t`All of ${agent}'s background processes belong to this ${agent}.`,
    'health.child_parentage.degraded': t`Some background processes are no longer attached to ${agent}.`,
    'health.child_parentage.orphan_scan_collecting': t`${agent} is still checking its background processes.`,
    'health.store_migrations.ready': t`Your data is up to date.`,
    'health.store_migrations.degraded': t`Your data was upgraded when ${agent} started, because installation skipped it.`,
    'health.store_migrations.unavailable': t`Your data couldn't be upgraded.`,
    'health.unreadable_files.ready': t`${agent} read all your files.`,
    'health.unreadable_files.degraded': t`${agent} couldn't read one of your files, kept it beside the new one and started without it.`,
    'health.arc_store_format.ready': t`Your conversation data can be read.`,
    'health.arc_store_format.degraded': t`Some of your conversation data needs attention.`,
    'health.arc_store_format.unavailable': t`This ${agent} can't read your conversation data.`,
    'health.arc_store_format.skipped': t`Another ${agent} is using your conversation data.`,
    'health.default_marketplace.ready': t`${agent}'s default agents are installed.`,
    'health.default_marketplace.degraded': t`${agent}'s default agents aren't installed.`,
    'health.unknown.ready': t`Working normally.`,
    'health.unknown.degraded': t`Needs attention; the technical details say why.`,
    'health.unknown.unavailable': t`Not available; the technical details say why.`,
  };
}

/** Each next step's sentence and the params it needs; a step missing one keeps the server's text. */
function nextSteps(): Record<
  string,
  { needs: readonly string[]; text: (params: Params) => string }
> {
  const { agent, product } = vocab;
  return {
    'health.next.browser_normal_user': {
      needs: [],
      text: () =>
        t`Run ${agent} as a normal user, not as root, on a system that allows user namespaces.`,
    },
    'health.next.choose_model': {
      needs: [],
      text: () => t`Choose a language model in the model picker.`,
    },
    'health.next.core_check_disk': {
      needs: [],
      text: () =>
        t`Check that the disk holding ${agent}'s memory has free space. This clears after the next successful save.`,
    },
    'health.next.core_free_space': {
      needs: ['setting'],
      text: (params) =>
        t`Free up disk space, or raise the limit with the ${ph({ setting: params.setting })} setting.`,
    },
    'health.next.core_move_store': {
      needs: ['old_path', 'new_path'],
      text: (params) =>
        t`Close anything using ${ph({ old_path: params.old_path })} or ${ph({ new_path: params.new_path })}, then restart ${agent} to finish moving memory storage.`,
    },
    'health.next.core_set_ram_limit': {
      needs: ['setting'],
      text: (params) =>
        t`Set a memory limit with the ${ph({ setting: params.setting })} setting (for example 2GB), then restart ${agent}.`,
    },
    'health.next.core_settings_adopted': {
      needs: [],
      text: () =>
        t`Nothing is needed to keep working. To use this ${agent}'s settings, quit every ${agent} on this computer, then start this one first.`,
    },
    'health.next.documents_retry': {
      needs: [],
      text: () =>
        t`Open the document again and select Retry. If it keeps failing, restart ${agent}. Other ${agent} features keep working without it.`,
    },
    'health.next.documents_select_retry': {
      needs: [],
      text: () =>
        t`Select Retry to try again. If it keeps failing, restart ${agent}. Other ${agent} features keep working without it.`,
    },
    'health.next.documents_wait': {
      needs: [],
      text: () => t`Wait for the installation to finish, then try again; other work is unaffected.`,
    },
    'health.next.documents_repair': {
      needs: [],
      text: () =>
        t`Select Repair to rebuild the document tools. Other ${agent} features keep working without them.`,
    },
    'health.next.end_leftover_processes': {
      needs: [],
      text: () =>
        t`End the leftover processes named in the technical details, or restart this computer.`,
    },
    'health.next.fix_settings_file': {
      needs: ['path'],
      text: (params) =>
        t`Fix or replace the file ${ph({ path: params.path })}, then restart ${agent}.`,
    },
    'health.next.install_clio_kit': {
      needs: ['command'],
      text: (params) =>
        t`Install clio-kit by running ${ph({ command: params.command })}, then restart ${agent}.`,
    },
    'health.next.install_launcher': {
      needs: ['program'],
      text: (params) =>
        t`Install ${ph({ program: params.program })} so ${agent} can find it, then restart ${agent}.`,
    },
    'health.next.lm_check': {
      needs: [],
      text: () => t`Open Models and check the language model to confirm the sign-in.`,
    },
    'health.next.lm_check_claude_code': {
      needs: [],
      text: () => t`Open Models and check Claude Code to confirm the sign-in.`,
    },
    'health.next.lm_check_codex': {
      needs: [],
      text: () => t`Select Check provider in Settings to confirm the sign-in.`,
    },
    'health.next.lm_check_copilot': {
      needs: [],
      text: () => t`Sign in to GitHub in ${agent}, then check GitHub Copilot in Models.`,
    },
    'health.next.lm_check_provider': {
      needs: ['provider'],
      text: (params) =>
        t`Check that ${ph({ provider: params.provider })} is running correctly, then try again.`,
    },
    'health.next.lm_install_argonne': {
      needs: ['command'],
      text: (params) => t`Install ALCF support by running ${ph({ command: params.command })}.`,
    },
    'health.next.lm_install_claude_code': {
      needs: [],
      text: () => t`Install Claude Code support from Models, then check it there.`,
    },
    'health.next.lm_install_cli': {
      needs: ['program', 'command'],
      text: (params) =>
        t`Install ${ph({ program: params.program })} and run ${ph({ command: params.command })} once on this computer.`,
    },
    'health.next.lm_install_codex': {
      needs: [],
      text: () => t`Install Codex support, then check the provider in Settings.`,
    },
    'health.next.lm_install_copilot': {
      needs: [],
      text: () => t`Install GitHub Copilot support from Models, then check it there.`,
    },
    'health.next.lm_load_model': {
      needs: ['provider'],
      text: (params) => t`Load a chat model in ${ph({ provider: params.provider })}.`,
    },
    'health.next.lm_recheck_copilot': {
      needs: [],
      text: () => t`Check GitHub Copilot in Models to read the account's models again.`,
    },
    'health.next.lm_refresh_codex': {
      needs: [],
      text: () => t`Open Provider setup, select Codex and refresh its models.`,
    },
    'health.next.lm_sign_in': {
      needs: ['provider'],
      text: (params) => t`Sign in to ${ph({ provider: params.provider })}, or add its API key.`,
    },
    'health.next.lm_sign_in_again': {
      needs: ['provider'],
      text: (params) =>
        t`Sign in to ${ph({ provider: params.provider })} again, or check its API key.`,
    },
    'health.next.lm_sign_in_argonne': {
      needs: ['command'],
      text: (params) => t`Sign in to ALCF once by running ${ph({ command: params.command })}.`,
    },
    'health.next.lm_sign_in_codex': { needs: [], text: () => t`Sign in to Codex in Settings.` },
    'health.next.lm_start_provider': {
      needs: ['provider'],
      text: (params) =>
        t`Start ${ph({ provider: params.provider })}, or choose another language model in the model picker.`,
    },
    'health.next.reinstall': { needs: [], text: () => t`Reinstall ${agent}.` },
    'health.next.reinstall_data_support': {
      needs: ['format'],
      text: (params) =>
        t`Reinstall ${agent} to restore support for ${ph({ format: params.format })} files.`,
    },
    'health.next.reinstall_desktop': { needs: [], text: () => t`Reinstall ${product}.` },
    'health.next.remove_setting': {
      needs: ['setting'],
      text: (params) =>
        t`Remove the ${ph({ setting: params.setting })} setting, then restart ${agent}.`,
    },
    'health.next.report': {
      needs: [],
      text: () => t`Report this with the technical details. ${agent} keeps working meanwhile.`,
    },
    'health.next.report_keep_store': {
      needs: [],
      text: () =>
        t`Stop ${agent} and report this with the technical details. Don't delete ${agent}'s stored memory.`,
    },
    'health.next.restart': { needs: [], text: () => t`Restart ${agent}.` },
    'health.next.restart_all': {
      needs: [],
      text: () => t`Quit every ${agent} on this computer, then start ${agent} again.`,
    },
    'health.next.restart_report': {
      needs: [],
      text: () =>
        t`Restart ${agent}. If this keeps happening, report it with the technical details.`,
    },
    'health.next.retry_default_agents': {
      needs: [],
      text: () => t`Restart ${agent} to try installing its default agents again.`,
    },
    'health.next.ripgrep_install': {
      needs: ['command'],
      text: (params) =>
        t`Connect to the internet; ${agent} downloads the search tool the next time it searches files. Or run ${ph({ command: params.command })}.`,
    },
    'health.next.run_migrate': {
      needs: ['command'],
      text: (params) =>
        t`Stop ${agent}, run ${ph({ command: params.command })}, then start ${agent} again.`,
    },
    'health.next.sandbox_allow_userns': {
      needs: ['command'],
      text: (params) =>
        t`Let programs make user namespaces on this computer (run ${ph({ command: params.command })}), then restart ${agent}.`,
    },
    'health.next.sandbox_userns_by_host': {
      needs: [],
      text: () =>
        t`Programs here may not make user namespaces, and no setting of this system says so. In a container, whoever runs it has to allow them. Then restart ${agent}.`,
    },
    'health.next.sandbox_enable': {
      needs: ['setting'],
      text: (params) =>
        t`Turn protection back on with the ${ph({ setting: params.setting })} setting, then restart ${agent}.`,
    },
    'health.next.sandbox_install_codex': {
      needs: ['command'],
      text: (params) =>
        t`Install Codex by running ${ph({ command: params.command })}, then restart ${agent}.`,
    },
    'health.next.sandbox_reinstall': {
      needs: [],
      text: () =>
        t`Reinstall ${agent} with the installer, then select Set up protected execution again.`,
    },
    'health.next.sandbox_restart_or_setup': {
      needs: ['command'],
      text: (params) => t`Restart ${agent}, or run ${ph({ command: params.command })}.`,
    },
    'health.next.sandbox_setup': {
      needs: ['command'],
      text: (params) =>
        t`Open Infrastructure > ${agent} hosts > Protected execution and select Set up protected execution, or run ${ph({ command: params.command })}.`,
    },
    'health.next.put_file_back': {
      needs: ['files'],
      text: (params) =>
        t`It is kept as ${ph({ files: params.files })}. Correct it and put it back under its old name while ${agent} is stopped, or delete it.`,
    },
    'health.next.see_other_rows': {
      needs: [],
      text: () => t`Check the other rows here for what needs attention.`,
    },
    'health.next.start': { needs: [], text: () => t`Start ${agent}.` },
    'health.next.stop_normally': {
      needs: [],
      text: () =>
        t`Quit ${agent} normally rather than ending it by force, so its background processes stop with it.`,
    },
    'health.next.try_again': { needs: [], text: () => t`Try again in a moment.` },
    'health.next.wait': { needs: [], text: () => t`Wait a moment; this updates on its own.` },
  };
}

function warnings(): Record<string, string> {
  const { agent } = vocab;
  return {
    'health.sandbox.warning.off': t`Protected execution is off. Agent tools and the commands they run are not confined by an OS sandbox, so they can change any file your user account can. ${agent} still checks file-tool paths and records writes outside your workspace, but it does not prevent them.`,
    'health.sandbox.warning.pending_restart': t`Protected execution was just set up, but tool servers started before that are still unconfined and can change any file your user account can until ${agent} restarts.`,
  };
}

const NO_ACTION_KEY = 'health.no_action';

/** The `sandbox` row's warning, translated by its `warning_key`; the server's text when it has none. */
export function healthWarning(
  row: Pick<ServiceIntegrationHealth, 'warning' | 'warning_key'>,
): string | undefined {
  return (row.warning_key ? warnings()[row.warning_key] : undefined) ?? row.warning;
}

/** The row's one plain sentence, translated by its key; the server's text when it has none. */
export function healthSummary(row: HealthMessages): string | undefined {
  return (row.summary_key ? summaries()[row.summary_key] : undefined) ?? row.summary;
}

/**
 * What the person does next, translated by its key with its params filled in. Undefined
 * when nothing is needed; the server's text when the step has no key this table knows.
 */
export function healthNextAction(row: HealthMessages): string | undefined {
  if (row.next_action_key === NO_ACTION_KEY) return undefined;
  const step = row.next_action_key ? nextSteps()[row.next_action_key] : undefined;
  const params = row.next_action_params ?? {};
  if (step && step.needs.every((name) => params[name] !== undefined)) return step.text(params);
  const text = row.next_action?.trim();
  return text && !/^(none\.?|no action required\.?)$/iu.test(text) ? text : undefined;
}
