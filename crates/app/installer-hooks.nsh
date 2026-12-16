!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Registering Cifra native messaging host"
  nsExec::ExecToLog '"$INSTDIR\cifra-host.exe" --register'
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Unregistering Cifra native messaging host"
  nsExec::ExecToLog '"$INSTDIR\cifra-host.exe" --unregister'
  Pop $0
!macroend
