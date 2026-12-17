; Smart Restaurant OS — NSIS Custom Install & Uninstall Hooks
; Included by electron-builder via desktop/electron-builder.json

!macro customInstall
  ; Ensure persistent machine-wide SQLite data directory exists and is writable by standard Windows users
  CreateDirectory "$%ProgramData%\SmartRestaurantOS"
  CreateDirectory "$%ProgramData%\SmartRestaurantOS\data"
  CreateDirectory "$%ProgramData%\SmartRestaurantOS\data\backups"
  CreateDirectory "$%ProgramData%\SmartRestaurantOS\data\logs"
  nsExec::ExecToLog 'icacls "$%ProgramData%\SmartRestaurantOS" /grant "*S-1-5-32-545:(OI)(CI)M" /T'
  Pop $0

  ; Open TCP port 3000 in Windows Defender Firewall so Waiter, KDS, POS, and Customer QR devices on LAN Wi-Fi can connect
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server"'
  Pop $0
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Smart Restaurant OS Local Server" dir=in action=allow protocol=TCP localport=3000 profile=any enable=yes'
  Pop $0
!macroend

!macro customUnInstall
  ; Remove Windows Defender Firewall rule on uninstall (SQLite data and backups in %PROGRAMDATA%\SmartRestaurantOS are preserved)
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server"'
  Pop $0
  DetailPrint "Preserving restaurant database and backups at $%ProgramData%\SmartRestaurantOS"
!macroend

