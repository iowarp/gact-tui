; Stop only CLIO-managed processes whose executable lives inside this
; installation directory. This avoids leaving the portable Python runtime
; behind when NSIS replaces or removes a running desktop installation, without
; touching a user's independent clio-agent or Python processes.
!include nsDialogs.nsh
!include LogicLib.nsh
; Recommended-provider markers, "Why?" tooltips and their layout helpers.
!include "${__FILEDIR__}\installer-recommendations.nsh"
; Install-folder page: ask for Windows long paths, or refuse a too-deep folder.
!include "${__FILEDIR__}\installer-long-paths.nsh"

; Disk space (KiB) an installation occupies once its runtime is unpacked and its
; managed packages, Office and the browser included, are prepared: the sum of
; file sizes under a fresh 0.7.3 install folder (runtime 1.3 GB, CLIO home 3.0 GB
; with its 1 GB store). The folder page shows it as "Space required"
; (NSIS_HOOK_PREINSTALL). Measure again when the runtime grows.
!define CLIO_PREPARED_INSTALL_KB 4543149

Var ClioProvidersChooseHint

Var ClioProviderCopilotCheckbox
Var ClioProviderCodexCheckbox
Var ClioProviderClaudeCodeCheckbox
Var ClioProviderOpenAICheckbox
Var ClioProviderAnthropicCheckbox
Var ClioProviderGeminiCheckbox
Var ClioProviderVertexCheckbox
Var ClioProviderLMStudioCheckbox
Var ClioProviderOllamaCheckbox
Var ClioProviderLlamaCppCheckbox
Var ClioProviderVllmCheckbox
Var ClioProviderArgonneSophiaCheckbox
Var ClioProviderArgonneMetisCheckbox
Var ClioProviderArgonneMinervaCheckbox
Var ClioProviderArgonneTaraCheckbox
Var ClioProviderAzureOpenAICheckbox
Var ClioProviderBedrockCheckbox
Var ClioProviderNvidiaNimCheckbox
Var ClioProviderOpenRouterCheckbox
Var ClioProviderAmscMagCheckbox
; Remembered checked/unchecked state ("0"/"1") per provider, so the page
; restores the user's previous selection whenever the wizard revisits it (Back
; then Next). Vars start empty, which the restore macro treats as unchecked;
; ClioDetectProviders first sets "1" for each provider found on this computer.
Var ClioProviderCopilotChecked
Var ClioProviderCodexChecked
Var ClioProviderClaudeCodeChecked
Var ClioProviderOpenAIChecked
Var ClioProviderAnthropicChecked
Var ClioProviderGeminiChecked
Var ClioProviderVertexChecked
Var ClioProviderLMStudioChecked
Var ClioProviderOllamaChecked
Var ClioProviderLlamaCppChecked
Var ClioProviderVllmChecked
Var ClioProviderArgonneSophiaChecked
Var ClioProviderArgonneMetisChecked
Var ClioProviderArgonneMinervaChecked
Var ClioProviderArgonneTaraChecked
Var ClioProviderAzureOpenAIChecked
Var ClioProviderBedrockChecked
Var ClioProviderNvidiaNimChecked
Var ClioProviderOpenRouterChecked
Var ClioProviderAmscMagChecked
; "requested" when llama.cpp is ticked on the Providers page: that one box
; both shows the provider and asks CLIO to prepare its local runtime.
Var ClioLlamaCppStatus
Var ClioProviderIds
; Stamped once per real (non-passive/non-update) install/reinstall so the web
; layer can apply installer provider visibility exactly once per install and
; never again overwrite a later Settings/picker change (see
; applyInstallerProviderVisibility's apply-once revision check).
Var ClioInstalledAt
; " --include-user-data" when the uninstaller removes the data folder too.
Var ClioRemoveFlags

; Providers this computer already has, ticked and marked on the providers
; page. Included after the provider Vars above, which its functions set.
!include "${__FILEDIR__}\installer-provider-detection.nsh"

; Collect provider visibility on a focused wizard page instead of a MessageBox
; fired mid-install: nsDialogs pages are deterministically skipped by NSIS
; itself in a silent install (`/S`), where a MessageBox's "which button did
; silent mode press" behavior is ambiguous, and the page's own function can
; Abort to skip it for a passive/update run — see ClioProvidersPage below.
;
; Pages run in the order they are declared, and Tauri's template includes this
; file before its own page sequence, so a `Page custom` here would come before
; Welcome. MUI_PAGE_WELCOME is redefined to declare the page right after
; Welcome instead: Welcome, Model providers, then the template's reinstall and
; folder pages. The body before it is MUI2's own (Pages\Welcome.nsh).
!macroundef MUI_PAGE_WELCOME
!macro MUI_PAGE_WELCOME
  !verbose push
  !verbose ${MUI_VERBOSE}
  !insertmacro MUI_PAGE_INIT
  !ifndef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW ClioWelcomeShow
  !endif
  !insertmacro MUI_PAGEDECLARATION_WELCOME
  !verbose pop
  Function ClioWelcomeShow
    !insertmacro CLIO_FULL_WINDOW_FOOTER $mui.WelcomePage $mui.WelcomePage.Image $mui.WelcomePage.Image.Bitmap
  FunctionEnd
  Page custom ClioProvidersPage ClioProvidersPageLeave
  !insertmacro CLIO_STOP_MANAGED_RUNTIME_FUNCTION
!macroend

!macroundef MUI_PAGE_FINISH
!macro MUI_PAGE_FINISH
  !verbose push
  !verbose ${MUI_VERBOSE}
  !insertmacro MUI_PAGE_INIT
  !ifndef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW ClioFinishShow
  !endif
  !insertmacro MUI_PAGEDECLARATION_FINISH
  !verbose pop
  Function ClioFinishShow
    !insertmacro CLIO_FULL_WINDOW_FOOTER $mui.FinishPage $mui.FinishPage.Image $mui.FinishPage.Image.Bitmap
  FunctionEnd
!macroend

; Welcome and Finish are MUI2 "full window" pages: they reach down over the
; strip where every other page shows the product's name on its bottom line, so
; MUI2 hides that line for them. End them just above the strip, refit the side
; image to the new height, and show the same footer as the other pages.
!macro CLIO_FULL_WINDOW_FOOTER _PAGE _IMAGE _BITMAP
  System::Call '*(i 0, i 0, i 0, i 0) p .r8'
  System::Call 'user32::GetWindowRect(p $mui.Branding.Background, p r8)'
  System::Call '*$8(i, i .r6)'
  System::Call 'user32::GetWindowRect(p ${_PAGE}, p r8)'
  System::Call '*$8(i .r2, i .r3, i .r4)'
  System::Call 'user32::GetWindowRect(p ${_IMAGE}, p r8)'
  System::Call '*$8(i .r0, i, i .r1)'
  System::Free $8
  IntOp $4 $4 - $2
  IntOp $6 $6 - $3
  IntOp $1 $1 - $0
  ; SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE
  System::Call 'user32::SetWindowPos(p ${_PAGE}, p 0, i 0, i 0, i r4, i r6, i 0x16)'
  System::Call 'user32::SetWindowPos(p ${_IMAGE}, p 0, i 0, i 0, i r1, i r6, i 0x16)'
  ${NSD_FreeImage} ${_BITMAP}
  ${NSD_SetStretchedImage} ${_IMAGE} "$PLUGINSDIR\modern-wizard.bmp" ${_BITMAP}
  ShowWindow $mui.Branding.Background ${SW_NORMAL}
  ShowWindow $mui.Branding.Text ${SW_NORMAL}
  ShowWindow $mui.Line.Standard ${SW_NORMAL}
  ShowWindow $mui.Line.FullWindow ${SW_HIDE}
!macroend

; The text along the bottom edge of every page. Tauri fills it from
; bundle.copyright, which brands leave empty, and NSIS then shows its own
; "Nullsoft Install System" version. Show the product's name instead; MUI2
; draws it twice (1028 behind the line, 1256 over it).
!define MUI_CUSTOMFUNCTION_GUIINIT ClioBrandingText
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.ClioBrandingText
!macro CLIO_BRANDING_TEXT
  GetDlgItem $0 $HWNDPARENT 1028
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^Name) "
  GetDlgItem $0 $HWNDPARENT 1256
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^Name) "
!macroend
Function ClioBrandingText
  !insertmacro CLIO_BRANDING_TEXT
