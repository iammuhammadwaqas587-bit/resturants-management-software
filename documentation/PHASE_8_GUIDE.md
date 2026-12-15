# SMART RESTAURANT OS — Phase 8 Guide
## Finance, Expenses, HR/Salaries, CRM/Loyalty, Reservations, Reports & Exports

---

## 1. Overview

Phase 8 adds back-office accounting, staff timekeeping & payroll, customer loyalty & promotional coupons, reservation lifecycle transitions, and live Profit & Loss (P&L) reporting with sanitized CSV exports. All records remain local-first inside the restaurant installation database (`MySQL/MariaDB` in Laravel or local installation storage in the Node preview runtime).

---

## 2. Database & Backend Architecture

- **Migration**: `/backend/database/migrations/2026_01_08_000001_create_finance_hr_crm_and_loyalty_tables.php`
  - **Finance**: `expense_categories`, `expenses`
  - **HR & Payroll**: `staff_profiles`, `staff_attendance_logs`, `payroll_runs`, `payroll_items`
  - **CRM & Loyalty**: `customers`, `loyalty_transactions`, `coupons`
  - **Order Links**: nullable `customer_id` and `coupon_code` on `orders`
- **Controllers**:
  - `FinanceController`: Auto-seeds 7 standard categories (`COGS & Ingredients`, `Staff Payroll`, `Rent & Lease`, `Utilities`, `Equipment & Repairs`, `Marketing`, `Miscellaneous`), records branch operating expenses, and stores custom expense categories.
  - `HrController`: Manages staff employment profiles (base salary, hourly rate, overtime rate, payout method), clock-in/clock-out logs with worked-minute calculation, payroll run generation, and settlement (marking a payroll run `paid` automatically records a `PAYROLL` operating expense).
  - `CrmController`: Tracks customers, lifetime spend, loyalty points balance, manual loyalty adjustments, percentage/fixed promo coupons, and `POST /api/v1/orders/{uuid}/apply-coupon`.
  - `TableController::updateReservationStatus`: Advances reservations to `seated`, `cancelled`, or `no_show` while synchronizing floor table status (`occupied` / `available`).
  - `ReportController`: Computes date-range and branch-scoped P&L (`gross_sales`, `discounts`, `net_sales`, `tax_collected`, `service_charges`, `refunds`, `recipe_cogs`, `wastage_cost`, `operating_expenses`, `gross_profit`, `net_profit`, tender mix, and top-selling items) and streams CSV exports with spreadsheet formula neutralization.

---

## 3. RBAC & Security Controls

- `/api/v1/finance/*` and `/api/v1/hr/payroll*`: `finance.manage`
- `/api/v1/hr/profiles` and `/api/v1/hr/attendance*`: `staff.manage`
- `/api/v1/crm/*`: `crm.manage`
- `/api/v1/orders/{uuid}/apply-coupon`: `payments.manage`
- `/api/v1/tables/reservations/{uuid}/status`: `tables.manage`
- `/api/v1/reports/*`: `reports.view`
- **Export Hygiene**: Both PHP and Node CSV generators prefix cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` to prevent spreadsheet formula injection, and the UI downloads CSV blobs using `Authorization: Bearer` headers instead of URL tokens.

---

## 4. Admin Console Views

- `/finance` (`FinanceAndExpensesPage.tsx`): Ledger KPIs, expense category manager, and operating expense entry form.
- `/hr` (`HrAndPayrollPage.tsx`): Staff compensation profiles, live clock-in/clock-out attendance punch log, and payroll period generation/settlement.
- `/crm` (`CrmAndLoyaltyPage.tsx`): Customer directory, loyalty points adjustment, and promo coupon rules.
- `/reports` (`ReportsAndExportsPage.tsx`): Date-range & branch-filtered P&L breakdown, payment tender distribution, top-selling products, and CSV downloads.
- `/pos` (`PosTerminalPage.tsx`): Inline coupon code application before payment settlement; automatic loyalty earn on paid customer orders.
- `/tables` (`TablesAndQrPage.tsx`): `Seat`, `No-Show`, and `Cancel` workflow controls on upcoming reservations.
