; ---------------------------------------------------------------------------
; Providers this computer already has, for the "Model providers" page
; (ClioProvidersPage in installer-hooks.nsh, which !includes this file).
;
; Every check is a local, cheap fact: an environment variable, a file, or a
; program on PATH. Nothing here opens a network connection or starts a process.
; Each fact is the one CLIO's backend (clio-agent) uses for that provider:
;
;   copilot      GH_TOKEN, GITHUB_TOKEN or COPILOT_GITHUB_TOKEN; a GitHub
;                Copilot CLI sign-in (~\.copilot\config.json); a GitHub CLI
;                sign-in (hosts.yml). CLIO still asks once to sign in with
;                GitHub, since it never reuses this computer's own login.
;   codex        auth.json under CODEX_HOME or ~\.codex holding a ChatGPT
;                sign-in (tokens.access_token and tokens.account_id), as
;                providers/codex/credentials.py reads it.
;   claude_code  Claude Code's own .credentials.json, under CLAUDE_CONFIG_DIR
;                or ~\.claude.
;   API keys     the catalog's key variables: OPENAI_API_KEY, ANTHROPIC_API_KEY,
;                GOOGLE_API_KEY, AZURE_API_KEY, NVIDIA_NIM_API_KEY,
;                OPENROUTER_API_KEY, AMSC_TOKEN.
;   vertex_ai    Google Application Default Credentials, as
;                providers/host_credentials.py looks for them.
;   bedrock      the offline part of the AWS credential chain: key or container
;                variables, a credentials file with a key, or a config profile
;                naming a credential source.
;   argonne_*    the ALCF inference token all four Argonne systems share
;                (providers/argonne_auth.py).
;   local        the backend only probes a running server, which needs the
;                network, so look for the installed program instead: Ollama,
;                LM Studio, and llama.cpp's llama-server. vLLM has no Windows
;                install to find.
;
; The page ticks a found provider only the first time it is shown, and marks
; it "found"; every box stays changeable, and Back/Next keep the person's own
; choices. With nothing found, nothing is ticked.
; ---------------------------------------------------------------------------

Var ClioProvidersDetected
Var ClioFoundAny
Var ClioFoundCopilot
Var ClioFoundCodex
Var ClioFoundClaudeCode
Var ClioFoundOpenAI
Var ClioFoundAnthropic
Var ClioFoundGemini
Var ClioFoundVertex
Var ClioFoundLMStudio
Var ClioFoundOllama
Var ClioFoundLlamaCpp
Var ClioFoundArgonne
Var ClioFoundAzureOpenAI
Var ClioFoundBedrock
Var ClioFoundNvidiaNim
Var ClioFoundOpenRouter
Var ClioFoundAmscMag
; The font of the "found" marks, made and freed by ClioProvidersPage.
Var ClioProvidersNoteFont

; In: $R1 file, $R2 text. Out: $R0 "1" when the file contains the text.
; Clobbers $R3-$R5. Lines longer than NSIS_MAX_STRLEN are read in pieces;
; every text searched for here starts its own line, so a piece never splits it.
Function ClioFileContains
  StrCpy $R0 0
  ClearErrors
  FileOpen $R3 $R1 r
  ${If} ${Errors}
    Return
  ${EndIf}
  ${Do}
    ClearErrors
    FileRead $R3 $R4
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    System::Call 'shlwapi::StrStrW(w R4, w R2) p .R5'
    ${If} $R5 != 0
      StrCpy $R0 1
      ${Break}
    ${EndIf}
  ${Loop}
  FileClose $R3
FunctionEnd

; In: $R1 program file name. Out: $R0 "1" when it is in a PATH folder.
; Clobbers $R3-$R6. PATH is read whole, past NSIS's string limit.
Function ClioOnPath
  StrCpy $R0 0
  System::Call 'kernel32::GetEnvironmentVariableW(w "PATH", p 0, i 0) i .R3'
  ${If} $R3 > 0
    IntOp $R4 $R3 * 2
    System::Alloc $R4
    Pop $R5
    System::Call 'kernel32::GetEnvironmentVariableW(w "PATH", p R5, i R3)'
    System::Call 'kernel32::SearchPathW(p R5, w R1, p 0, i ${NSIS_MAX_STRLEN}, w .R4, p 0) i .R6'
    System::Free $R5
    ${If} $R6 > 0
      StrCpy $R0 1
    ${EndIf}
  ${EndIf}
FunctionEnd

!macro CLIO_FOUND_IF_ENV _FLAG _NAME
  ReadEnvStr $R0 "${_NAME}"
  ${If} $R0 != ""
    StrCpy ${_FLAG} 1
  ${EndIf}
!macroend

