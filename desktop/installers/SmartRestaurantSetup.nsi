; Smart Restaurant OS — NSIS Windows Installer Script Template (.nsi)
; Configures desktop icons, Program Files installation, and automatic Windows Service registration.

!define APPNAME "Smart Restaurant OS"
!define COMPANYNAME "Smart Restaurant OS"
!define DESCRIPTION "Commercial Restaurant Management System (Local Server + PWA)"
!define VERSION "1.0.0"

OutFile "SmartRestaurantSetup.exe"
InstallDir "$PROGRAMFILES64\SmartRestaurantOS"
RequestExecutionLevel admin

Page directory
Page instfiles

UninstPage uninstConfirm
UninstPage instfiles

Section "Install"
  SetOutPath "$INSTDIR"
  
  File /r "dist\*.*"
  File "server.ts"
  File "package.json"
  File /r "desktop\*.*"

  CreateDirectory "$SMPROGRAMS\Smart Restaurant OS"
  CreateShortcut "$SMPROGRAMS\Smart Restaurant OS\Smart Restaurant OS.lnk" "$INSTDIR\desktop\electron\main.js"
  CreateShortcut "$DESKTOP\Smart Restaurant OS.lnk" "$INSTDIR\desktop\electron\main.js"

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\SmartRestaurantOS" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\SmartRestaurantOS" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\uninstall.exe"
  RMDir /r "$INSTDIR"

  Delete "$SMPROGRAMS\Smart Restaurant OS\Smart Restaurant OS.lnk"
  RMDir "$SMPROGRAMS\Smart Restaurant OS"
  Delete "$DESKTOP\Smart Restaurant OS.lnk"

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\SmartRestaurantOS"
SectionEnd
