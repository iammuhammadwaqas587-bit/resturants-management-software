# SMART RESTAURANT OS — Phase 10 Guide
## Electron Desktop Shell, Windows Service Manager & NSIS Installer

---

## 1. Overview

Phase 10 provides complete desktop shell packaging for Smart Restaurant OS, bundling the Vite PWA frontend and local Node.js server inside an Electron desktop app with automatic Windows Service management and standalone NSIS setup generation.

---

## 2. Desktop Shell Architecture (`/desktop/`)

- **Electron Main Process (`desktop/electron/main.js`)**:
  - Spawns the local Node Express server (`server.ts`) on loopback port `3000` upon startup.
  - Launches an isolated BrowserWindow loading `http://127.0.0.1:3000` with context isolation enabled.
  - Gracefully terminates the background server process when the application window closes.
- **Preload Script (`desktop/preload/preload.js`)**:
  - Safely exposes runtime platform metadata to the renderer via `contextBridge`.
- **Electron Builder (`desktop/electron-builder.json`)**:
  - Configures Windows x64 NSIS installer output (`SmartRestaurantSetup.exe`), desktop shortcuts, and start menu integration.

---

## 3. Windows Service & NSIS Setup Scripts (`/desktop/installers/`)

- `windows-service-manager.ps1`: PowerShell script for installing, starting, stopping, and removing Smart Restaurant OS as an automatic Windows Service (`SmartRestaurantOS`) using NSSM or native Windows Service bindings.
- `SmartRestaurantSetup.nsi`: Nullsoft Scriptable Install System script defining Program Files installation, file packaging, uninstaller registration, and desktop shortcut creation.

---

## 4. Backend API & Admin Console (`/desktop-shell`)

- **Controller & Routes**: `DesktopShellController` (`/api/v1/desktop/shell-info`, `/api/v1/desktop/artifacts/{artifact}`) + Node preview parity in `/server.ts` + PHPUnit test suite (`DesktopShellTest.php`).
- **Admin View**: `/desktop-shell` (`DesktopShellPage.tsx`) presents packaging status, Windows PowerShell service commands, and 1-click downloads for `SmartRestaurantSetup.nsi`, `windows-service-manager.ps1`, and `electron-builder.json`.
