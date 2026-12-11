; Windows long-path check on the install-folder page.
;
; CLIO keeps its home under the folder the person picks on that page, at
; $INSTDIR\data\clio-agent ($INSTDIR\data\clio-user for a legacy layout), as
; sidecar_setup.rs's prepare_managed_storage_root and desktop_user_dir place
; it, unless CLIO_AGENT_HOME or CLIO_USER_DIR is set. (The per-user app-data
; fallback applies only when $INSTDIR cannot be written, and then the install
; fails anyway.) The deepest files sit about 177 characters below the home
; (local services under data\services and the document runtime's pnpm store),
; and the bundled runtime nests deep under $INSTDIR, so while Windows long
; paths are off a longer root breaks part-way through the install or a later
; turn.
;
; The limits, the folders they apply to and the wording match clio-agent's
; install/install.ps1 (Get-ClioLongPathOverflows); keep the two in step.
;
; Only when long paths are off and a folder passes its limit does the page
; explain and offer the Windows administrator prompt that turns long paths on:
; one registry value, written by Microsoft's reg.exe, is the only elevated
; step. The value is read again afterwards. If the person says no, or the
; prompt is declined or cannot open, the page refuses to leave. Nothing has
; been installed yet, so they can choose a shorter folder, or click Install to be
; asked again. Silent installs and updates never show this page; the
; backend's launch-time check remains their backstop.

!define CLIO_FILESYSTEM_KEY "SYSTEM\CurrentControlSet\Control\FileSystem"

; Longest full path, in characters, each CLIO folder may have while Windows
; long paths are off. Same figures as install.ps1; change them together.
!define CLIO_HOME_MAX_WITHOUT_LONG_PATHS 78
!define CLIO_CACHE_MAX_WITHOUT_LONG_PATHS 85
!define CLIO_DATA_MAX_WITHOUT_LONG_PATHS 82
!define CLIO_INSTALL_MAX_WITHOUT_LONG_PATHS 90

; The first folder that passes its limit: its description, full path, length,
; limit, and the environment variable that chose it ("" when it follows the
; install folder on this page).
Var ClioLongPathName
Var ClioLongPathPath
Var ClioLongPathLength
Var ClioLongPathMax
Var ClioLongPathVariable
Var ClioLongPathReason

; Wire ClioDirectoryPageLeave into the install-folder page. Tauri's template
; !includes the hooks after MUI2.nsh and declares that page with a plain
; `!insertmacro MUI_PAGE_DIRECTORY` and no leave callback of its own, so
; this wrapper adds one around MUI2's own declaration (the body below is
; MUI2's MUI_PAGE_DIRECTORY verbatim). Its show callback names the button
; that starts the install.
!macroundef MUI_PAGE_DIRECTORY
!macro MUI_PAGE_DIRECTORY
  !ifdef MUI_PAGE_CUSTOMFUNCTION_LEAVE
    !error "Tauri's installer template now gives the install-folder page its own leave callback: call ClioDirectoryPageLeave from it instead of wrapping MUI_PAGE_DIRECTORY."
  !endif
  !ifdef MUI_PAGE_CUSTOMFUNCTION_SHOW
    !error "Tauri's installer template now gives the install-folder page its own show callback: call ClioDirectoryPageShow from it instead of wrapping MUI_PAGE_DIRECTORY."
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE ClioDirectoryPageLeave
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW ClioDirectoryPageShow

  !verbose push
  !verbose ${MUI_VERBOSE}

  !insertmacro MUI_PAGE_INIT
  !insertmacro MUI_PAGEDECLARATION_DIRECTORY

  !verbose pop
!macroend

; This page starts the install. NSIS words its button and text from the page
; declared next, which is Tauri's Start Menu page; that page is always skipped
; (no start menu folder is configured), so NSIS would say "Next" here. Use
; NSIS's own Install wording instead ($_CLICK inside $(^DirText) is read-only,
; so the sentence is written out with $(^ClickInstall) in its place).
Function ClioDirectoryPageShow
  FindWindow $1 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $1 1006
  SendMessage $1 ${WM_SETTEXT} 0 "STR:Setup will install $(^NameDA) in the following folder. To install in a different folder, click Browse and select another folder. $(^ClickInstall)"
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^InstallBtn)"
FunctionEnd

