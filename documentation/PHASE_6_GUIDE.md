# Phase 6 Guide — Kitchen Display System (KDS), Waiter Dashboard & Local WebSocket Events

## Deliverables Completed

### 1. Laravel 11 + Reverb Backend (`/backend/`)
- **Migration**: `database/migrations/2026_01_06_000001_add_kds_and_waiter_fields_to_tickets_and_requests.php`
  - Adds `assigned_to_user_id`, `bumped_at`, and `recalled_at` to `kitchen_tickets`.
  - Adds `acknowledged_by_user_id`, `resolved_by_user_id`, `acknowledged_at`, and `resolved_at` to `customer_requests`.
- **Broadcast Events** (`app/Events/`):
  - `OrderUpdatedEvent`, `KitchenTicketUpdatedEvent`, `CustomerRequestUpdatedEvent`, `TableStatusUpdatedEvent` implementing `ShouldBroadcastNow` for immediate LAN push over Laravel Reverb.
- **Channel Authorization**: `routes/channels.php` validates staff RBAC (`kitchen.view`, `orders.view`, `tables.manage`) on branch/station private channels.
- **Controllers**:
  - `KitchenDisplayController`: station-filtered ticket queue, ticket status transitions (`queued` -> `preparing` -> `ready` -> `served`), ticket recall, item-level prep toggles, rush priority, and parent order synchronization.
  - `WaiterDashboardController`: expo ready-for-pickup pass, pending guest requests, floor table summary with active guest & unpaid balances, and `markServed` action.
- **Feature Tests**: `backend/tests/Feature/Phase6/KdsAndWaiterTest.php`.

### 2. Local WebSocket Server & Preview API (`/server.ts`)
- Attached a `ws` `WebSocketServer` to the same HTTP server on port `3000` at `/ws/local`.
- Performs token/guest-session handshake (`auth` frame), verifies RBAC channel permissions (`kitchen.view`, `orders.view`, `tables.manage`, or matching `table-session.{uuid}`), sends 30s heartbeats, and broadcasts live updates on order, KDS ticket, guest request, table, and payment mutations.

### 3. React Frontend
- **`@frontend/packages/realtime`**: `useLocalRealtime` hook with automatic exponential-backoff reconnect and `onReconnect` query re-sync.
- **`KitchenDisplayPage.tsx` (`/kds`)**: station tabs, active/ready/served-recall buckets, live SLA timers (`On Time` / `Watch` / `Delayed`), item-level ready toggles, rush priority, bump/recall buttons, and optional Web Audio chime toggle.
- **`WaiterDashboardPage.tsx` (`/waiter`)**: ready-at-pass pickup queue, pending guest requests (`Acknowledge` / `Resolve`), and live floor table cards with `Mark Clean & Available`.
- **`OrdersPage.tsx` & `QrTableJoinPage.tsx`**: wired to live WebSocket channels so staff and QR table guests receive instant status updates.

## Verification Commands (External PHP/MySQL Environment)
```bash
cd backend
php artisan migrate
php artisan test tests/Feature/Phase6/KdsAndWaiterTest.php
```
