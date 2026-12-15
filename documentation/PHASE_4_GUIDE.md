# Phase 4 Guide — Customer QR Menu & Order Management Engine

## Deliverables Completed

### 1. Laravel 11 + MySQL Backend (`/backend/`)
- **Migration**: `database/migrations/2026_01_04_000001_create_orders_and_kitchen_tickets_tables.php`
  - `orders`: branch-scoped unique `order_number` and `idempotency_key`, channel (`dine_in`, `takeaway`, `delivery`), source (`qr_menu`, `pos`, `waiter`), lifecycle timestamps, authoritative totals (`subtotal`, `discount_total`, `tax_total`, `service_charge_total`, `grand_total`).
  - `order_items` & `order_item_modifiers`: immutable product/SKU/variation/modifier/tax snapshots decoupled from future menu catalog edits.
  - `order_status_history`: full lifecycle audit trail.
  - `kitchen_tickets` & `kitchen_ticket_items`: automatic multi-station kitchen ticket routing per product's assigned kitchen station.
- **Services & Controllers** (`app/Modules/Orders/`):
  - `OrderEngineService`: validates product availability (`!is_sold_out && is_available`), variation/channel pricing, modifier group min/max constraints, tax calculation (`tax_inclusive` vs exclusive), service charge, and station ticket generation.
  - `CustomerOrderController`: public QR menu (`GET /api/v1/customer/menu/{qrToken}`), shared table order feed (`GET /api/v1/customer/orders`), and idempotent QR ordering (`POST /api/v1/customer/orders`) authenticated by `X-Table-Session-Token`.
  - `OrderController`: staff order listing/search, staff order creation, add-round items, status lifecycle updates, item cancellation (`orders.cancel`), and customer request acknowledgment/resolution.
- **Feature Tests**: `backend/tests/Feature/Phase4/OrderEngineTest.php`

### 2. Local Preview Runtime (`/server.ts`)
- Mirrors all Phase 4 customer and staff order engine endpoints in persistent storage (`.data/local-installation.json`).
- Server-authoritative totals, `Idempotency-Key` deduplication, and permission enforcement (`orders.view`, `orders.create`, `orders.update`, `orders.cancel`).

### 3. React Frontend
- **Customer QR Menu (`/qr/:qrToken` — `QrTableJoinPage.tsx`)**:
  - Segmented mobile tabs: **Menu**, **Cart**, **Orders**, **Service**.
  - Category filters, keyword search, dietary/allergen display, variation & modifier rules configurator, idempotent order submission, and shared table order tracker.
- **Staff Order Management Console (`/orders` — `OrdersPage.tsx`)**:
  - Live filterable order feed (`confirmed`, `preparing`, `ready`, `served`, `completed`, `cancelled`), staff order creation, immutable line-item & kitchen ticket inspection, inline item/order cancellation with required reason, and floor service request resolution.

## Verification Commands (External PHP/MySQL Environment)
```bash
cd backend
php artisan migrate
php artisan test tests/Feature/Phase4/OrderEngineTest.php
```