!macro CLIO_FOUND_IF_FILE _FLAG _PATH
  ${If} ${FileExists} "${_PATH}"
    StrCpy ${_FLAG} 1
  ${EndIf}
!macroend

!macro CLIO_FOUND_IF_FILE_HAS _FLAG _PATH _TEXT
  StrCpy $R1 "${_PATH}"
  StrCpy $R2 `${_TEXT}`
  Call ClioFileContains
  ${If} $R0 == 1
    StrCpy ${_FLAG} 1
  ${EndIf}
!macroend

!macro CLIO_FOUND_IF_ON_PATH _FLAG _PROGRAM
  StrCpy $R1 "${_PROGRAM}"
  Call ClioOnPath
  ${If} $R0 == 1
    StrCpy ${_FLAG} 1
  ${EndIf}
!macroend

; Tick a found provider the first time the page is shown. A remembered state
; ("0" or "1") means the person has already been here, so it is kept.
!macro CLIO_TICK_IF_FOUND _FOUND _REMEMBERED
  ${If} ${_FOUND} == 1
    StrCpy $ClioFoundAny 1
    ${If} ${_REMEMBERED} == ""
      StrCpy ${_REMEMBERED} "1"
    ${EndIf}
  ${EndIf}
!macroend

; The home folders are read from the environment, as the backend reads them,
; so the facts belong to the person running setup. Clobbers $2-$6, $R0-$R6.
Function ClioDetectProviders
  ReadEnvStr $2 USERPROFILE
  ReadEnvStr $3 APPDATA
  ReadEnvStr $4 LOCALAPPDATA

  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundCopilot GH_TOKEN
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundCopilot GITHUB_TOKEN
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundCopilot COPILOT_GITHUB_TOKEN
  ${If} $2 != ""
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundCopilot "$2\.copilot\config.json" `"login":`
  ${EndIf}
  ReadEnvStr $5 GH_CONFIG_DIR
  ${If} $5 == ""
  ${AndIf} $3 != ""
    StrCpy $5 "$3\GitHub CLI"
  ${EndIf}
  ${If} $5 != ""
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundCopilot "$5\hosts.yml" "user: "
  ${EndIf}

  ReadEnvStr $5 CODEX_HOME
  ${If} $5 == ""
  ${AndIf} $2 != ""
    StrCpy $5 "$2\.codex"
  ${EndIf}
  ${If} $5 != ""
    StrCpy $6 0
    !insertmacro CLIO_FOUND_IF_FILE_HAS $6 "$5\auth.json" `"access_token": "`
    ${If} $6 == 1
      !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundCodex "$5\auth.json" `"account_id": "`
    ${EndIf}
  ${EndIf}

  ReadEnvStr $5 CLAUDE_CONFIG_DIR
  ${If} $5 == ""
  ${AndIf} $2 != ""
    StrCpy $5 "$2\.claude"
  ${EndIf}
  ${If} $5 != ""
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundClaudeCode "$5\.credentials.json"
  ${EndIf}

  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundOpenAI OPENAI_API_KEY
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundAnthropic ANTHROPIC_API_KEY
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundGemini GOOGLE_API_KEY
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundAzureOpenAI AZURE_API_KEY
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundNvidiaNim NVIDIA_NIM_API_KEY
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundOpenRouter OPENROUTER_API_KEY
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundAmscMag AMSC_TOKEN

  ReadEnvStr $5 GOOGLE_APPLICATION_CREDENTIALS
  ${If} $5 != ""
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundVertex "$5"
  ${Else}
    ReadEnvStr $5 CLOUDSDK_CONFIG
    ${If} $5 == ""
    ${AndIf} $3 != ""
      StrCpy $5 "$3\gcloud"
    ${EndIf}
    ${If} $5 != ""
      !insertmacro CLIO_FOUND_IF_FILE $ClioFoundVertex "$5\application_default_credentials.json"
    ${EndIf}
  ${EndIf}

  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundBedrock AWS_ACCESS_KEY_ID
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundBedrock AWS_CONTAINER_CREDENTIALS_RELATIVE_URI
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundBedrock AWS_CONTAINER_CREDENTIALS_FULL_URI
  ReadEnvStr $5 AWS_SHARED_CREDENTIALS_FILE
  ${If} $5 == ""
  ${AndIf} $2 != ""
    StrCpy $5 "$2\.aws\credentials"
  ${EndIf}
  ${If} $5 != ""
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundBedrock "$5" "aws_access_key_id"
  ${EndIf}
  ReadEnvStr $5 AWS_CONFIG_FILE
  ${If} $5 == ""
  ${AndIf} $2 != ""
    StrCpy $5 "$2\.aws\config"
  ${EndIf}
  ${If} $5 != ""
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundBedrock "$5" "aws_access_key_id"
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundBedrock "$5" "role_arn"
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundBedrock "$5" "credential_process"
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundBedrock "$5" "sso_"
    !insertmacro CLIO_FOUND_IF_FILE_HAS $ClioFoundBedrock "$5" "web_identity_token_file"
  ${EndIf}

  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundArgonne CLIO_ARGONNE_TOKEN
  !insertmacro CLIO_FOUND_IF_ENV $ClioFoundArgonne ALCF_INFERENCE_TOKEN
  ${If} $2 != ""
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundArgonne "$2\.globus\app\58fdd3bc-e1c3-4ce5-80ea-8d6b87cfb944\alcf_agentics_workflow\tokens.json"
  ${EndIf}
  ${If} $4 != ""
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundArgonne "$4\globus\app\58fdd3bc-e1c3-4ce5-80ea-8d6b87cfb944\alcf_agentics_workflow\tokens.json"
  ${EndIf}

  !insertmacro CLIO_FOUND_IF_ON_PATH $ClioFoundOllama "ollama.exe"
  ${If} $4 != ""
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundOllama "$4\Programs\Ollama\ollama.exe"
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundLMStudio "$4\Programs\LM Studio\*.exe"
  ${EndIf}
  ${If} $2 != ""
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundLMStudio "$2\.lmstudio\*.*"
    !insertmacro CLIO_FOUND_IF_FILE $ClioFoundLMStudio "$2\.cache\lm-studio\*.*"
  ${EndIf}
  !insertmacro CLIO_FOUND_IF_ON_PATH $ClioFoundLMStudio "lms.exe"
  !insertmacro CLIO_FOUND_IF_ON_PATH $ClioFoundLlamaCpp "llama-server.exe"

  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundCopilot $ClioProviderCopilotChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundCodex $ClioProviderCodexChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundClaudeCode $ClioProviderClaudeCodeChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundOpenAI $ClioProviderOpenAIChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundAnthropic $ClioProviderAnthropicChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundGemini $ClioProviderGeminiChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundVertex $ClioProviderVertexChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundLMStudio $ClioProviderLMStudioChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundOllama $ClioProviderOllamaChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundLlamaCpp $ClioProviderLlamaCppChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundArgonne $ClioProviderArgonneSophiaChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundArgonne $ClioProviderArgonneMetisChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundArgonne $ClioProviderArgonneMinervaChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundArgonne $ClioProviderArgonneTaraChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundAzureOpenAI $ClioProviderAzureOpenAIChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundBedrock $ClioProviderBedrockChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundNvidiaNim $ClioProviderNvidiaNimChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundOpenRouter $ClioProviderOpenRouterChecked
  !insertmacro CLIO_TICK_IF_FOUND $ClioFoundAmscMag $ClioProviderAmscMagChecked
