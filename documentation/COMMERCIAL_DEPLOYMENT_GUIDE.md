# SMART RESTAURANT OS — Commercial Deployment & Operations Guide
## Enterprise On-Premise Single-Restaurant Installation Manual

---

## 1. System Architecture Overview

Smart Restaurant OS is engineered as an **offline-authoritative commercial management platform** designed to operate 24/7/365 without continuous cloud dependency:

- **Local Host Server**: Mini-PC / NUC running Ubuntu Server 24.04 LTS or Windows 11 Pro with Nginx, CoreDNS split-horizon DNS, PHP 8.3 / Node.js, and MySQL/MariaDB.
- **Local Domain**: `https://restaurant.local` served via local TLS root authority installed on all premises devices.
- **Client Endpoints**:
  - **POS Terminals**: Touchscreen terminals running Windows Electron shell or Android `pos-release.apk`.
  - **Kitchen Displays (KDS)**: Wall-mounted monitors or Android tablets running `kds-release.apk` with wake-lock.
  - **Waiter Tablets**: Handheld 8" tablets or phones running `waiter-release.apk`.
  - **Customer QR / Kiosk**: Guest smartphone browser via WiFi QR scan or tabletop kiosks running `customer-release.apk`.
- **Cloud Backup**: Automated offsite encrypted daily backups with SHA-256 integrity verification.

---

## 2. Server Deployment Options

### Option A: Windows Server / Workstation (Automated NSIS)
1. Navigate to Admin Console > **Desktop & Windows EXE** (`/desktop-shell`).
2. Download `SmartRestaurantSetup.nsi` and compile via NSIS.
3. Run `SmartRestaurantSetup.exe` on the main restaurant PC.
4. The installer registers the background service via NSSM, starts the web engine on port 3000, and creates a desktop shortcut.

### Option B: Linux Appliance / Raspberry Pi 5 / Intel NUC
1. Install Docker or bare-metal Nginx + PHP 8.3 + MySQL.
2. Deploy the local deployment configs from `/infrastructure/local-server/`:
   ```bash
   cp infrastructure/local-server/nginx/restaurant.local.conf /etc/nginx/sites-available/
   ln -s /etc/nginx/sites-available/restaurant.local.conf /etc/nginx/sites-enabled/
   ./infrastructure/local-server/tls/generate-lan-ca.sh "192.168.1.100" "restaurant.local"
   systemctl restart nginx coredns
   ```
3. Run initial migrations and seed roles:
   ```bash
   cd backend && php artisan migrate --seed
   ```

---

## 3. Peripheral Hardware Setup

1. **Receipt Printers (EscPOS)**:
   - Configure thermal printers (Epson TM-T88, Star Micronics, Sunmi) with static LAN IP on port 9100 RAW socket.
   - Enter printer IP under Settings > System Settings.
2. **Cash Drawers**:
   - Connect standard 24V RJ11/RJ12 drawer kick cable to the receipt printer DK port.
3. **Android Tablets & Handhelds**:
   - Navigate to Admin Console > **Android APKs** (`/android-apps`).
   - Run `bash android/scripts/build-apks.sh` or compile in Android Studio.
   - Install APKs via USB ADB or direct download.

---

## 4. Disaster Recovery & Emergency Blackout Protocol

- **Internet Outage**: POS, Kitchen, and Waiter terminals continue taking orders, firing tickets, and processing cash transactions with zero interruption.
- **Hardware Swap**: In the event of primary server hardware failure:
  1. Boot spare hardware.
  2. Restore the latest encrypted backup archive from Cloud Sync (`/cloud-sync`) or USB drive.
  3. All tables, open shifts, inventory balances, and unbilled orders restore in under 60 seconds.