FunctionEnd
Function un.ClioBrandingText
  !insertmacro CLIO_BRANDING_TEXT
FunctionEnd

; Silent updates preserve the previous choices and never repeat setup work; a
; passive (unattended, updater-driven) run is likewise never a place to ask the
; user anything. Aborting before nsDialogs::Create is the standard NSIS way to
; skip a custom page.
;
; This must NOT read the template's own PassiveMode / UpdateMode Vars: those
; are declared by Tauri's template AFTER it !includes this file, so a reference
; to them inside a Function body (compiled at the point this file is included,
; unlike a !macro body, which compiles at its !insertmacro site; see
; NSIS_HOOK_PREINSTALL, where the same names ARE safe to read) resolves against
; undeclared Vars. makensis only WARNS about that, so the check silently always
; evaluated false and the updater's passive `/P /R /UPDATE` run blocked on a
; setup page. Read the raw command line instead, via FileFunc.nsh's GetOptions
; (already included by the base template before this file).
!macro CLIO_SKIP_SETUP_PAGE_IF_UNATTENDED
  ${GetOptions} $CMDLINE "/P" $R0
  ${IfNot} ${Errors}
    Abort
  ${EndIf}
  ${GetOptions} $CMDLINE "/UPDATE" $R0
  ${IfNot} ${Errors}
    Abort
  ${EndIf}
!macroend

; Restore this checkbox to whichever state ClioProvidersPageLeave last
; remembered for it ("1" checked / anything else, incl. never-set, unchecked).
; Used instead of a hardcoded NSD_Check/NSD_Uncheck so the page never resets a
; choice the user already made on an earlier pass through the wizard.
!macro CLIO_RESTORE_PROVIDER_CHECKBOX _CHECKBOX _REMEMBERED
  ${If} ${_REMEMBERED} == "1"
    ${NSD_Check} ${_CHECKBOX}
  ${Else}
    ${NSD_Uncheck} ${_CHECKBOX}
  ${EndIf}
!macroend

; Record this checkbox's current state so a later CLIO_RESTORE_PROVIDER_CHECKBOX
; call (on a re-shown page) reproduces it.
!macro CLIO_REMEMBER_PROVIDER_CHECKBOX _CHECKBOX _REMEMBERED
  ${NSD_GetState} ${_CHECKBOX} $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy ${_REMEMBERED} "1"
  ${Else}
    StrCpy ${_REMEMBERED} "0"
  ${EndIf}
!macroend

