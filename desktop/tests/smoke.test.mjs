// Pure-Node smoke test — no Rust required. Verifies the desktop package wires
// the expected Tauri scaffold pieces and a known beforeBuildCommand. Adding
// real end-to-end tests against `tauri build --debug` is tracked in PLAN.md.

import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

test('desktop release versions stay synchronized', () => {
  const packageVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
  const tauriVersion = JSON.parse(
    readFileSync(resolve(root, 'src-tauri', 'tauri.conf.json'), 'utf8'),
  ).version;
  const cargo = readFileSync(resolve(root, 'src-tauri', 'Cargo.toml'), 'utf8');
  const cargoVersion = cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1];

  assert.equal(tauriVersion, packageVersion, 'Tauri installer version must match package.json');
  assert.equal(cargoVersion, packageVersion, 'Rust package version must match package.json');
});

test('tauri.conf.json has the expected fields', () => {
  const cfg = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.equal(cfg.productName, 'Agent Workspace');
  assert.equal(cfg.identifier, 'ai.iowarp.gact.desktop');
  // Type-checking gates CI on Linux; repeating it here needs a >2 GB heap,
  // which exceeds Node's default on 7 GB macOS runners.
  assert.equal(cfg.build.beforeBuildCommand, 'pnpm --filter @clio/workspace build:bundle');
  assert.match(cfg.build.beforeDevCommand, /@clio\/workspace dev/);
  assert.equal(cfg.build.frontendDist, '../../web/dist');
});

