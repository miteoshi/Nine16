; Windows installer that can be compiled on any system: makensis build/installer.nsi
Unicode true
SetCompressor /SOLID lzma
!include LogicLib.nsh
Name "Nine16"
OutFile "..\dist\Nine16-Setup.exe"
Icon "..\dist\.icon-ico\icon.ico"
UninstallIcon "..\dist\.icon-ico\icon.ico"
InstallDir "$LOCALAPPDATA\Programs\Nine16"
RequestExecutionLevel user
ShowInstDetails nevershow
AutoCloseWindow true
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nine16"
VIProductVersion "2.1.0.0"
VIAddVersionKey "ProductName" "Nine16"
VIAddVersionKey "FileDescription" "Nine16 Setup"
VIAddVersionKey "FileVersion" "2.1.0"
VIAddVersionKey "LegalCopyright" "Piyush"

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section
  ; Asks a running copy to close; it can still refuse while recording.
  nsExec::Exec 'taskkill /IM Nine16.exe'
  Pop $0
  ${If} $0 == 0
    Sleep 1500
  ${EndIf}
  SetOutPath "$INSTDIR"
  File /r "..\dist\win-unpacked\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Nine16.lnk" "$INSTDIR\Nine16.exe"
  CreateShortcut "$DESKTOP\Nine16.lnk" "$INSTDIR\Nine16.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Nine16"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.1.0"
  WriteRegStr HKCU "${KEY}" "Publisher" "Piyush"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Nine16.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  Exec '"$INSTDIR\Nine16.exe"'
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM Nine16.exe'
  Pop $0
  Sleep 800
  Delete "$SMPROGRAMS\Nine16.lnk"
  Delete "$DESKTOP\Nine16.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