FunctionEnd

; Mark a provider the page found with "found" right after its control's text.
; The control is fitted to its text so the mark sits beside it, centred on the
; same line. In: $R0 checkbox or label, $R2 dialog units before its text (the
; check box and its gap; 0 for a label). Clobbers $R0-$R9.
Function ClioMarkFound
  ; 3u separates the mark from the text.
  System::Call '*(i R2, i 0, i 3, i 0) p .R8'
  System::Call 'user32::MapDialogRect(p $ClioProvidersDialog, p R8)'
  System::Call '*$R8(i .R1, i, i .R2)'
  System::Free $R8
  StrCpy $ClioRecGap $R2
  Call ClioFitToText
  IntOp $ClioRecX $R6 + $ClioRecGap
  ; SS_CENTERIMAGE centres the single line vertically, as a checkbox does.
  nsDialogs::CreateControl ${__NSD_Label_CLASS} ${__NSD_Label_STYLE}|0x200 ${__NSD_Label_EXSTYLE} $ClioRecX $ClioFitTop 40u $ClioFitHeight "found"
  Pop $R0
  SendMessage $R0 ${WM_SETFONT} $ClioProvidersNoteFont 1
  SetCtlColors $R0 1E6B2E transparent
  StrCpy $R1 1
  Call ClioFitToText
FunctionEnd

!macro CLIO_MARK_IF_FOUND _FOUND _CHECKBOX
  ${If} ${_FOUND} == 1
    StrCpy $R0 ${_CHECKBOX}
    StrCpy $R2 12
    Call ClioMarkFound
  ${EndIf}
!macroend

!macro CLIO_MARK_IF_FOUND_LABEL _FOUND _LABEL
  ${If} ${_FOUND} == 1
    StrCpy $R0 ${_LABEL}
    StrCpy $R2 0
    Call ClioMarkFound
  ${EndIf}
!macroend