; Every provider's CLIO_REMEMBER_PROVIDER_CHECKBOX call in one place, shared by
; ClioProvidersPageLeave (Next) and ClioProvidersPageOnBack (Back) so both
; directions capture the same on-screen state the same way.
!macro CLIO_REMEMBER_ALL_PROVIDERS
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderCopilotCheckbox $ClioProviderCopilotChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderCodexCheckbox $ClioProviderCodexChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderClaudeCodeCheckbox $ClioProviderClaudeCodeChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderOpenAICheckbox $ClioProviderOpenAIChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderAnthropicCheckbox $ClioProviderAnthropicChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderGeminiCheckbox $ClioProviderGeminiChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderVertexCheckbox $ClioProviderVertexChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderLMStudioCheckbox $ClioProviderLMStudioChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderOllamaCheckbox $ClioProviderOllamaChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderLlamaCppCheckbox $ClioProviderLlamaCppChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderVllmCheckbox $ClioProviderVllmChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderArgonneSophiaCheckbox $ClioProviderArgonneSophiaChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderArgonneMetisCheckbox $ClioProviderArgonneMetisChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderArgonneMinervaCheckbox $ClioProviderArgonneMinervaChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderArgonneTaraCheckbox $ClioProviderArgonneTaraChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderAzureOpenAICheckbox $ClioProviderAzureOpenAIChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderBedrockCheckbox $ClioProviderBedrockChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderNvidiaNimCheckbox $ClioProviderNvidiaNimChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderOpenRouterCheckbox $ClioProviderOpenRouterChecked
  !insertmacro CLIO_REMEMBER_PROVIDER_CHECKBOX $ClioProviderAmscMagCheckbox $ClioProviderAmscMagChecked
!macroend

; nsDialogs only invokes a custom page's Leave function (ClioProvidersPageLeave
; below) when the user clicks Next. Clicking Back skips it entirely, so
; without this dedicated callback, ticks made just before Back would be lost
; the next time this page is shown — CLIO_RESTORE_PROVIDER_CHECKBOX would
; restore the stale state from the last successful Next instead. ${NSD_OnBack}
; (nsDialogs.nsh) registers a function that runs specifically on Back.
Function ClioProvidersPageOnBack
  !insertmacro CLIO_REMEMBER_ALL_PROVIDERS
FunctionEnd

; nsDialogs OnClick callback: pops the clicked control. Any change of choice
; clears the "Choose at least one provider" message until Next is tried again.
Function ClioProvidersOnToggle
  Pop $R0
  ShowWindow $ClioProvidersChooseHint ${SW_HIDE}
FunctionEnd

