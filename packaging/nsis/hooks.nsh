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

  ; Append $INSTDIR\bin to User PATH safely via PowerShell (avoids NSIS 1024-byte ReadRegStr truncation wipe)
  System::Call 'Kernel32::SetEnvironmentVariable(t "BUZ_NSIS_BIN", t "$INSTDIR\bin") i.r0'
  nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "$$b = $$env:BUZ_NSIS_BIN; if (-not $$b) { exit 0 }; $$c = [Environment]::GetEnvironmentVariable([char]80+[char]97+[char]116+[char]104, [char]85+[char]115+[char]101+[char]114); $$hit = $$false; if ($$c) { foreach ($$p in ($$c -split [char]59)) { if ($$p.Trim().TrimEnd([char]92) -ieq $$b.Trim().TrimEnd([char]92)) { $$hit = $$true } } }; if (-not $$hit) { $$n = if ($$c -and $$c.Trim()) { $$c + [char]59 + $$b } else { $$b }; [Environment]::SetEnvironmentVariable([char]80+[char]97+[char]116+[char]104, $$n, [char]85+[char]115+[char]101+[char]114) }"'
  Pop $0
  Pop $1
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=2000
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\BuzIDE"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\BuzIDE"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\BuzIDE"
  Delete "$INSTDIR\bin\buz.cmd"
  RMDir "$INSTDIR\bin"
  System::Call 'Kernel32::SetEnvironmentVariable(t "BUZ_NSIS_BIN", t "$INSTDIR\bin") i.r0'
  nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "$$b = $$env:BUZ_NSIS_BIN; if (-not $$b) { exit 0 }; $$c = [Environment]::GetEnvironmentVariable([char]80+[char]97+[char]116+[char]104, [char]85+[char]115+[char]101+[char]114); if ($$c) { $$keep = @(foreach ($$p in ($$c -split [char]59)) { if ($$p.Trim() -and ($$p.Trim().TrimEnd([char]92) -ine $$b.Trim().TrimEnd([char]92))) { $$p } }); $$f = $$keep -join [char]59; if ($$f -ne $$c) { [Environment]::SetEnvironmentVariable([char]80+[char]97+[char]116+[char]104, $$f, [char]85+[char]115+[char]101+[char]114) } }"'
  Pop $0
  Pop $1
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=2000
!macroend
