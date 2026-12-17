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
  File "dist-server\server.cjs"
  File "package.json"
  File /r "desktop\*.*"

  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS\data"
  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS\data\backups"
  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS\data\logs"
  nsExec::ExecToLog 'icacls "$COMMONAPPDATA\SmartRestaurantOS" /grant "*S-1-5-32-545:(OI)(CI)M" /T'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Smart Restaurant OS Local Server" dir=in action=allow protocol=TCP localport=3000 profile=any enable=yes'

  CreateDirectory "$SMPROGRAMS\Smart Restaurant OS"
  CreateShortcut "$SMPROGRAMS\Smart Restaurant OS\Smart Restaurant OS.lnk" "$INSTDIR\Smart Restaurant OS.exe"
  CreateShortcut "$DESKTOP\Smart Restaurant OS.lnk" "$INSTDIR\Smart Restaurant OS.exe"

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\SmartRestaurantOS" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\SmartRestaurantOS" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server"'

  Delete "$INSTDIR\uninstall.exe"
  RMDir /r "$INSTDIR"

  Delete "$SMPROGRAMS\Smart Restaurant OS\Smart Restaurant OS.lnk"
  RMDir "$SMPROGRAMS\Smart Restaurant OS"
  Delete "$DESKTOP\Smart Restaurant OS.lnk"

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\SmartRestaurantOS"
SectionEnd
