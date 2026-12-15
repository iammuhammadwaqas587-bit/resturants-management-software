# Phase 3 Guide — Tables, QR Codes, WiFi Configuration & Table Sessions

## Deliverables Completed

### 1. Laravel 11 + MySQL Backend (`/backend/`)
- **Migration**: `database/migrations/2026_01_03_000001_create_table_sessions_and_reservations_tables.php`
  - Adds `merged_group_uuid` to `restaurant_tables`
  - Creates `table_sessions` (active/closed/expired lifecycle, short session code, merged table tracking, 8-hour expiration)
  - Creates `session_guests` (multi-guest joining on one table, host designation, hashed `guest_token_hash`)
  - Creates `table_reservations`
  - Creates `customer_requests` (`waiter`, `water`, `cutlery`, `cleaning`, `bill`, `split_bill`)
- **Models & Controllers** (`app/Modules/Tables/`):
  - `Floor`, `RestaurantTable`, `TableQrCode`, `TableSession`, `SessionGuest`, `TableReservation`, `WifiSetting`
  - `TableController`: floors, tables, status transitions, cryptographic 256-bit QR token rotation (`rotateQr`), atomic table transfer (`transfer`), merge (`merge`), split (`split`), and reservations
  - `TableSessionController`: public QR join (`join`), guest service requests validated via `X-Table-Session-Token` (`createRequest`), and staff session close (`close`)
  - `WifiSettingController`: per-branch SSID, password, security type (`WPA2`/`WPA3`/`nopass`), and QR visibility toggle
- **Feature Tests**: `backend/tests/Feature/Phase3/TableAndSessionTest.php`

### 2. Local Preview Runtime (`/server.ts`)
- Mirrors all Phase 3 REST endpoints under `/api/v1/*` with persistent storage in `.data/local-installation.json`.
- Cryptographic 24-byte random hex QR tokens (`crypto.randomBytes(24)`) and SHA-256 hashed guest session tokens.

### 3. React Frontend (`/frontend/apps/admin/src/features/tables/`)
- **`TablesAndQrPage.tsx`** (`/tables`):
  - **Floor Map & Sessions**: create floors/tables, inspect active session codes and joined guests, transfer active sessions between tables, merge/split adjacent tables, change table status, close dining sessions.
  - **Printable QR Sheets**: crisp `<QrCodeImage />` tent cards using `QRCode.toDataURL` (XSS-safe `<img />`), print layout support, 1-click token rotation, and direct browser link to test the QR join experience.
  - **Guest WiFi**: configure branch SSID/password/security and preview scannable `WIFI:T:...` connect QR card.
  - **Reservations**: record and review upcoming guest reservations linked to branch tables.
- **`QrTableJoinPage.tsx`** (`/qr/:qrToken`, public route):
  - Accessible on the local LAN without staff authentication.
  - Joins or resumes the table's active dining session, lists tablemates, displays branch WiFi QR card, and dispatches table assistance requests authenticated by `X-Table-Session-Token`.

## Verification Commands (External PHP/MySQL Environment)
```bash
cd backend
php artisan migrate
php artisan test tests/Feature/Phase3/TableAndSessionTest.php
```
