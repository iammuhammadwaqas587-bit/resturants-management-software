; Smart Restaurant OS — NSIS Custom Install & Uninstall Hooks
; Included by electron-builder via desktop/electron-builder.json

!macro customInstall
  ; Ensure persistent machine-wide SQLite data directory exists and is writable by standard Windows users
  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS"
  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS\data"
  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS\data\backups"
  CreateDirectory "$COMMONAPPDATA\SmartRestaurantOS\data\logs"
  nsExec::ExecToLog 'icacls "$COMMONAPPDATA\SmartRestaurantOS" /grant "*S-1-5-32-545:(OI)(CI)M" /T'

  ; Open TCP port 3000 in Windows Defender Firewall so Waiter, KDS, POS, and Customer QR devices on LAN Wi-Fi can connect
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Smart Restaurant OS Local Server" dir=in action=allow protocol=TCP localport=3000 profile=any enable=yes'
!macroend

!macro customUnInstall
  ; Remove Windows Defender Firewall rule on uninstall (SQLite data in ProgramData is preserved)
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server"'
!macroend