Function ClioProvidersPage
  !insertmacro CLIO_SKIP_SETUP_PAGE_IF_UNATTENDED

  ${If} $ClioProvidersDetected != 1
    StrCpy $ClioProvidersDetected 1
    Call ClioDetectProviders
  ${EndIf}

  ${If} $ClioFoundAny == 1
    !insertmacro MUI_HEADER_TEXT "Model providers" "Choose which providers CLIO shows. Those marked found are already on this computer."
  ${Else}
    !insertmacro MUI_HEADER_TEXT "Model providers" "Choose which providers CLIO shows."
  ${EndIf}
  nsDialogs::Create 1018
  Pop $ClioProvidersDialog
  ${If} $ClioProvidersDialog == error
    Abort
  ${EndIf}
  ${NSD_OnBack} ClioProvidersPageOnBack

  StrCpy $R0 ""
  StrCpy $R1 100
  StrCpy $R2 700
  StrCpy $R3 0
  Call ClioDeriveFont
  StrCpy $ClioProvidersHeadingFont $R9
  StrCpy $R0 ""
  StrCpy $R1 85
  StrCpy $R2 400
  StrCpy $R3 1
  Call ClioDeriveFont
  StrCpy $ClioProvidersLinkFont $R9
  ; The wizard font has no star glyph; Segoe UI Symbol does.
  StrCpy $R0 "Segoe UI Symbol"
  StrCpy $R1 100
  StrCpy $R2 400
  StrCpy $R3 0
  Call ClioDeriveFont
  StrCpy $ClioProvidersStarFont $R9
  StrCpy $R0 ""
  StrCpy $R1 90
  StrCpy $R2 400
  StrCpy $R3 0
  Call ClioDeriveFont
  StrCpy $ClioProvidersNoteFont $R9

  ; TTS_ALWAYSTIP|TTS_NOPREFIX. The long auto-pop delay leaves time to read,
  ; and the max tip width makes long explanations wrap.
  System::Call 'user32::CreateWindowExW(i 0x8, w "tooltips_class32", p 0, i 0x80000003, i 0x80000000, i 0x80000000, i 0x80000000, i 0x80000000, p $HWNDPARENT, p 0, p 0, p 0) p .R0'
  StrCpy $ClioProvidersTooltip $R0
  System::Call '*(i 160, i 0, i 0, i 0) p .R8'
  System::Call 'user32::MapDialogRect(p $ClioProvidersDialog, p R8)'
  System::Call '*$R8(i .R1)'
  System::Free $R8
  SendMessage $ClioProvidersTooltip ${TTM_SETMAXTIPWIDTH} 0 $R1
  SendMessage $ClioProvidersTooltip ${TTM_SETDELAYTIME} ${TTDT_INITIAL} 300
  SendMessage $ClioProvidersTooltip ${TTM_SETDELAYTIME} ${TTDT_AUTOPOP} 30000

  ; Compact three-column groups keep every choice above the wizard footer at
  ; Windows' default DPI. Providers are individual choices: selecting an API
  ; provider never silently exposes its separate subscription/CLI product.
  ; Nothing is ticked blindly: only providers ClioDetectProviders found on
  ; this computer start ticked, each marked "found". With nothing found,
  ; nothing is ticked and the person chooses. Next stays enabled; with
  ; nothing checked it shows "Choose at least one provider" beside the list
  ; and keeps the page (ClioProvidersPageLeave). Each checkbox restores
  ; whatever the user chose the last time this page was shown, via
  ; ClioProviderXChecked. Recommended providers get a "Recommended / Why?"
  ; row directly under their checkbox.
  ${NSD_CreateLabel} 0 0 31% 12u "Subscription"
  Pop $1
  SendMessage $1 ${WM_SETFONT} $ClioProvidersHeadingFont 0
  ${NSD_CreateCheckbox} 0 14u 31% 12u "GitHub Copilot"
  Pop $ClioProviderCopilotCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderCopilotCheckbox $ClioProviderCopilotChecked
  ${NSD_OnClick} $ClioProviderCopilotCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundCopilot $ClioProviderCopilotCheckbox
  ${NSD_CreateCheckbox} 0 28u 31% 12u "OpenAI Codex"
  Pop $ClioProviderCodexCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderCodexCheckbox $ClioProviderCodexChecked
  ${NSD_OnClick} $ClioProviderCodexCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_RECOMMEND $ClioProviderCodexCheckbox 41u "${CLIO_WHY_SUBSCRIPTION}" $ClioWhyCodexLink
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundCodex $ClioProviderCodexCheckbox
  ${NSD_CreateCheckbox} 0 51u 31% 12u "Claude Code"
  Pop $ClioProviderClaudeCodeCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderClaudeCodeCheckbox $ClioProviderClaudeCodeChecked
  ${NSD_OnClick} $ClioProviderClaudeCodeCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_RECOMMEND $ClioProviderClaudeCodeCheckbox 64u "${CLIO_WHY_SUBSCRIPTION}" $ClioWhyClaudeCodeLink
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundClaudeCode $ClioProviderClaudeCodeCheckbox

  ${NSD_CreateLabel} 0 78u 31% 12u "Direct APIs"
  Pop $1
  SendMessage $1 ${WM_SETFONT} $ClioProvidersHeadingFont 0
  ${NSD_CreateCheckbox} 0 92u 31% 12u "OpenAI API"
  Pop $ClioProviderOpenAICheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderOpenAICheckbox $ClioProviderOpenAIChecked
  ${NSD_OnClick} $ClioProviderOpenAICheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundOpenAI $ClioProviderOpenAICheckbox
  ${NSD_CreateCheckbox} 0 106u 31% 12u "Anthropic API"
  Pop $ClioProviderAnthropicCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderAnthropicCheckbox $ClioProviderAnthropicChecked
  ${NSD_OnClick} $ClioProviderAnthropicCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundAnthropic $ClioProviderAnthropicCheckbox
  ${NSD_CreateCheckbox} 0 120u 31% 12u "Google Gemini"
  Pop $ClioProviderGeminiCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderGeminiCheckbox $ClioProviderGeminiChecked
  ${NSD_OnClick} $ClioProviderGeminiCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundGemini $ClioProviderGeminiCheckbox

  ${NSD_CreateLabel} 34% 0 31% 12u "Local / self-hosted"
  Pop $1
  SendMessage $1 ${WM_SETFONT} $ClioProvidersHeadingFont 0
  ${NSD_CreateCheckbox} 34% 14u 31% 12u "LM Studio"
  Pop $ClioProviderLMStudioCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderLMStudioCheckbox $ClioProviderLMStudioChecked
  ${NSD_OnClick} $ClioProviderLMStudioCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundLMStudio $ClioProviderLMStudioCheckbox
  ${NSD_CreateCheckbox} 34% 28u 31% 12u "Ollama"
  Pop $ClioProviderOllamaCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderOllamaCheckbox $ClioProviderOllamaChecked
  ${NSD_OnClick} $ClioProviderOllamaCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_RECOMMEND $ClioProviderOllamaCheckbox 41u "${CLIO_WHY_OLLAMA}" $ClioWhyOllamaLink
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundOllama $ClioProviderOllamaCheckbox
  ${NSD_CreateCheckbox} 34% 51u 31% 12u "llama.cpp"
  Pop $ClioProviderLlamaCppCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderLlamaCppCheckbox $ClioProviderLlamaCppChecked
  ${NSD_OnClick} $ClioProviderLlamaCppCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_RECOMMEND $ClioProviderLlamaCppCheckbox 64u "${CLIO_WHY_LLAMACPP}" $ClioWhyLlamaCppLink
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundLlamaCpp $ClioProviderLlamaCppCheckbox
  ${NSD_CreateCheckbox} 34% 74u 31% 12u "vLLM"
  Pop $ClioProviderVllmCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderVllmCheckbox $ClioProviderVllmChecked
  ${NSD_OnClick} $ClioProviderVllmCheckbox ClioProvidersOnToggle

  ${NSD_CreateLabel} 34% 90u 31% 12u "Argonne ALCF"
  Pop $1
  SendMessage $1 ${WM_SETFONT} $ClioProvidersHeadingFont 0
  ; The four systems share one sign-in, so one mark beside the heading.
  !insertmacro CLIO_MARK_IF_FOUND_LABEL $ClioFoundArgonne $1
  ${NSD_CreateCheckbox} 34% 104u 15% 12u "Sophia"
  Pop $ClioProviderArgonneSophiaCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderArgonneSophiaCheckbox $ClioProviderArgonneSophiaChecked
  ${NSD_OnClick} $ClioProviderArgonneSophiaCheckbox ClioProvidersOnToggle
  ${NSD_CreateCheckbox} 50% 104u 15% 12u "Metis"
  Pop $ClioProviderArgonneMetisCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderArgonneMetisCheckbox $ClioProviderArgonneMetisChecked
  ${NSD_OnClick} $ClioProviderArgonneMetisCheckbox ClioProvidersOnToggle

  ${NSD_CreateCheckbox} 34% 118u 15% 12u "Minerva"
  Pop $ClioProviderArgonneMinervaCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderArgonneMinervaCheckbox $ClioProviderArgonneMinervaChecked
  ${NSD_OnClick} $ClioProviderArgonneMinervaCheckbox ClioProvidersOnToggle

  ${NSD_CreateCheckbox} 50% 118u 15% 12u "Tara"
  Pop $ClioProviderArgonneTaraCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderArgonneTaraCheckbox $ClioProviderArgonneTaraChecked
  ${NSD_OnClick} $ClioProviderArgonneTaraCheckbox ClioProvidersOnToggle

  ${NSD_CreateCheckbox} 68% 106u 32% 12u "AmSC MAG"
  Pop $ClioProviderAmscMagCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderAmscMagCheckbox $ClioProviderAmscMagChecked
  ${NSD_OnClick} $ClioProviderAmscMagCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundAmscMag $ClioProviderAmscMagCheckbox

  ${NSD_CreateLabel} 68% 0 32% 12u "Other clouds"
  Pop $1
  SendMessage $1 ${WM_SETFONT} $ClioProvidersHeadingFont 0
  ${NSD_CreateCheckbox} 68% 14u 32% 12u "Azure OpenAI"
  Pop $ClioProviderAzureOpenAICheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderAzureOpenAICheckbox $ClioProviderAzureOpenAIChecked
  ${NSD_OnClick} $ClioProviderAzureOpenAICheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundAzureOpenAI $ClioProviderAzureOpenAICheckbox
  ${NSD_CreateCheckbox} 68% 28u 32% 12u "Amazon Bedrock"
  Pop $ClioProviderBedrockCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderBedrockCheckbox $ClioProviderBedrockChecked
  ${NSD_OnClick} $ClioProviderBedrockCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundBedrock $ClioProviderBedrockCheckbox
  ${NSD_CreateCheckbox} 68% 42u 32% 12u "Google Vertex AI"
  Pop $ClioProviderVertexCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderVertexCheckbox $ClioProviderVertexChecked
  ${NSD_OnClick} $ClioProviderVertexCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundVertex $ClioProviderVertexCheckbox
  ${NSD_CreateCheckbox} 68% 56u 32% 12u "NVIDIA NIM"
  Pop $ClioProviderNvidiaNimCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderNvidiaNimCheckbox $ClioProviderNvidiaNimChecked
  ${NSD_OnClick} $ClioProviderNvidiaNimCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundNvidiaNim $ClioProviderNvidiaNimCheckbox
  ${NSD_CreateCheckbox} 68% 70u 32% 12u "OpenRouter"
  Pop $ClioProviderOpenRouterCheckbox
  !insertmacro CLIO_RESTORE_PROVIDER_CHECKBOX $ClioProviderOpenRouterCheckbox $ClioProviderOpenRouterChecked
  ${NSD_OnClick} $ClioProviderOpenRouterCheckbox ClioProvidersOnToggle
  !insertmacro CLIO_RECOMMEND $ClioProviderOpenRouterCheckbox 83u "${CLIO_WHY_OPENROUTER}" $ClioWhyOpenRouterLink
  !insertmacro CLIO_MARK_IF_FOUND $ClioFoundOpenRouter $ClioProviderOpenRouterCheckbox
  ; A native tooltip cannot bold a word, so the "free" that matters is
  ; spelled out in bold on the page, under the OpenRouter row, lined up with
  ; the recommendation row above it.
  StrCpy $R0 $ClioProviderOpenRouterCheckbox
  Call ClioControlRect
  System::Call '*(i 11, i 0, i 0, i 0) p .R8'
  System::Call 'user32::MapDialogRect(p $ClioProvidersDialog, p R8)'
  System::Call '*$R8(i .R9)'
  System::Free $R8
  IntOp $ClioRecX $R4 + $R9
  ${NSD_CreateLabel} $ClioRecX 93u 60u 10u "Many models "
  Pop $R0
  StrCpy $R1 0
  Call ClioFitToText
  ${NSD_CreateLabel} $R6 93u 30u 10u "free"
  Pop $R0
  SendMessage $R0 ${WM_SETFONT} $ClioProvidersHeadingFont 0
  StrCpy $R1 1
  Call ClioFitToText

  ; Shown by ClioProvidersPageLeave when Next is clicked with nothing checked.
  ${NSD_CreateLabel} 68% 120u 32% 20u "Choose at least one provider."
  Pop $ClioProvidersChooseHint
  SendMessage $ClioProvidersChooseHint ${WM_SETFONT} $ClioProvidersHeadingFont 0
  SetCtlColors $ClioProvidersChooseHint C42B1C transparent
  ShowWindow $ClioProvidersChooseHint ${SW_HIDE}

  nsDialogs::Show

  ; The page has closed (Next or Back): release what it created.
  System::Call 'user32::DestroyWindow(p $ClioProvidersTooltip)'
  System::Call 'gdi32::DeleteObject(p $ClioProvidersHeadingFont)'
  System::Call 'gdi32::DeleteObject(p $ClioProvidersLinkFont)'
  System::Call 'gdi32::DeleteObject(p $ClioProvidersStarFont)'
  System::Call 'gdi32::DeleteObject(p $ClioProvidersNoteFont)'
