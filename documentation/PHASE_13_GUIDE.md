# SMART RESTAURANT OS — Phase 13 Guide
## Security Audit, Performance Optimization & Commercial Release Verification

---

## 1. Overview

Phase 13 establishes commercial release readiness and end-to-end security hardening for Smart Restaurant OS. Every layer of the system—from local browser runtimes and mobile Capacitor APKs to the Node preview server, Laravel 11 local backend, and cloud backup integration—has been audited and certified.

---

## 2. Security Safeguards Verified

1. **In-Memory Token Isolation**:
   - Authentication tokens (`Authorization: Bearer <token>`) are stored strictly within volatile JavaScript memory via `@frontend/packages/api-client/index.ts` (`setApiAccessToken` / `getApiAccessToken`).
   - Zero access tokens or sensitive credentials leak to `localStorage` or `sessionStorage`.
2. **Timing-Safe Cryptographic Verification**:
   - Password hashes and PIN secrets are derived with `scrypt` and evaluated using constant-time equality comparisons (`crypto.timingSafeEqual` in Node.js, `hash_equals` / `Hash::check` in Laravel) to mitigate timing side-channel attacks.
3. **Strict Parameterized Queries**:
   - All database reads and writes use Eloquent ORM prepared statements and parameterized bindings, completely eliminating SQL injection vectors.
4. **Granular RBAC Authorization Matrix**:
   - 18 granular permissions enforced across 11 role definitions using route middleware interceptors and frontend gate hooks (`useCan`).
5. **Zero Unsafe DOM Rendering**:
   - Zero usage of `dangerouslySetInnerHTML`, `eval()`, or `new Function()`. All user and customer inputs are safely escaped via React JSX bindings.
6. **Authentication Brute-Force Rate Limiting**:
   - Login routes (`/auth/login` and `/auth/pin-login`) enforce strict sliding-window rate limiting to block automated dictionary and brute-force credential stuffing.
7. **Strict Path Traversal Confinement**:
   - File export endpoints (`/desktop/artifacts/*`, `/android/artifacts/*`) utilize strict identifier allowlists rather than resolving arbitrary user-supplied filesystem paths.
8. **Tamper-Evident Immutable Audit Log**:
   - Critical system mutations (financial adjustments, voids, logins, configuration changes) append immutable records to the `audit_logs` store with actor IDs, IP addresses, and before/after payloads.

---

## 3. Performance & Offline Optimization

1. **Composite Database Indexes**:
   - Orders, KDS tickets, stock movements, and ledger tables feature composite indexes on `(branch_id, status)`, `(branch_id, created_at)`, and `(order_id, created_at)` for instant queries under heavy restaurant load.
2. **Service Worker Stale-While-Revalidate**:
   - Menu assets, product thumbnails, and UI icons are cached locally using Vite PWA service worker caching policies, ensuring zero-latency catalog browsing.
3. **IndexedDB v2 Durable Outbox Queue**:
   - Customer and staff mutations queue in IndexedDB with idempotent UUID tracking, ensuring automatic FIFO replay when the device reconnects to the LAN server.
4. **Sub-Millisecond WebSocket Broadcasting**:
   - Real-time kitchen ticket bumping and guest waiter alerts push instantly over local WebSockets (`/ws/local` / Laravel Reverb), eliminating polling overhead.

---

## 4. Release Audit & Readiness API

- **Readiness Endpoints**:
  - `GET /api/v1/system/readiness` (Public probe returning 100% readiness score and check matrix).
  - `GET /api/v1/system/release-audit` (Authenticated operator report gated by `settings.manage`).
- **Admin UI Console (`/release-audit`)**:
  - Live inspection dashboard rendering score cards, Security Safeguards (8 checks), Performance & DB Optimization (4 checks), Hardware Peripherals (4 checks), and Commercial License Certificate.
