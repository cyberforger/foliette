!define FOL_CLASSES "Software\Classes"
!define FOL_DOC "app.foliette.reader.Markdown"
!define FOL_VERB "shell\app.foliette.reader"

!macro FolietteVerb KEY
  WriteRegStr HKCU "${FOL_CLASSES}\${KEY}\${FOL_VERB}" "" "Foliette"
  WriteRegStr HKCU "${FOL_CLASSES}\${KEY}\${FOL_VERB}" "Icon" '"$INSTDIR\foliette.exe",0'
  WriteRegStr HKCU "${FOL_CLASSES}\${KEY}\${FOL_VERB}\command" "" '"$INSTDIR\foliette.exe" "%1"'
!macroend

!macro FolietteType EXT
  WriteRegStr HKCU "${FOL_CLASSES}\.${EXT}\OpenWithProgids" "${FOL_DOC}" ""
  !insertmacro FolietteVerb "SystemFileAssociations\.${EXT}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${FOL_CLASSES}\${FOL_DOC}" "" "Markdown"
  WriteRegStr HKCU "${FOL_CLASSES}\${FOL_DOC}\DefaultIcon" "" '"$INSTDIR\foliette.exe",0'
  WriteRegStr HKCU "${FOL_CLASSES}\${FOL_DOC}\shell\open\command" "" '"$INSTDIR\foliette.exe" "%1"'
  !insertmacro FolietteType md
  !insertmacro FolietteType markdown
  !insertmacro FolietteType mdx
  !insertmacro FolietteVerb "Directory"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro RemoveFolietteType EXT
  DeleteRegValue HKCU "${FOL_CLASSES}\.${EXT}\OpenWithProgids" "${FOL_DOC}"
  DeleteRegKey HKCU "${FOL_CLASSES}\SystemFileAssociations\.${EXT}\${FOL_VERB}"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro RemoveFolietteType md
  !insertmacro RemoveFolietteType markdown
  !insertmacro RemoveFolietteType mdx
  DeleteRegKey HKCU "${FOL_CLASSES}\Directory\${FOL_VERB}"
  DeleteRegKey HKCU "${FOL_CLASSES}\${FOL_DOC}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