FunctionEnd

!macro CLIO_APPEND_PROVIDER _ID _CHECKBOX
  ${NSD_GetState} ${_CHECKBOX} $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $ClioProviderIds == ""
      StrCpy $ClioProviderIds "${_ID}"
    ${Else}
      StrCpy $ClioProviderIds "$ClioProviderIds,${_ID}"
    ${EndIf}
  ${EndIf}
!macroend

Function ClioProvidersPageLeave
  StrCpy $ClioProviderIds ""
  !insertmacro CLIO_APPEND_PROVIDER "copilot" $ClioProviderCopilotCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "codex" $ClioProviderCodexCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "claude_code" $ClioProviderClaudeCodeCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "openai" $ClioProviderOpenAICheckbox
  !insertmacro CLIO_APPEND_PROVIDER "anthropic" $ClioProviderAnthropicCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "gemini" $ClioProviderGeminiCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "vertex_ai" $ClioProviderVertexCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "lm_studio" $ClioProviderLMStudioCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "ollama" $ClioProviderOllamaCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "llama_cpp" $ClioProviderLlamaCppCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "vllm" $ClioProviderVllmCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "argonne_sophia" $ClioProviderArgonneSophiaCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "argonne_metis" $ClioProviderArgonneMetisCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "azure_openai" $ClioProviderAzureOpenAICheckbox
  !insertmacro CLIO_APPEND_PROVIDER "bedrock" $ClioProviderBedrockCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "nvidia_nim" $ClioProviderNvidiaNimCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "openrouter" $ClioProviderOpenRouterCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "argonne_minerva" $ClioProviderArgonneMinervaCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "argonne_tara" $ClioProviderArgonneTaraCheckbox
  !insertmacro CLIO_APPEND_PROVIDER "amsc_mag" $ClioProviderAmscMagCheckbox
  !insertmacro CLIO_REMEMBER_ALL_PROVIDERS

  ; With nothing chosen, say so beside the list and stay on the page.
  ${If} $ClioProviderIds == ""
    ShowWindow $ClioProvidersChooseHint ${SW_SHOW}
    Abort
  ${EndIf}