; $0 = 1 when Windows long paths are on, otherwise 0. HKLM\SYSTEM is shared
; between the 32- and 64-bit registry views.
Function ClioLongPathsEnabled
  ClearErrors
  ReadRegDWORD $0 HKLM "${CLIO_FILESYSTEM_KEY}" "LongPathsEnabled"
  ${If} ${Errors}
  ${OrIf} $0 != 1
    StrCpy $0 0
  ${EndIf}
FunctionEnd

; $0 -> its full path without a trailing backslash, as install.ps1's
; [IO.Path]::GetFullPath(...).TrimEnd('\') gives it. Clobbers $1, $2.
Function ClioFullPath
  System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r1, p 0) i .r2'
  ${If} $2 > 0
  ${AndIf} $2 < ${NSIS_MAX_STRLEN}
    StrCpy $0 $1
  ${EndIf}
  ${Do}
    StrCpy $1 $0 1 -1
    ${If} $1 != "\"
      ${ExitDo}
    ${EndIf}
    StrCpy $0 $0 -1
  ${Loop}
FunctionEnd

; Record PATH as the overflow when it is set, nothing earlier overflowed, and
; its full path is longer than MAX.
!macro CLIO_CHECK_LONG_PATH_ROOT NAME PATH MAX VARIABLE
  StrCpy $0 "${PATH}"
  ${If} $ClioLongPathName == ""
  ${AndIf} $0 != ""
    Call ClioFullPath
    StrLen $1 $0
    ${If} $1 > ${MAX}
      StrCpy $ClioLongPathName "${NAME}"
      StrCpy $ClioLongPathPath $0
      StrCpy $ClioLongPathLength $1
      StrCpy $ClioLongPathMax ${MAX}
      StrCpy $ClioLongPathVariable "${VARIABLE}"
    ${EndIf}
  ${EndIf}
!macroend

; Find the first CLIO folder this install would use that passes its limit.
; $ClioLongPathName stays "" when every folder fits.
Function ClioFindLongPathOverflow
  StrCpy $ClioLongPathName ""

  ReadEnvStr $3 CLIO_AGENT_HOME
  StrCpy $4 "CLIO_AGENT_HOME"
  ${If} $3 == ""
    ReadEnvStr $3 CLIO_USER_DIR
    StrCpy $4 "CLIO_USER_DIR"
  ${EndIf}
  ${If} $3 == ""
    StrCpy $3 "$INSTDIR\data\clio-agent"
    ${If} ${FileExists} "$INSTDIR\data\clio-user\*.*"
      StrCpy $3 "$INSTDIR\data\clio-user"
    ${EndIf}
    StrCpy $4 ""
  ${EndIf}
  !insertmacro CLIO_CHECK_LONG_PATH_ROOT "the CLIO home" $3 ${CLIO_HOME_MAX_WITHOUT_LONG_PATHS} $4

  ReadEnvStr $3 CLIO_AGENT_CACHE_DIR
  !insertmacro CLIO_CHECK_LONG_PATH_ROOT "the CLIO cache folder" $3 ${CLIO_CACHE_MAX_WITHOUT_LONG_PATHS} CLIO_AGENT_CACHE_DIR
  ReadEnvStr $3 CLIO_AGENT_DATA_DIR
  !insertmacro CLIO_CHECK_LONG_PATH_ROOT "the CLIO data folder" $3 ${CLIO_DATA_MAX_WITHOUT_LONG_PATHS} CLIO_AGENT_DATA_DIR
  !insertmacro CLIO_CHECK_LONG_PATH_ROOT "the CLIO install folder" $INSTDIR ${CLIO_INSTALL_MAX_WITHOUT_LONG_PATHS} ""
FunctionEnd