test('desktop variants use product-owned frameless chrome with scoped window controls', () => {
  const base = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const gact = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.gact.conf.json'), 'utf8'));
  assert.equal(base.app.windows[0].decorations, false);
  assert.equal(gact.app.windows[0].decorations, false);

  const caps = JSON.parse(
    readFileSync(resolve(root, 'src-tauri', 'capabilities', 'default.json'), 'utf8'),
  );
  for (const permission of [
    'core:window:allow-close',
    'core:window:allow-is-fullscreen',
    'core:window:allow-set-fullscreen',
    'core:window:allow-start-dragging',
    'core:window:allow-toggle-maximize',
  ]) {
    assert.ok(caps.permissions.includes(permission), `${permission} capability`);
  }

  // macOS installs the native menu bar (rebuilt when the interface language changes);
  // other platforms keep the product-owned title bar only.
  const libRs = readFileSync(resolve(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  assert.match(libRs, /cfg\(target_os = "macos"\)[\s\S]*menu::install_menu\(app\.handle\(\)\)/);
  const menuRs = readFileSync(resolve(root, 'src-tauri', 'src', 'menu.rs'), 'utf8');
  assert.match(
    menuRs,
    /cfg\(target_os = "macos"\)\]\s*pub fn install_menu[\s\S]*app\.set_menu\(app_menu(?:\.clone\(\))?\)/,
  );
});

test('desktop close, reopen, and quit lifecycle route through one guarded request_quit path', () => {
  const libRs = readFileSync(resolve(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  assert.match(
    libRs,
    /tauri_plugin_single_instance::init[\s\S]*tray::show_main_window/,
    'a second launch must restore the existing tray-resident window',
  );

  // Native close (Alt+F4 / OS close box / traffic light) must hand off to
  // the frontend's confirmation prompt instead of auto-hiding outright —
  // the old unconditional hide never gave the prompt a chance to appear.
  assert.match(
    libRs,
    /WindowEvent::CloseRequested[\s\S]*api\.prevent_close\(\)[\s\S]*CLOSE_REQUESTED_EVENT/,
    'native close must prevent the default close and emit CLOSE_REQUESTED_EVENT for the frontend prompt',
  );
  assert.match(
    libRs,
    /CLOSE_PROMPT_ACK_TIMEOUT[\s\S]*CLOSE_PROMPT_ACKED_SEQ[\s\S]*\.hide\(\)/,
    'an unacknowledged close prompt must still fall back to hiding the window (keeps Alt+F4 safe against an unloaded WebView)',
  );

  // Every quit entry point funnels through the single guarded request_quit
  // path (idempotent via claim_quit/QUIT_STARTED) rather than each one
  // reaping services and exiting on its own — that duplication is exactly
  // what let native shutdown double-teardown.
  assert.match(
    libRs,
    /fn request_quit[\s\S]*claim_quit\(\)[\s\S]*shutdown_owned_services[\s\S]*\.exit\(0\)/,
    'request_quit must be the single guarded teardown+exit path',
  );
  assert.match(
    libRs,
    /WindowEvent::Destroyed => request_quit/,
    'native window destruction must route through request_quit',
  );
  assert.match(
    libRs,
    /fn quit_clio[\s\S]{0,120}request_quit/,
    'the quit_clio command must route through request_quit',
  );

  // Scope the two run() match arms precisely (rather than a loosely-bounded
  // scan) since their doc comments are long enough that a small character
  // budget would miss real content, and an unbounded one would spill past
  // the arm into unrelated later code (e.g. request_quit's own
  // thread::spawn, a few dozen lines below Exit).
  const exitRequestedArm = libRs.match(
    /ExitRequested \{ code, api, \.\. \} => \{([\s\S]*?)\n\s*tauri::RunEvent::Exit/,
  )?.[1];
  assert.ok(exitRequestedArm, 'RunEvent::ExitRequested { code, api, .. } arm must exist');
  assert.match(
    exitRequestedArm,
    /request_quit\(app_handle\)/,
    'RunEvent::ExitRequested must route through request_quit',
  );
  // A native "last window closed" ExitRequested (code: None — distinct from
  // OUR OWN AppHandle::exit(), which always carries Some(code)) must be
  // blocked so the event loop doesn't tear down mid-reap; request_quit's own
  // exit(0) must never be blocked the same way.
  assert.match(
    exitRequestedArm,
    /code\.is_none\(\)[\s\S]*api\.prevent_exit\(\)/,
    'ExitRequested must call prevent_exit() only when code.is_none()',
  );

  const exitArm = libRs.match(/RunEvent::Exit => \{([\s\S]*?)\n\s*_ => \{\}/)?.[1];
  assert.ok(exitArm, 'RunEvent::Exit arm must exist');
  // RunEvent::Exit is the true last event Tauri delivers — some native exit
  // paths (Windows logoff/shutdown, macOS Dock Quit/session logout) skip
  // ExitRequested and deliver ONLY this, and the process can terminate the
  // instant the callback returns. Teardown here must run synchronously
  // behind claim_quit(), not on a spawned thread, or it may never finish.
  assert.match(
    exitArm,
    /if claim_quit\(\)\s*\{[\s\S]*shutdown_owned_services\(app_handle(?:,\s*\w+)?\)/,
    'RunEvent::Exit must run shutdown_owned_services synchronously behind claim_quit()',
  );
  assert.doesNotMatch(
    exitArm,
    /thread::spawn/,
    'RunEvent::Exit must not defer teardown to a background thread — nothing waits for it after this event',
  );

  // The SSE bridge holds an open reader against the GACT server shutdown_owned_services
  // is about to ask to unwind; stopping it first means the server never has
  // to wait out its own connection-close grace on a reader we were killing
  // anyway.
  assert.match(
    libRs,
    /fn shutdown_owned_services[\s\S]*sse\.stop_all\(\)[\s\S]*Supervisor>>\(\)[\s\S]*\.shutdown\(\)/,
    'shutdown_owned_services must stop the SSE bridge before asking the supervisor/backend to shut down',
  );

  assert.match(
    libRs,
    /cfg\(target_os = "macos"\)[\s\S]*RunEvent::Reopen[\s\S]*tray::show_main_window/,
    'macOS dock reopen must restore the hidden main window',
  );
});

test('tray Quit routes through the user Quit that ends in request_quit', () => {
  // Secondary/lightweight: the primary coverage is the pure
  // tray_action_for() mapping unit-tested in tray.rs (cargo test), which
  // together with the closure's two-arm match (visible by inspection) is
  // what actually guarantees this wiring. This just double-checks the
  // literal call site didn't regress to an inline shutdown_owned_services
  // call. Tray Quit is the same user Quit as Cmd-Q (request_user_quit), which
  // confirms on macOS while a conversation runs and then ends in request_quit.
  const trayRs = readFileSync(resolve(root, 'src-tauri', 'src', 'tray.rs'), 'utf8');
  assert.match(
    trayRs,
    /TrayAction::Quit\)\s*=>\s*crate::request_user_quit\(app\)/,
    'tray Quit must route through crate::request_user_quit',
  );
  const libRs = readFileSync(resolve(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  assert.match(
    libRs,
    /fn request_user_quit[\s\S]*?request_quit\(&app_handle\)/,
    'request_user_quit must end in the guarded request_quit',
  );
});

test('CSP is present, localhost-scoped, and identical across config variants', () => {
  const base = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const gact = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.gact.conf.json'), 'utf8'));

  const baseCsp = base.app?.security?.csp;
  const gactCsp = gact.app?.security?.csp;

  // (1) The brand overlay must not ship CSP-less — it carries its own CSP.
  assert.ok(typeof baseCsp === 'string' && baseCsp.length > 0, 'base config must define a CSP');
  assert.ok(
    typeof gactCsp === 'string' && gactCsp.length > 0,
    'gact overlay must define a CSP (not ship CSP-less)',
  );

  // CSP is a security setting, not a brand setting: it must stay identical.
  assert.equal(gactCsp, baseCsp, 'gact CSP must match the base CSP verbatim');

  // (2) connect-src is scoped to localhost; broad wildcards are removed because
  // remote/SSH-tunneled egress is done by Rust (gact_http/gact_sse), not the WebView.
  for (const csp of [baseCsp, gactCsp]) {
    assert.match(
      csp,
      /(?:^|;)\s*frame-src 'self' http: https: gact-viewer:(?:;|$)/,
      'the opaque interactive renderer must load from the connected service, ' +
        'and the HDF5 viewer from its own gact-viewer: origin',
    );
    assert.match(
      csp,
      /(?:^|;)\s*script-src 'self'(?:;|$)/,
      'preview scripts must not relax the main application script policy',
    );
    assert.match(csp, /connect-src[^;]*'self'/, 'connect-src must allow self');
    // Attachments are read from `blob:` object URLs the page itself created
    // (prompt-input.tsx's URL.createObjectURL). Without `blob:` here, the
    // WebView refuses `fetch()`/`arrayBuffer()`-style reads of them and every
    // attachment upload fails (gact-tui root cause B) — this is belt-and-braces
    // alongside the real fix, which stops re-fetching the blob URL at all.
    assert.match(csp, /connect-src[^;]*\sblob:/, 'connect-src must allow blob: for attachments');
    assert.match(csp, /http:\/\/localhost:\*/, 'connect-src must allow http://localhost:*');
    assert.match(csp, /http:\/\/127\.0\.0\.1:\*/, 'connect-src must allow http://127.0.0.1:*');
    assert.match(csp, /wss?:\/\/localhost:\*/, 'connect-src must allow ws/wss localhost for SSE');
    assert.doesNotMatch(
      csp,
      /connect-src[^;]*\shttp:\/\/\*/,
      'connect-src must not use http://* wildcard',
    );
    assert.doesNotMatch(
      csp,
      /connect-src[^;]*\shttps:\/\/\*/,
      'connect-src must not use https://* wildcard',
    );
  }
});

test('opener capability covers external web and mail links, not just Globus', () => {
  // gact-tui#<external-links>: the opener plugin's `open_js_links_on_click`
  // (enabled by tauri_plugin_opener::init() in src/lib.rs) intercepts every
  // target="_blank"/ctrl-click/shift-click anchor and re-dispatches it
  // through `plugin:opener|open_url`. When the scope only allowed
  // `https://auth.globus.org/*`, every other external link (docs, release
  // notes, citations, mailto:) silently failed: the scope rejected the
  // command and the rejection went unhandled. The scope must cover the
  // schemes the app actually opens.
  const caps = JSON.parse(
    readFileSync(resolve(root, 'src-tauri', 'capabilities', 'default.json'), 'utf8'),
  );
  const openUrlPermission = caps.permissions.find(
    (permission) =>
      typeof permission === 'object' && permission.identifier === 'opener:allow-open-url',
  );
  assert.ok(openUrlPermission, 'expected an opener:allow-open-url permission entry');
  const allowedUrls = openUrlPermission.allow.map((entry) => entry.url);
  assert.ok(allowedUrls.includes('https://*'), 'expected https://* to be allowed');
  assert.ok(allowedUrls.includes('http://*'), 'expected http://* to be allowed');
  assert.ok(allowedUrls.includes('mailto:*'), 'expected mailto:* to be allowed');
});

test('tauri.conf.json is neutral and does not bundle a managed sidecar by default', () => {
  const cfg = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.ok(Array.isArray(cfg.bundle.externalBin), 'expected bundle.externalBin to be an array');
  assert.deepEqual(cfg.bundle.externalBin, []);
});

test('bundled installer stops only its managed process tree before replacement or removal', () => {
  const cfg = JSON.parse(
    readFileSync(resolve(root, 'src-tauri', 'tauri.bundled.conf.json'), 'utf8'),
  );
  assert.equal(cfg.bundle.windows.nsis.installerHooks, 'installer-hooks.nsh');
  const windowsPack = JSON.parse(
    readFileSync(resolve(root, 'src-tauri', 'tauri.bundled.windows-pack.conf.json'), 'utf8'),
  );
  // The setup carries only the manifest; the archive is a release asset that
  // install.ps1 downloads while the setup unpacks it.
  assert.deepEqual(windowsPack.bundle.resources, ['gact-runtime.pack.json']);

  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');
  assert.match(hooks, /NSIS_HOOK_PREINSTALL/);
  assert.match(hooks, /NSIS_HOOK_PREUNINSTALL/);
  assert.match(hooks, /NSIS_HOOK_POSTUNINSTALL/);
  assert.match(hooks, /NSIS_HOOK_POSTINSTALL[\s\S]*clio-desktop\.exe" --prepare-runtime/);
  assert.match(
    hooks,
    /CLIO_REMOVE_MANAGED_STORAGE[\s\S]*clio-desktop\.exe" --remove-managed-storage\$ClioRemoveFlags/,
  );
  assert.match(hooks, /StrCpy \$ClioRemoveFlags " --include-user-data"/);
  assert.match(
    hooks,
    /The installation will stop so the application is not left partially configured/,
  );
  // One uninstall data choice: Tauri's confirm-page checkbox, reworded and
  // explained; our hook removes the install-folder data only when it is checked.
  assert.doesNotMatch(hooks, /UninstPage custom/);
  assert.match(hooks, /Also delete my settings and conversations/);
  assert.match(hooks, /\$LOCALAPPDATA\\\$\{BUNDLEID\}/);
  assert.match(hooks, /\$APPDATA\\\$\{BUNDLEID\}/);
  assert.match(hooks, /\$\{If\} \$DeleteAppDataCheckboxState = 1\s+\$\{AndIf\} \$UpdateMode <> 1/);

  // #I1: the deterministic Rust process sweep replaces the old encoded
  // PowerShell one-liner + fixed `Sleep 1500` — the daemon's clean stop and
  // the terminate-then-wait loop now live in one place
  // (installer_runtime_stop.rs) instead of being re-implemented in NSIS.
  const stopMacro =
    hooks.match(/!macro CLIO_STOP_MANAGED_RUNTIME\r?\n([\s\S]*?)!macroend/)?.[1] ?? '';
  assert.ok(stopMacro, 'expected a CLIO_STOP_MANAGED_RUNTIME macro');
  // The upgrade stop must never depend on the OLD installed binary's flags:
  // 0.9.4.17 does not know --stop-managed-runtime and launches the full app,
  // which the installer then waits on forever. The new binary is extracted
  // from this installer into $PLUGINSDIR and told the install root.
  assert.match(
    stopMacro,
    /File "\/oname=\$PLUGINSDIR\\clio-runtime-stop\.exe" "\$\{MAINBINARYSRCPATH\}"/,
  );
  assert.match(
    stopMacro,
    /nsExec::ExecToStack \/TIMEOUT=\d+ '"\$PLUGINSDIR\\clio-runtime-stop\.exe" --stop-managed-runtime "\$INSTDIR"(?: --keep-agent-services)?'/,
  );
  assert.doesNotMatch(stopMacro, /\$INSTDIR\\clio-desktop\.exe" --stop-managed-runtime/);
  assert.match(stopMacro, /CLIO_REPORT_RUNTIME_STOP/);
  const uninstallStop =
    hooks.match(/!macro CLIO_STOP_MANAGED_RUNTIME_FOR_UNINSTALL([\s\S]*?)!macroend/)?.[1] ?? '';
  assert.match(
    uninstallStop,
    /\/TIMEOUT=\d+ '"\$INSTDIR\\clio-desktop\.exe" --stop-managed-runtime "\$INSTDIR"'/,
  );
  // The helper copy runs from a function so it stays out of "Space required".
  assert.match(
    hooks,
    /Function ClioStopManagedRuntime\r?\n\s+!insertmacro CLIO_STOP_MANAGED_RUNTIME\r?\n\s+FunctionEnd/,
  );
  assert.match(hooks, /NSIS_HOOK_PREINSTALL\r?\n\s+Call ClioStopManagedRuntime\r?\n/);
  assert.match(
    hooks,
    /NSIS_HOOK_PREUNINSTALL\r?\n\s+!insertmacro CLIO_STOP_MANAGED_RUNTIME_FOR_UNINSTALL/,
  );
  assert.match(hooks, /result=timeout/);
  assert.doesNotMatch(
    hooks,
    /-EncodedCommand/,
    'the process stop must no longer shell out to an encoded PowerShell command',
  );
  assert.doesNotMatch(
    hooks,
    /WindowsPowerShell/,
    'the process stop must no longer invoke PowerShell at all',
  );
  assert.doesNotMatch(
    hooks,
    /Sleep 1500/,
    'a fixed sleep must not stand in for actually waiting on process exit',
  );
  assert.doesNotMatch(hooks, /taskkill[^\r\n]*\/IM/i, 'must not kill unrelated user processes');
  const runtimeRemovals = hooks.match(/RMDir \/r "\$INSTDIR\\gact-runtime"/g) ?? [];
  assert.equal(runtimeRemovals.length, 2, 'upgrade and uninstall must remove the bundled runtime');
  assert.match(hooks, /\$LOCALAPPDATA\\\$\{BUNDLEID\}\\bundled-runtime/);
  assert.match(hooks, /\$INSTDIR\\data\\clio-user\\data\\cte/);
  assert.match(hooks, /\$LOCALAPPDATA\\\$\{BUNDLEID\}\\clio-user\\data\\cte/);
  assert.match(hooks, /\$LOCALAPPDATA\\\$\{PRODUCTNAME\}\\gact-runtime/);
  assert.match(hooks, /NSIS_HOOK_POSTUNINSTALL[\s\S]*RMDir "\$INSTDIR"/);
});

test('installer hooks resolve the app-data folder from the bundle identifier macro, never a hardcoded literal', () => {
  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');
  // A brand overlay (e.g. clio-agent's tauri.clio.conf.json) sets its OWN
  // `identifier`, which becomes ${BUNDLEID} in the generated installer.nsi at
  // build time. A literal "ai.iowarp.clio.desktop" here would silently clean
  // up — or fail to clean up — the WRONG app-data folder for any brand whose
  // identifier differs from gact-tui's own base tauri.conf.json.
  assert.doesNotMatch(
    hooks,
    /ai\.iowarp\.clio\.desktop/,
    'installer-hooks.nsh must not hardcode a bundle identifier — use ${BUNDLEID}',
  );
  assert.match(hooks, /\$LOCALAPPDATA\\\$\{BUNDLEID\}\\installer-options\.json/);
  assert.match(
    hooks,
    /\$LOCALAPPDATA\\\$\{BUNDLEID\}"/,
    'PREINSTALL must create the ${BUNDLEID} folder',
  );
});

test('a failed runtime install shows the real error and offers the issue page', () => {
  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');
  const block = hooks.match(/--prepare-runtime[\s\S]*?CLIO runtime installed\./)?.[0] ?? '';
  assert.ok(block, 'the runtime install step must exist');
  // $1 is the helper's captured stderr: the real error and the log path.
  assert.match(block, /MessageBox MB_ICONSTOP\|MB_OK "[^"]*\$1/);
  assert.match(block, /MessageBox MB_ICONSTOP\|MB_YESNO "[^"]*\$1/);
  assert.match(block, /runtime-install-issue-url\.txt/);
  assert.match(block, /ExecShell "open" "\$2"/);
  assert.match(block, /ExecShell "open" "\$INSTDIR\\data"/);
  assert.match(block, /Abort/);
});

test('the providers page remembers choices across re-shows and disables Next until one is chosen', () => {
  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');

  const restoreMacro =
    hooks.match(/!macro CLIO_RESTORE_PROVIDER_CHECKBOX([\s\S]*?)!macroend/)?.[1] ?? '';
  assert.match(restoreMacro, /\$\{NSD_Check\} \$\{_CHECKBOX\}/);
  assert.match(restoreMacro, /\$\{NSD_Uncheck\} \$\{_CHECKBOX\}/);

  const rememberMacro =
    hooks.match(/!macro CLIO_REMEMBER_PROVIDER_CHECKBOX([\s\S]*?)!macroend/)?.[1] ?? '';
  assert.match(rememberMacro, /\$\{NSD_GetState\} \$\{_CHECKBOX\} \$0/);

  // All 20 remembers are collected in one macro shared by Next (Leave) and
  // Back (OnBack), so both directions capture on-screen state the same way.
  const rememberAllMacro =
    hooks.match(/!macro CLIO_REMEMBER_ALL_PROVIDERS([\s\S]*?)!macroend/)?.[1] ?? '';
  const rememberAllCalls =
    rememberAllMacro.match(/!insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX/g) ?? [];
  assert.equal(
    rememberAllCalls.length,
    20,
    'expected one CLIO_REMEMBER_PROVIDER_CHECKBOX call per provider in CLIO_REMEMBER_ALL_PROVIDERS',
  );

  // nsDialogs only calls a custom page's Leave function on Next; Back skips
  // it. ClioProvidersPageOnBack (registered via ${NSD_OnBack} in the page's
  // create function) must capture the same remembered state on Back too, or
  // ticks made just before Back are lost.
  assert.match(hooks, /\$\{NSD_OnBack\} ClioProvidersPageOnBack/);
  const onBack = hooks.match(/Function ClioProvidersPageOnBack\b([\s\S]*?)FunctionEnd/)?.[1] ?? '';
  assert.match(onBack, /!insertmacro CLIO_REMEMBER_ALL_PROVIDERS/);
  const providersPageBody =
    hooks.match(/Function ClioProvidersPage\b([\s\S]*?)FunctionEnd/)?.[1] ?? '';
  const createAt = providersPageBody.indexOf('nsDialogs::Create');
  const onBackRegisterAt = providersPageBody.indexOf('${NSD_OnBack} ClioProvidersPageOnBack');
  assert.ok(
    createAt >= 0 && onBackRegisterAt > createAt,
    'NSD_OnBack must be registered after nsDialogs::Create',
  );

  const leave = hooks.match(/Function ClioProvidersPageLeave\b([\s\S]*?)FunctionEnd/)?.[1] ?? '';
  // Every checkbox is captured into the comma list, and the shared macro
  // remembers all of them for the next show, before validation runs.
  const appendCalls = leave.match(/!insertmacro CLIO_APPEND_PROVIDER/g) ?? [];
  assert.equal(appendCalls.length, 20, 'expected one CLIO_APPEND_PROVIDER call per provider');
  assert.match(leave, /!insertmacro CLIO_REMEMBER_ALL_PROVIDERS/);

  // Next stays enabled. With nothing checked, Next shows a "Choose at least
  // one provider" note beside the list (hidden when the page is built) and
  // keeps the page; any checkbox click hides the note again.
  assert.match(
    providersPageBody,
    /NSD_CreateLabel\}[^\n]*"Choose at least one provider\."\r?\n\s*Pop \$ClioProvidersChooseHint/,
  );
  assert.match(providersPageBody, /ShowWindow \$ClioProvidersChooseHint \$\{SW_HIDE\}/);
  assert.doesNotMatch(hooks, /EnableWindow/);
  assert.equal(
    (
      providersPageBody.match(
        /\$\{NSD_OnClick\} \$ClioProvider\w+Checkbox ClioProvidersOnToggle/g,
      ) ?? []
    ).length,
    20,
    'every provider checkbox must clear the note when clicked',
  );
  const onToggle = hooks.match(/Function ClioProvidersOnToggle\b([\s\S]*?)FunctionEnd/)?.[1] ?? '';
  assert.match(onToggle, /Pop \$R0/);
  assert.match(onToggle, /ShowWindow \$ClioProvidersChooseHint \$\{SW_HIDE\}/);

  // Leave shows the note and stays on the page: no message box.
  assert.doesNotMatch(leave, /MessageBox/);
  assert.match(
    leave.match(/\$\{If\} \$ClioProviderIds == ""[\s\S]*?\$\{EndIf\}/)?.[0] ?? '',
    /ShowWindow \$ClioProvidersChooseHint \$\{SW_SHOW\}\s+Abort/,
  );

  // GitHub Copilot is offered, under the backend's provider id.
  assert.match(leave, /CLIO_APPEND_PROVIDER "copilot" \$ClioProviderCopilotCheckbox/);

  // Detection runs once, and only ticks a provider whose state the person
  // has not set yet, so Back/Next keep their own choices.
  const detection = readFileSync(
    resolve(root, 'src-tauri', 'installer-provider-detection.nsh'),
    'utf8',
  );
  assert.match(
    providersPageBody,
    /\$\{If\} \$ClioProvidersDetected != 1\s+StrCpy \$ClioProvidersDetected 1\s+Call ClioDetectProviders/,
  );
  assert.match(
    detection.match(/!macro CLIO_TICK_IF_FOUND([\s\S]*?)!macroend/)?.[1] ?? '',
    /\$\{If\} \$\{_REMEMBERED\} == ""\s+StrCpy \$\{_REMEMBERED\} "1"/,
  );
  // The removed silent fallback must not reappear anywhere in the file.
  assert.doesNotMatch(hooks, /StrCpy \$ClioProviderIds "codex,openai"/);
  assert.doesNotMatch(hooks, /ClioProviderChoicesCaptured/);
});

test('the setup pages are skipped for passive and update installs', () => {
  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');
  const skipMacro =
    hooks.match(/!macro CLIO_SKIP_SETUP_PAGE_IF_UNATTENDED([\s\S]*?)!macroend/)?.[1] ?? '';
  assert.doesNotMatch(skipMacro, /\$PassiveMode|\$UpdateMode/);
  assert.match(skipMacro, /\$\{GetOptions\} \$CMDLINE "\/P" \$R0/);
  assert.match(skipMacro, /\$\{GetOptions\} \$CMDLINE "\/UPDATE" \$R0/);
  assert.match(skipMacro, /\$\{IfNot\} \$\{Errors\}/);
  assert.match(skipMacro, /Abort/);
  const skipCalls = hooks.match(/!insertmacro CLIO_SKIP_SETUP_PAGE_IF_UNATTENDED/g) ?? [];
  assert.equal(skipCalls.length, 1);
  assert.doesNotMatch(hooks, /ClioInfrastructurePage|web_search|clio_kit/);
});

test('installer-options.json is always written through the one v6-schema macro', () => {
  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');
  const writeCalls = hooks.match(/!insertmacro CLIO_WRITE_INSTALLER_OPTIONS/g) ?? [];
  assert.equal(writeCalls.length, 1);
  assert.match(hooks, /\$\\"schema\$\\":6/);
  assert.match(hooks, /\$\\"llama_cpp\$\\":\$\\"'/);
  assert.match(hooks, /\$\\"provider_ids\$\\":\$\\"'/);
  assert.match(hooks, /\$\\"installed_at\$\\":\$\\"'/);
  // The Providers page's llama.cpp box is the one llama.cpp choice.
  assert.match(
    hooks,
    /\$\{If\} \$ClioProviderLlamaCppChecked == "1"\s+StrCpy \$ClioLlamaCppStatus "requested"\s+\$\{Else\}\s+StrCpy \$ClioLlamaCppStatus "not_requested"/,
  );
});

test('a real install stamps a fresh installed_at revision before writing the choices', () => {
  const hooks = readFileSync(resolve(root, 'src-tauri', 'installer-hooks.nsh'), 'utf8');
  const preinstall = hooks.match(/!macro NSIS_HOOK_PREINSTALL([\s\S]*?)!macroend/)?.[1] ?? '';
  assert.match(preinstall, /\$\{GetTime\} "" "L" \$R0 \$R1 \$R2 \$R3 \$R4 \$R5 \$R6/);
  assert.match(preinstall, /StrCpy \$ClioInstalledAt "\$R2\$R1\$R0\$R4\$R5\$R6"/);

  // Computed after entering the "real, non-passive/update install" branch,
  // and before the write that persists it — a passive/update run must not
  // stamp a new revision (it never writes the file at all).
  const branchOpensAt = preinstall.indexOf('${If} $PassiveMode <> 1');
  const getTimeAt = preinstall.indexOf('${GetTime} "" "L"');
  const writeAt = preinstall.indexOf('!insertmacro CLIO_WRITE_INSTALLER_OPTIONS');
  assert.ok(branchOpensAt >= 0 && getTimeAt > branchOpensAt, 'GetTime must run inside the branch');
  assert.ok(writeAt > getTimeAt, 'the timestamp must be computed before it is written');

  // This macro is inserted into Tauri's own generated install Section, whose
  // surrounding template code is outside our control — $R0-$R6 must be
  // saved and restored around GetTime rather than clobbered outright.
  const registers = ['$R0', '$R1', '$R2', '$R3', '$R4', '$R5', '$R6'];
  const pushOrder = registers.map((register) => preinstall.indexOf(`Push ${register}`));
  const popOrder = registers.map((register) => preinstall.indexOf(`Pop ${register}`));
  assert.ok(
    pushOrder.every((index) => index >= 0 && index < getTimeAt),
    'every $R0-$R6 must be pushed before GetTime runs',
  );
  assert.ok(
    popOrder.every((index) => index > getTimeAt && index < writeAt),
    'every $R0-$R6 must be popped after GetTime and before the write',
  );
  for (let i = 1; i < pushOrder.length; i += 1) {
    assert.ok(pushOrder[i] > pushOrder[i - 1], 'registers must be pushed in $R0..$R6 order');
  }
  for (let i = 1; i < popOrder.length; i += 1) {
    assert.ok(
      popOrder[i] < popOrder[i - 1],
      'registers must be popped in reverse ($R6..$R0) order',
    );
  }
});

test('updater plugin config is present and consistent across variants', () => {
  const base = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const gact = JSON.parse(readFileSync(resolve(root, 'src-tauri', 'tauri.gact.conf.json'), 'utf8'));

  for (const [name, cfg] of [
    ['base', base],
    ['gact', gact],
  ]) {
    const updater = cfg.plugins?.updater;
    assert.ok(updater, `${name} config must define plugins.updater`);
    assert.ok(
      Array.isArray(updater.endpoints) && updater.endpoints.length > 0,
      `${name} updater must define at least one endpoint`,
    );
    assert.match(
      updater.endpoints[0],
      /releases\/latest\/download\/latest\.json$/,
      `${name} updater endpoint must point at the releases latest.json marker`,
    );
    assert.ok(
      typeof updater.pubkey === 'string' && updater.pubkey.length > 0,
      `${name} updater must declare a pubkey field`,
    );
    assert.equal(
      cfg.bundle.createUpdaterArtifacts,
      true,
      `${name} bundle must emit updater artifacts`,
    );
  }

  // Endpoint + key must stay identical across brand variants — they target the
  // same releases and are verified against the same signing key.
  assert.deepEqual(
    base.plugins.updater.endpoints,
    gact.plugins.updater.endpoints,
    'updater endpoints must match across variants',
  );
  assert.equal(
    base.plugins.updater.pubkey,
    gact.plugins.updater.pubkey,
    'updater pubkey must match across variants',
  );
});

test('Cargo.toml + lib.rs wire the updater + process plugins', () => {
  const cargo = readFileSync(resolve(root, 'src-tauri', 'Cargo.toml'), 'utf8');
  assert.match(cargo, /tauri-plugin-updater\s*=/);
  assert.match(cargo, /tauri-plugin-process\s*=/);

  const libRs = readFileSync(resolve(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  assert.match(libRs, /tauri_plugin_updater::Builder::new\(\)\.build\(\)/);
  assert.match(libRs, /tauri_plugin_process::init\(\)/);

  const caps = JSON.parse(
    readFileSync(resolve(root, 'src-tauri', 'capabilities', 'default.json'), 'utf8'),
  );
  assert.ok(caps.permissions.includes('updater:default'), 'updater:default capability');
  assert.ok(caps.permissions.includes('process:allow-exit'), 'process:allow-exit capability');
  assert.ok(caps.permissions.includes('process:allow-restart'), 'process:allow-restart capability');
});

test('Tauri SSE path does not fall back to raw browser EventSource', () => {
  const webSrc = resolve(root, '..', 'web', 'src');
  const connection = readFileSync(resolve(webSrc, 'lib', 'connection.ts'), 'utf8');
  const transport = readFileSync(resolve(webSrc, 'lib', 'transport', 'tauri-transport.ts'), 'utf8');
  assert.match(connection, /inTauri\(\)[\s\S]*new TauriClioTransport/);
  assert.match(transport, /gact_sse_open/);
  assert.match(transport, /Last-Event-ID/);
  assert.doesNotMatch(transport, /new\s+EventSource\s*\(/);
  assert.doesNotMatch(transport, /fetch\s*\(/);

  const offenders = [];
  for (const file of walkSourceFiles(webSrc)) {
    if (/new\s+EventSource\s*\(/.test(readFileSync(file, 'utf8'))) offenders.push(file);
  }
  assert.deepEqual(
    offenders,
    [],
    `the active web workspace must use fetch-SSE or the Rust bridge, not EventSource: ${offenders.join(', ')}`,
  );
});

/** Yield every .ts/.tsx file under `dir`, recursively. */
function walkSourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}