FunctionEnd

; One data choice on uninstall: Tauri's own confirm-page checkbox, which also
; clears its registry keys and app-data folders, worded to say what it deletes
; and explained beneath. Unchecked (the default) keeps settings and
; conversations for a later reinstall; an update never deletes them. The
; template defines un.ConfirmShow (which creates the checkbox) as this page's
; show function right before it inserts MUI_UNPAGE_CONFIRM; this wraps it.
!macroundef MUI_UNPAGE_CONFIRM
!macro MUI_UNPAGE_CONFIRM
  !verbose push
  !verbose ${MUI_VERBOSE}
  !insertmacro MUI_UNPAGE_INIT
  !ifndef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !error "Tauri's uninstall confirm page no longer adds its app-data checkbox; review un.ClioConfirmShow"
  !endif
  !define CLIO_TAURI_CONFIRM_SHOW "${MUI_PAGE_CUSTOMFUNCTION_SHOW}"
  !undef MUI_PAGE_CUSTOMFUNCTION_SHOW
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.ClioConfirmShow
  !insertmacro MUI_PAGEDECLARATION_CONFIRM
  !verbose pop
  Function un.ClioConfirmShow
    Call ${CLIO_TAURI_CONFIRM_SHOW}
    SendMessage $DeleteAppDataCheckbox ${WM_SETTEXT} 0 "STR:Also delete my settings and conversations"
    FindWindow $1 "#32770" "" $HWNDPARENT
    System::Call "user32::GetDpiForWindow(p r1) i .r2"
    System::Call '*(i 0, i 0, i 0, i 0) p .r8'
    System::Call 'user32::GetClientRect(p r1, p r8)'
    System::Call '*$8(i, i, i .r6)'
    System::Free $8
    IntOp $5 128 * $2
    IntOp $5 $5 / 96
    IntOp $7 90 * $2
    IntOp $7 $7 / 96
    System::Call 'user32::CreateWindowEx(i 0, w "STATIC", w "The CLIO program and its runtime are always removed.$\r$\n$\r$\nLeave the box unchecked to keep your settings and conversations (in $INSTDIR\data) for a later reinstall. Folders you opened as workspaces from elsewhere are never touched.", i 0x50000000, i 0, i r5, i r6, i r7, p r1, i 0, i 0, i 0) p .r3'
    SendMessage $HWNDPARENT ${WM_GETFONT} 0 0 $4
    SendMessage $3 ${WM_SETFONT} $4 1
  FunctionEnd
!macroend

; Report the stop helper's typed outcome. $0 is nsExec's status ("timeout",
; "error", or the exit code) and $1 its output, whose last line is the
; helper's own `result=...` reason.
!macro CLIO_REPORT_RUNTIME_STOP
  ${If} $0 == "timeout"
    DetailPrint "CLIO managed-runtime stop: result=timeout after 60 seconds"
  ${ElseIf} $0 == "error"
    DetailPrint "CLIO managed-runtime stop: result=helper_not_started"
  ${ElseIf} $0 != 0
    DetailPrint "CLIO managed-runtime stop: exit=$0 $1"
  ${Else}
    DetailPrint "CLIO managed-runtime stop: $1"
  ${EndIf}
!macroend

; Upgrade path. The stop helper is the NEW clio-desktop.exe, embedded in this
; installer and extracted to $PLUGINSDIR, never the installed one: an older
; installed binary (0.9.4.17 and earlier) does not know
; `--stop-managed-runtime`, treats it as an ordinary launch, and starts the
; full application, which nsExec then waits on forever. The helper
; (installer_runtime_stop.rs) stops only CLIO-managed processes
; (clio-desktop.exe, clio-agent.exe, python.exe, and the clio-core daemon under
; any name in clio-core-daemon-executables.txt, since the runtime being
; replaced may predate a rename) whose executable lives under $INSTDIR, asks a
; managed daemon to stop cleanly, then terminates what remains and waits on each handle within its
; own bounded budget. nsExec's /TIMEOUT bounds the whole step as well. A
; failure is reported with its typed reason and is not fatal: the retrying
; directory swap in `runtime_pack.rs` / `installer_dir_swap.rs` is the
; correctness backstop for anything that outlives the sweep. A fresh install
; has nothing to stop. `--keep-agent-services` spares processes running from
; the agent home under $INSTDIR\data: an update keeps the person's relay
; servers and tunnels open, as a restart does. The uninstall path below omits it.
!macro CLIO_STOP_MANAGED_RUNTIME
  ${If} ${FileExists} "$INSTDIR\clio-desktop.exe"
    DetailPrint "Stopping CLIO's managed runtime..."
    InitPluginsDir
    File "/oname=$PLUGINSDIR\clio-runtime-stop.exe" "${MAINBINARYSRCPATH}"
    nsExec::ExecToStack /TIMEOUT=60000 '"$PLUGINSDIR\clio-runtime-stop.exe" --stop-managed-runtime "$INSTDIR" --keep-agent-services'
    Pop $0
    Pop $1
    !insertmacro CLIO_REPORT_RUNTIME_STOP
    Delete "$PLUGINSDIR\clio-runtime-stop.exe"
  ${EndIf}
