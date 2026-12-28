; Buz IDE — Windows NSIS System Integration Hooks
; Registers:
;   1. "Open with Buz IDE" Explorer context menu (Files, Folders, Folder Background)
;   2. `buz` CLI shim in %LOCALAPPDATA%\BuzIDE\bin on User PATH (removes stale shim first)

!macro NSIS_HOOK_POSTINSTALL
  ; 1. Windows Explorer "Open with Buz IDE" context menu (HKCU — no admin required)
  WriteRegStr HKCU "Software\Classes\*\shell\BuzIDE" "" "Open with Buz IDE"
  WriteRegStr HKCU "Software\Classes\*\shell\BuzIDE" "Icon" "$INSTDIR\buz-ide.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\BuzIDE\command" "" '"$INSTDIR\buz-ide.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\BuzIDE" "" "Open with Buz IDE"
  WriteRegStr HKCU "Software\Classes\Directory\shell\BuzIDE" "Icon" "$INSTDIR\buz-ide.exe,0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\BuzIDE\command" "" '"$INSTDIR\buz-ide.exe" "%V"'

  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\BuzIDE" "" "Open with Buz IDE"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\BuzIDE" "Icon" "$INSTDIR\buz-ide.exe,0"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\BuzIDE\command" "" '"$INSTDIR\buz-ide.exe" "%V"'

  ; 2. Install fresh `buz.cmd` CLI launcher (delete any stale shim first)
  CreateDirectory "$INSTDIR\bin"
  Delete "$INSTDIR\bin\buz.cmd"
  FileOpen $0 "$INSTDIR\bin\buz.cmd" w
  FileWrite $0 "@echo off$\r$\n"
  FileWrite $0 'start "" "$INSTDIR\buz-ide.exe" %*$\r$\n'
  FileClose $0

  ; Append $INSTDIR\bin to User PATH if not already present
  ReadRegStr $1 HKCU "Environment" "Path"
  StrCmp $1 "" 0 +3
    WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR\bin"
    Goto _buz_path_done
  Push $1
  Push "$INSTDIR\bin"
  Call _BuzStrContains
  Pop $2
  StrCmp $2 "" 0 _buz_path_done
    WriteRegExpandStr HKCU "Environment" "Path" "$1;$INSTDIR\bin"
  _buz_path_done:
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=2000
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\BuzIDE"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\BuzIDE"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\BuzIDE"
  Delete "$INSTDIR\bin\buz.cmd"
  RMDir "$INSTDIR\bin"
!macroend

Function _BuzStrContains
  Exch $R1 ; needle
  Exch
  Exch $R2 ; haystack
  Push $R3
  Push $R4
  Push $R5
  StrLen $R3 $R1
  StrCpy $R4 0
  _loop:
    StrCpy $R5 $R2 $R3 $R4
    StrCmp $R5 "" _notfound
    StrCmp $R5 $R1 _found
    IntOp $R4 $R4 + 1
    Goto _loop
  _found:
    StrCpy $R1 "1"
    Goto _done
  _notfound:
    StrCpy $R1 ""
  _done:
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Exch $R1
FunctionEnd
