# Phase 5 Guide — POS Touchscreen UI, Payments, Cashier Shifts & Invoices

## Deliverables Completed

### 1. Laravel 11 + MySQL Backend (`/backend/`)
- **Migration**: `database/migrations/2026_01_05_000001_create_pos_shifts_payments_and_invoices_tables.php`
  - `cashier_shifts`: opening float, live expected cash, counted cash, variance calculation, terminal identity.
  - `cash_drawer_movements`: petty cash in/out drops attached to an active shift.
  - `payments`: cash/card/mobile_wallet/bank_transfer/voucher tenders, tendered amount & cash change, idempotency key per branch.
  - `refunds`: partial/full refunds linked to original payment & active shift, gated by `orders.refund`.
  - `invoices`: immutable receipt snapshot payload with restaurant header/footer, tax summary, line items, and cashier name.
- **Controllers** (`app/Modules/Payments/Http/Controllers/`):
  - `CashierShiftController`: open shift, cash drawer movements, close shift reconciliation.
  - `PaymentController`: multi-tender split/partial checkout (`POST /api/v1/orders/{uuid}/pay`), refund enforcement, invoice listing.
- **Feature Tests**: `backend/tests/Feature/Phase5/PosAndPaymentTest.php`

### 2. Local Preview Runtime (`/server.ts`)
- Persistent POS shift, cash drawer movement, split/partial payment, refund, and invoice generation endpoints backed by `.data/local-installation.json`.
- Orders returned by `/api/v1/orders*` include live `paid_total` and `balance_due`.

### 3. React Frontend (`/frontend/apps/admin/src/features/pos/PosTerminalPage.tsx`)
- **POS Checkout**: settle open table/QR/takeaway checks or ring up a Quick Counter Sale; supports multi-tender split payments (`Split 2 Ways`, `Split 3 Ways`, or custom mix), quick cash denomination buttons (`20`, `50`, `100`), live change calculation, and idempotent payment submission.
- **Cashier Shifts**: open shift with float, record cash-in/cash-out drawer drops, close shift with counted cash and automatic variance reconciliation.
- **Payments & Refunds**: transaction ledger with permission-gated (`orders.refund`) inline refund workflow.
- **Invoices & Receipts**: immutable receipt archive with print-ready thermal receipt preview.

## Verification Commands (External PHP/MySQL Environment)
```bash
cd backend
php artisan migrate
php artisan test tests/Feature/Phase5/PosAndPaymentTest.php
```
