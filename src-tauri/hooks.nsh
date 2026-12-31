!macro NSIS_HOOK_PREINSTALL
  ; Never overwrite an existing desktop shortcut with the same name.
  InitPluginsDir
  ${If} ${FileExists} "$DESKTOP\简历.lnk"
    CreateDirectory "$PLUGINSDIR\previous"
    ClearErrors
    CopyFiles /SILENT "$DESKTOP\简历.lnk" "$PLUGINSDIR\previous"
    ${If} ${Errors}
      Abort
    ${EndIf}
  ${EndIf}
!macroend
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$PLUGINSDIR\previous\简历.lnk"
    CopyFiles /SILENT "$PLUGINSDIR\previous\简历.lnk" "$DESKTOP"
  ${Else}
    CreateShortCut "$DESKTOP\简历.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
!macroend
!macro NSIS_HOOK_PREFINISHPAGE
  !undef MUI_FINISHPAGE_SHOWREADME
!macroend
