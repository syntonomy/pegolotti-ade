!include "${__FILEDIR__}\..\..\config\nsis\orca-user-path-cleanup.nsh"

!macro PEG_REGISTER_DOCUMENT EXT TYPE LABEL
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${TYPE}" "" "${LABEL}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${TYPE}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${APP_ID}.${TYPE}\shell\open\command" "" '"$appExe" "%1"'
  WriteRegNone SHELL_CONTEXT "Software\Classes\${EXT}\OpenWithProgids" "${APP_ID}.${TYPE}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" "${EXT}" ""
!macroend

!macro PEG_UNREGISTER_DOCUMENT EXT TYPE
  DeleteRegValue SHELL_CONTEXT "Software\Classes\${EXT}\OpenWithProgids" "${APP_ID}.${TYPE}"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" "${EXT}"
!macroend

!macro customInstall
  !insertmacro PEG_REGISTER_DOCUMENT ".md" "Markdown" "Markdown Document"
  !insertmacro PEG_REGISTER_DOCUMENT ".markdown" "Markdown" "Markdown Document"
  !insertmacro PEG_REGISTER_DOCUMENT ".mdx" "Markdown" "Markdown Document"
  !insertmacro PEG_REGISTER_DOCUMENT ".csv" "Tabular" "Tabular Document"
  !insertmacro PEG_REGISTER_DOCUMENT ".tsv" "Tabular" "Tabular Document"
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro ORCA_REMOVE_USER_PATH_ENTRY "$INSTDIR\resources\bin"
  ${endIf}
  !insertmacro PEG_UNREGISTER_DOCUMENT ".md" "Markdown"
  !insertmacro PEG_UNREGISTER_DOCUMENT ".markdown" "Markdown"
  !insertmacro PEG_UNREGISTER_DOCUMENT ".mdx" "Markdown"
  !insertmacro PEG_UNREGISTER_DOCUMENT ".csv" "Tabular"
  !insertmacro PEG_UNREGISTER_DOCUMENT ".tsv" "Tabular"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${APP_ID}.Markdown"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${APP_ID}.Tabular"
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
!macroend