; Open the Windows administrator prompt that sets LongPathsEnabled to 1 and
; wait for it. On failure, $ClioLongPathReason says why in plain words.
Function ClioTurnOnLongPaths
  StrCpy $ClioLongPathReason ""
  StrCpy $1 'add "HKLM\${CLIO_FILESYSTEM_KEY}" /v LongPathsEnabled /t REG_DWORD /d 1 /f /reg:64'
  ; SHELLEXECUTEINFOW: SEE_MASK_NOCLOSEPROCESS, verb runas, hidden window.
  System::Call '*(&l4, i 0x40, p $HWNDPARENT, w "runas", w "$SYSDIR\reg.exe", w r1, p 0, i 0, p 0, p 0, p 0, p 0, i 0, p 0, p 0) p .r2'
  System::Call 'shell32::ShellExecuteExW(p r2) i .r3 ?e'
  Pop $4
  ${If} $3 == 0
    ${If} $4 == 1223
      StrCpy $ClioLongPathReason "the administrator prompt was declined"
    ${Else}
      StrCpy $ClioLongPathReason "the administrator prompt could not open, Windows error $4"
    ${EndIf}
  ${Else}
    System::Call '*$2(i, i, p, p, p, p, p, i, p, p, p, p, i, p, p .r5)'
    ${If} $5 != 0
      System::Call 'kernel32::WaitForSingleObject(p r5, i 60000)'
      System::Call 'kernel32::CloseHandle(p r5)'
    ${EndIf}
  ${EndIf}
  System::Free $2
FunctionEnd

Function ClioDirectoryPageLeave
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5

  Call ClioLongPathsEnabled
  ${If} $0 == 1
    Goto clio_long_paths_done
  ${EndIf}
  Call ClioFindLongPathOverflow
  ${If} $ClioLongPathName == ""
    Goto clio_long_paths_done
  ${EndIf}

  MessageBox MB_YESNO|MB_ICONEXCLAMATION "This folder is too deep for CLIO while Windows long path support is off.$\r$\n$\r$\nIn it, $ClioLongPathName $ClioLongPathPath would be $ClioLongPathLength characters (limit $ClioLongPathMax), and CLIO's files there would pass Windows' 260-character limit.$\r$\n$\r$\nTurn on long path support now? Windows will ask for administrator permission to change this one setting.$\r$\n$\r$\nChoose No to pick a shorter folder instead." /SD IDNO IDYES clio_long_paths_ask_windows
  StrCpy $ClioLongPathReason "you chose not to turn them on"
  Goto clio_long_paths_blocked

  clio_long_paths_ask_windows:
  Call ClioTurnOnLongPaths
  Call ClioLongPathsEnabled
  ${If} $0 == 1
    Goto clio_long_paths_done
  ${EndIf}
  ${If} $ClioLongPathReason == ""
    StrCpy $ClioLongPathReason "Windows did not save the setting"
  ${EndIf}

  clio_long_paths_blocked:
  ${If} $ClioLongPathVariable == ""
    ; The folder that overflowed follows the install folder, so the limit for
    ; that folder is its own limit minus what CLIO adds below it.
    StrCpy $0 $INSTDIR
    Call ClioFullPath
    StrLen $1 $0
    IntOp $1 $ClioLongPathLength - $1
    IntOp $1 $ClioLongPathMax - $1
    StrCpy $2 $0 1 1
    ${If} $2 == ":"
      StrCpy $2 $0 2
    ${Else}
      StrCpy $2 "C:"
    ${EndIf}
    StrCpy $3 "Choose an install folder of at most $1 characters (for example $2\CLIO)"
  ${Else}
    StrCpy $3 "Set $ClioLongPathVariable to a folder of at most $ClioLongPathMax characters (for example D:\clio)"
  ${EndIf}
  MessageBox MB_OK|MB_ICONSTOP "Can't install here: $ClioLongPathName $ClioLongPathPath is $ClioLongPathLength characters, which is too deep for Windows' 260-character limit and long paths are off ($ClioLongPathReason).$\r$\n$\r$\nNothing has been installed. $3, or turn long paths on: click Install again and approve the Windows administrator prompt." /SD IDOK
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Abort

  clio_long_paths_done:
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
