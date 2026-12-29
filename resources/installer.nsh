; Included by electron-builder. The camera component is shared by the whole
; computer, so removing it asks for administrator approval once.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    StrCpy $R0 "$INSTDIR\resources\native\VopiCameraSetup.exe"
    ${if} ${FileExists} "$R0"
      nsExec::Exec '"$R0" status'
      Pop $R1
      ; 0 is installed and 11 is an older version.
      ${if} $R1 == 0
      ${orIf} $R1 == 11
        nsExec::Exec '"$R0" request-uninstall'
        Pop $R1
      ${endIf}
    ${endIf}
  ${endIf}
!macroend