!macroend

; A File inside a section counts toward the folder page's "Space required";
; inside a function it does not. The helper copy goes to $PLUGINSDIR, not the
; install folder, so it runs from a function. MAINBINARYSRCPATH is defined only
; after the template includes this file, so MUI_PAGE_WELCOME (above) declares
; the function once the template has defined it.
!macro CLIO_STOP_MANAGED_RUNTIME_FUNCTION
  Function ClioStopManagedRuntime
    !insertmacro CLIO_STOP_MANAGED_RUNTIME
  FunctionEnd
!macroend

; Uninstall path. The uninstaller was written by the same installer run as
; $INSTDIR\clio-desktop.exe, so that binary is exactly the version that knows
; this flag; no copy is embedded in the uninstaller.
!macro CLIO_STOP_MANAGED_RUNTIME_FOR_UNINSTALL
  ${If} ${FileExists} "$INSTDIR\clio-desktop.exe"
    DetailPrint "Stopping CLIO's managed runtime..."
    nsExec::ExecToStack /TIMEOUT=60000 '"$INSTDIR\clio-desktop.exe" --stop-managed-runtime "$INSTDIR"'
    Pop $0
    Pop $1
    !insertmacro CLIO_REPORT_RUNTIME_STOP
  ${EndIf}
!macroend

; Generated infrastructure is not user-authored session data. Remove it on
; every uninstall even when the user keeps settings and workspaces. This also
; sweeps the two historical layouts used by 0.9.4.x so a one-gigabyte CTE arena
; or an old unpacked runtime cannot survive unnoticed on C:.
!macro CLIO_REMOVE_MANAGED_STORAGE
  ; The native helper renames the runtime, caches and CTE store (with
  ; " --include-user-data" in $ClioRemoveFlags, the whole data folder) to
  ; short ~rmN folders and leaves a hidden background process to delete them,
  ; so the uninstaller no longer waits on tens of thousands of files. The
  ; RMDir calls below remain as idempotent fallback/sweeps for historical
  ; layouts and are instant once the trees have moved.
  DetailPrint "Removing the CLIO runtime and generated service data..."
  nsExec::ExecToStack '"$INSTDIR\clio-desktop.exe" --remove-managed-storage$ClioRemoveFlags'
  Pop $0
  Pop $1
  RMDir /r "$INSTDIR\gact-runtime"
  RMDir /r "$INSTDIR\data\bundled-runtime"
  RMDir /r "$INSTDIR\data\bundled-runtime.installing"
  RMDir /r "$INSTDIR\data\bundled-runtime.previous"
  RMDir /r "$INSTDIR\data\clio-user\data\cte"
  RMDir /r "$INSTDIR\data\clio-user\cache"
  RMDir /r "$INSTDIR\data\clio-agent\data\cte"
  RMDir /r "$INSTDIR\data\clio-agent\cache"
  RMDir /r "$INSTDIR\data\huggingface"
  Delete "$INSTDIR\data\runtime-install.log"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\bundled-runtime"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\bundled-runtime.installing"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\bundled-runtime.previous"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\clio-user\data\cte"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\clio-user\cache"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\clio-agent\data\cte"
  RMDir /r "$LOCALAPPDATA\${BUNDLEID}\clio-agent\cache"
  RMDir /r "$LOCALAPPDATA\${PRODUCTNAME}\gact-runtime"
  ; Pre-0.9.4 developer/preview builds used these fixed machine-local
  ; directories outside the product identifier. They contain only generated
  ; CTE/runtime state, never sessions or user-authored workspace data.
  RMDir /r "$LOCALAPPDATA\clio-agent-r15-cte"
  RMDir /r "$LOCALAPPDATA\clio-agent-r15-platform"
  RMDir /r "$LOCALAPPDATA\clio-agent-r15-runtime"
!macroend

