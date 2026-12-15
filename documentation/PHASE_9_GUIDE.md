# SMART RESTAURANT OS — Phase 9 Guide
## Local Server Deployment, Split-Horizon DNS/LAN TLS & PWA/IndexedDB Offline Hardening

---

## 1. Overview

Phase 9 equips every restaurant host installation to serve POS, KDS, Waiter, Admin, and Customer QR terminals over trusted local LAN HTTPS with split-horizon DNS, installable PWA home-screen support, and resilient IndexedDB offline caching & mutation replay.

---

## 2. PWA & IndexedDB Offline Architecture

- **Vite PWA (`vite-plugin-pwa`)**:
  - Generates `manifest.webmanifest` (`id: '/'`, `name: 'Smart Restaurant OS'`, `short_name: 'SmartRestOS'`, `display: 'standalone'`) and Workbox service worker (`registerType: 'autoUpdate'`, `devOptions: { enabled: true }`).
  - Compliant icons in `/public/`: `icon.svg`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png` (safe-zone padded), and `apple-touch-icon.png` (180x180 PNG for iOS Safari).
  - Read-only `NetworkFirst` runtime caching on `/api/v1/customer/menu/*` and `navigateFallbackDenylist` excluding `/api/*` and `/ws/*` so dynamic mutations are never served stale.
- **IndexedDB v2 Store (`@frontend/packages/offline`)**:
  - `kv` store caches customer QR menu and table order snapshots for instant fallback during momentary WiFi drops.
  - `offline_mutations` store queues customer orders and service requests created while the LAN host is unreachable, retaining deterministic `Idempotency-Key` headers and auto-replaying FIFO when `/api/v1/system/health` succeeds.
  - Auth Bearer tokens are never written to IndexedDB; authenticated queued operations read tokens from JS memory only upon replay.
- **In-App Install & Offline Banner**:
  - `PWAInstallButton` mounted in `AdminApp` and `QrTableJoinPage` (supports Chromium `beforeinstallprompt` and iOS Safari instructions, auto-hiding in standalone mode).
  - `OfflineIndicator` surfaces offline/LAN unreachable states and queued mutation counts with a manual `Sync Now` trigger.

---

## 3. Local Server Infrastructure Templates (`/infrastructure/local-server/`)

- `nginx/smart-restaurant-lan.conf`: TLS 1.2/1.3 reverse proxy routing `/api/` to Laravel PHP-FPM, `/ws/` to Laravel Reverb WebSockets, and `/` to the Vite PWA bundle with strict security headers and no-cache directives for service worker/manifest files.
- `dns/Corefile` & `dns/smartrestaurant.hosts`: CoreDNS split-horizon resolver answering `*.restaurant.local` directly on the LAN even with zero internet connectivity.
- `tls/generate-lan-ca.sh` & `tls/generate-lan-ca.ps1`: Generates a unique per-installation Local Root CA + SAN server certificate covering the branch `.local` domain and static LAN IP. Private CA keys remain exclusively on the host filesystem (`0600`) and are never exposed via HTTP.
- `supervisor/laravel-local-services.conf`: Supervises Laravel queue workers, scheduler, and Reverb local WebSockets.

---

## 4. Backend & Admin LAN Console

- **Migration**: `/backend/database/migrations/2026_01_09_000001_create_local_network_and_device_tables.php` (`local_network_configs`, `registered_lan_devices`)
- **Controller & Routes**: `LocalDeploymentController` (`/api/v1/deployment/network`, `/api/v1/deployment/devices/register`, `/api/v1/deployment/devices/{uuid}/revoke`, `/api/v1/deployment/artifacts/{artifact}`) + Node preview parity in `/server.ts` + PHPUnit suite (`LocalDeploymentTest.php`).
- **Admin View**: `/deployment` (`LocalDeploymentPage.tsx`) provides live Service Worker & IndexedDB queue management, Split-Horizon DNS / LAN TLS configuration with validated template downloads, and LAN terminal registration & revocation.
