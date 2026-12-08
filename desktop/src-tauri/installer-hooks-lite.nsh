; Hooks for the lite Windows installer, the payload the in-app updater applies
; to every installation (bundled or lite).
;
; A bundled setup copies gact-runtime.pack.json beside the executable. That
; manifest is what marks an installation as "bundled", which turns off in-app
; runtime updates and pins runtime preparation to the archive it names. The
; lite setup ships no manifest, and NSIS never removes files it did not
; install, so a lite update over a bundled installation used to leave the
; previous release's manifest in place: the app kept preparing and launching
; the old runtime and the update could not finish. Remove the bundled-only
; payload so the updated app uses its unpacked runtime in writable mode and
; brings it to its own release.
!macro NSIS_HOOK_PREINSTALL
  Delete "$INSTDIR\gact-runtime.pack.json"
  Delete "$INSTDIR\gact-runtime.tar.zst"
!macroend