; Every write to installer-options.json goes through this one macro so its
; shape (schema/llama_cpp/provider_ids/installed_at) is defined here; callers
; set $ClioLlamaCppStatus first. Uses
; ${BUNDLEID} — the identifier Tauri actually built this installer with —
; rather than a literal, so a brand overlay with a different identifier (see
; tauri.conf.json's own `identifier`) still writes into the folder the running
; app actually reads from.
!macro CLIO_WRITE_INSTALLER_OPTIONS
  CreateDirectory "$LOCALAPPDATA\${BUNDLEID}"
  FileOpen $2 "$LOCALAPPDATA\${BUNDLEID}\installer-options.json" w
  FileWrite $2 '{$\"schema$\":6,$\"llama_cpp$\":$\"'
  FileWrite $2 $ClioLlamaCppStatus
  FileWrite $2 '$\",$\"provider_ids$\":$\"'
  FileWrite $2 $ClioProviderIds
  FileWrite $2 '$\",$\"installed_at$\":$\"'
  FileWrite $2 $ClioInstalledAt
  FileWrite $2 '$\"}'
  FileClose $2
!macroend

!macro NSIS_HOOK_PREINSTALL
  Call ClioStopManagedRuntime
  ; "Space required" on the folder page is this section's size. The section
  ; holds only the desktop and the runtime manifest; the runtime itself is
  ; unpacked and prepared into $INSTDIR after copying. Count that too, so the
  ; page shows what the folder will hold and refuses a drive without the room.
  !define /math CLIO_PREPARED_EXTRA_KB ${CLIO_PREPARED_INSTALL_KB} - ${ESTIMATEDSIZE}
  AddSize ${CLIO_PREPARED_EXTRA_KB}
  ; Bundled resources contain a directory tree that the generated NSIS file
  ; manifest does not reliably remove. Clear only that owned subtree before an
  ; upgrade so stale Python packages cannot survive into the new runtime.
  RMDir /r "$INSTDIR\gact-runtime"
  ; Sweep generated storage left by the old fixed-name preview installer even
  ; on a fresh install. This keeps a D: installation from retaining a second
  ; C:-resident CTE/runtime copy.
  RMDir /r "$LOCALAPPDATA\clio-agent-r15-cte"
  RMDir /r "$LOCALAPPDATA\clio-agent-r15-platform"
  RMDir /r "$LOCALAPPDATA\clio-agent-r15-runtime"

  ; A silent update/passive run preserves the previous choice and does not
  ; repeat setup work — the Providers page already Aborted for that case, so
  ; its choice variables stay empty and nothing is written here.
  ${If} $PassiveMode <> 1
  ${AndIf} $UpdateMode <> 1
    ; A plain silent (but not passive/update) fresh install skips ALL wizard
    ; pages, including ours, so the Leave function never ran and nobody was
    ; asked: llama.cpp stays not_requested and $ClioProviderIds stays ""
    ; ("no installer preference"). The web layer reads an empty/absent
    ; provider selection as "leave visibility untouched" (every provider
    ; visible) rather than silently guessing codex+openai.
    ;
    ; The llama.cpp box on the Providers page is the one llama.cpp choice:
    ; ticking it shows the provider and asks CLIO to prepare its runtime.
    ${If} $ClioProviderLlamaCppChecked == "1"
      StrCpy $ClioLlamaCppStatus "requested"
    ${Else}
      StrCpy $ClioLlamaCppStatus "not_requested"
    ${EndIf}
    ; One timestamp per real install/reinstall, written with the choices,
    ; so the web layer can tell "a new install happened" from "the same
    ; install's options file was rewritten" and apply provider visibility
    ; exactly once per install. $R0-$R6 are saved/restored around GetTime:
    ; this macro is inserted into Tauri's generated install Section, whose
    ; surrounding template code is outside our control and may hold its own
    ; state in those registers across this point.
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    Push $R5
    Push $R6
    ${GetTime} "" "L" $R0 $R1 $R2 $R3 $R4 $R5 $R6
    StrCpy $ClioInstalledAt "$R2$R1$R0$R4$R5$R6"
    Pop $R6
    Pop $R5
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
    !insertmacro CLIO_WRITE_INSTALLER_OPTIONS
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; The runtime is shipped as one zstd archive so NSIS does not spend minutes
  ; processing tens of thousands of Python files. Expand it here, invisibly,
  ; before the user can launch CLIO. The executable installs it below $INSTDIR
  ; so a D: selection includes the runtime, CTE, workspace, and model cache.
  DetailPrint "Preparing the CLIO runtime..."
  ; Stream verified setup stages instead of hiding all work behind one line.
  ; The chosen providers go along so the support each needs (Copilot, Claude
  ; Code, the ALCF sign-in) is installed now and works on first launch.
  nsExec::ExecToLog '"$INSTDIR\clio-desktop.exe" --prepare-runtime --provider-ids "$ClioProviderIds"'
  Pop $0
  ${If} $0 != 0
    StrCpy $1 ""
    ${If} ${FileExists} "$INSTDIR\data\runtime-install-error.log"
      FileOpen $3 "$INSTDIR\data\runtime-install-error.log" r
      clio_runtime_error_read:
        ClearErrors
        FileRead $3 $4
        IfErrors clio_runtime_error_read_done
        StrCpy $1 "$1$4"
        StrLen $5 $1
        ${If} $5 < 3000
          Goto clio_runtime_error_read
        ${EndIf}
      clio_runtime_error_read_done:
      FileClose $3
    ${EndIf}
    ; A helper that dies before reporting (killed, crashed) leaves $1 empty;
    ; never show the user a blank reason.
    ${If} $1 == ""
      StrCpy $1 "The runtime helper stopped with exit code $0. See the installation details above for its output."
    ${EndIf}
    ; $1 is the saved real error; stdout/stderr also remain in the install log.
    ; The helper also records the brand's new-issue URL next to that log so
    ; the user can report the failure with the log attached.
    StrCpy $2 ""
    ${If} ${FileExists} "$INSTDIR\data\runtime-install-issue-url.txt"
      FileOpen $3 "$INSTDIR\data\runtime-install-issue-url.txt" r
      FileRead $3 $2
      FileClose $3
    ${EndIf}
    ${If} $2 == ""
      MessageBox MB_ICONSTOP|MB_OK "CLIO could not install its bundled runtime:$\r$\n$\r$\n$1$\r$\n$\r$\nThe installation will stop so the application is not left partially configured." /SD IDOK
    ${Else}
      MessageBox MB_ICONSTOP|MB_YESNO "CLIO could not install its bundled runtime:$\r$\n$\r$\n$1$\r$\n$\r$\nThe installation will stop so the application is not left partially configured.$\r$\n$\r$\nPlease report this with the log file attached. Open the issue page and the log folder now?" /SD IDNO IDNO clio_runtime_report_done
      ExecShell "open" "$2"
      ExecShell "open" "$INSTDIR\data"
      clio_runtime_report_done:
    ${EndIf}
    Abort
  ${EndIf}
  DetailPrint "CLIO runtime installed."
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CLIO_STOP_MANAGED_RUNTIME_FOR_UNINSTALL
  StrCpy $ClioRemoveFlags ""
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    StrCpy $ClioRemoveFlags " --include-user-data"
  ${EndIf}
  !insertmacro CLIO_REMOVE_MANAGED_STORAGE
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Keep this as a final idempotent sweep in case Windows released a loaded
  ; runtime file only after the generated uninstall section ran.
  !insertmacro CLIO_REMOVE_MANAGED_STORAGE
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RMDir /r "$INSTDIR\data"
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
    RMDir /r "$APPDATA\${BUNDLEID}"
  ${EndIf}
  RMDir "$INSTDIR"
!macroend
