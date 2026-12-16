!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Registering Cifra native messaging host"
  nsExec::ExecToLog '"$INSTDIR\cifra-host.exe" --register'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Unregistering Cifra native messaging host"
  nsExec::ExecToLog '"$INSTDIR\cifra-host.exe" --unregister'
!macroend
