//! How each shell is started so that it marks its prompt.
//!
//! The app types a command for the person only where a prompt waits for it, so it must
//! know a prompt from a running program. The shells say it themselves, with the marks
//! terminals use for this (OSC 133): `A` a prompt is drawn, `B` the shell reads a line,
//! `C` it runs one. They show nothing. None of the person's own files is changed, their
//! files run as always, and a shell that ends up without marks works as before; the app
//! then falls back to what it can infer (`web/src/tauri/terminal-commands.ts`).
//!
//! Only the standard library here, so the start of a shell can be tried by itself.

use std::path::Path;

/// Runs after the person's profile, so a prompt that oh-my-posh or starship installed is
/// there already, and it is left alone: the marks go around the function that reads a
/// line, which PSReadLine defines. Only without PSReadLine (a screen reader turns it off
/// in Windows PowerShell) is the prompt function wrapped; it returns what it returned.
/// Both give on `$?`, which prompts show. No double quotes: it travels as one argument.
const POWERSHELL: &str = r#"& {
if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage' -or -not $Host.UI.SupportsVirtualTerminal) { return }
$osc = [char]27 + ']133;'; $end = [char]7
$read = (Get-Command PSConsoleHostReadLine -CommandType Function -ErrorAction Ignore).ScriptBlock
if ($read) {
Set-Item function:global:PSConsoleHostReadLine { $ok = $?; [Console]::Write($osc + 'B' + $end); if (-not $ok) { Write-Error 'x' -ErrorAction Ignore }; $line = & $read; [Console]::Write($osc + 'C' + $end); $line }.GetNewClosure()
} else {
$prompt = $function:prompt
Set-Item function:global:prompt { $ok = $?; [Console]::Write($osc + 'A' + $end); if (-not $ok) { Write-Error 'x' -ErrorAction Ignore }; & $prompt }.GetNewClosure()
}
}"#;

/// Before each prompt. The subshell gives on `$?` and leaves no variable behind. Bash 3.2,
/// which macOS ships, has no other way to tell: it knows neither bracketed paste nor `PS0`.
const BASH_PROMPT_COMMAND: &str = r#"(s=$?; printf '\033]133;A\007'; exit $s)"#;
/// Bash 4.4 and later write it when they run a line.
const BASH_PS0: &str = "\x1b]133;C\x07";

/// Fish 4 writes the marks by itself; the same ones twice do no harm.
const FISH: &str = r"function __clio_prompt --on-event fish_prompt; printf '\e]133;A\a'; end; function __clio_run --on-event fish_preexec; printf '\e]133;C\a'; end";

/// Zsh takes no start command, so it reads this file in place of the person's `.zshenv`:
/// it hands `ZDOTDIR` back, reads theirs and adds its two hooks. Everything after it
/// (`.zprofile`, `.zshrc`, `.zlogin`, the history) comes from the person's own folder.
const ZSH: &str = r#"if [[ -n ${CLIO_ZDOTDIR+x} ]]; then
  export ZDOTDIR=$CLIO_ZDOTDIR
  unset CLIO_ZDOTDIR
else
  unset ZDOTDIR
fi
if [[ -o interactive ]]; then
  _clio_prompt() { builtin printf '\e]133;A\a' }
  _clio_run() { builtin printf '\e]133;C\a' }
  typeset -ga precmd_functions preexec_functions
  precmd_functions+=(_clio_prompt)
  preexec_functions+=(_clio_run)
fi
if [[ -r ${ZDOTDIR-$HOME}/.zshenv ]]; then
  builtin source ${ZDOTDIR-$HOME}/.zshenv
fi
"#;

/// The arguments and environment of one shell.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct ShellStart {
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    /// Whether it was told to mark its prompt. The person's own files can still undo it.
    pub marks: bool,
}

/// `pwsh` for `C:\Program Files\PowerShell\7\pwsh.exe`.
fn shell_name(shell: &str) -> String {
    let name = shell.rsplit(['/', '\\']).next().unwrap_or(shell);
    let name = name.to_ascii_lowercase();
    name.strip_suffix(".exe").unwrap_or(&name).to_string()
}

/// How to start `shell`. `scripts` is a folder of the app's own for the one file zsh needs;
/// `var` reads the environment the shell inherits.
///
/// Unix shells start as login shells, as Terminal and iTerm start them, so `path_helper`
/// and profile files (Homebrew `shellenv`, pyenv, …) set up the PATH the person sees in
/// their own terminal (#739 C2).
pub(crate) fn shell_start(
    shell: &str,
    scripts: Option<&Path>,
    var: impl Fn(&str) -> Option<String>,
) -> ShellStart {
    let mut start = ShellStart::default();
    let name = shell_name(shell);
    match name.as_str() {
        "pwsh" | "powershell" => {
            start.args = vec!["-NoExit".into(), "-Command".into(), POWERSHELL.into()];
            start.marks = true;
        }
        "cmd" => {
            // cmd has no way to say that it runs a line: after Enter it is busy until the
            // next prompt. `B`, on the line where it reads, tells a prompt that waits from
            // the prompts a batch file prints before each of its lines.
            let usual = var("PROMPT").unwrap_or_else(|| "$P$G".into());
            let marked = format!(r"$E]133;A$E\{usual}$E]133;B$E\");
            start.env = vec![("PROMPT".into(), marked)];
            start.marks = true;
        }
        "bash" => {
            start.args = vec!["-l".into()];
            let theirs = var("PROMPT_COMMAND").filter(|command| !command.trim().is_empty());
            let command = match theirs {
                Some(theirs) => format!("{BASH_PROMPT_COMMAND}\n{theirs}"),
                None => BASH_PROMPT_COMMAND.into(),
            };
            start.env = vec![("PROMPT_COMMAND".into(), command)];
            if var("PS0").is_none() {
                start.env.push(("PS0".into(), BASH_PS0.into()));
            }
            start.marks = true;
        }
        "fish" => {
            start.args = vec!["-l".into(), "-C".into(), FISH.into()];
            start.marks = true;
        }
        "zsh" => {
            start.args = vec!["-l".into()];
            if let Some(folder) = scripts.and_then(write_zsh_folder) {
                if let Some(theirs) = var("ZDOTDIR") {
                    start.env.push(("CLIO_ZDOTDIR".into(), theirs));
                }
                start.env.push(("ZDOTDIR".into(), folder));
                start.marks = true;
            }
        }
        "sh" | "ksh" | "mksh" | "dash" | "tcsh" | "csh" => start.args = vec!["-l".into()],
        _ => {}
    }
    start
}

/// The folder whose `.zshenv` is [`ZSH`]. Without it zsh starts as it always did.
fn write_zsh_folder(scripts: &Path) -> Option<String> {
    let folder = scripts.join("zsh");
    let file = folder.join(".zshenv");
    let written = std::fs::create_dir_all(&folder).and_then(|()| {
        if std::fs::read_to_string(&file).is_ok_and(|held| held == ZSH) {
            return Ok(());
        }
        std::fs::write(&file, ZSH)
    });
    match written {
        Ok(()) => Some(folder.to_str()?.to_string()),
        Err(error) => {
            eprintln!("[terminal_shell] zsh starts without prompt marks: {error}");
            None
        }
    }
}
