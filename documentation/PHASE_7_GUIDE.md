# SMART RESTAURANT OS — Phase 7 Guide
## Inventory, Recipes, Stock Movement Ledger, Procurement & Wastage

### Overview
Phase 7 delivers branch-level perpetual inventory control connected directly to menu recipes and live order processing:

1. **Ingredients & Par/Reorder Tracking** (`GET/POST /api/v1/inventory/ingredients`, `POST /api/v1/inventory/ingredients/{uuid}/adjust`)
   - Tracks ingredients per branch with SKU uniqueness, category (`produce`, `meat`, `dairy`, `dry_goods`, `beverage`, `packaging`, `other`), base measurement unit (`kg`, `g`, `l`, `ml`, `pcs`), par level, reorder alert threshold, and unit cost.
   - Server computes `stock_status` (`in_stock`, `low_stock`, `out_of_stock`) and total stock valuation (`stock_value`).
   - Opening stock > 0 automatically posts an immutable `opening_balance` row to `stock_movements`.

2. **Recipes (BOM) & Dish Costing** (`GET/POST /api/v1/inventory/recipes`)
   - Maps each menu product to required ingredient quantities, recipe unit, and preparation trim wastage factor `%`.
   - `InventoryService::convertUnits` handles metric conversions (`g <-> kg`, `ml <-> l`) when recipe units differ from ingredient base tracking units.
   - Server calculates `estimated_cost` per serving and `gross_margin_pct` against the menu selling price.

3. **Automatic Order Stock Deduction & Void Restoration**
   - Every item placed through Customer QR ordering, POS counter checkout, or Waiter entry invokes `deductInventoryForOrderItems`, posting `order_deduction` movements onto the branch stock ledger.
   - Cancelling an entire order or voiding an individual item invokes `restoreInventoryForCancelledItems` (`order_void_return`), returning exact recipe-adjusted quantities without editing historical deduction rows.

4. **Suppliers, Purchase Orders & Goods Receipts (GRN)** (`GET/POST /api/v1/procurement/suppliers`, `GET/POST /api/v1/procurement/purchase-orders`, `PATCH .../status`, `POST .../receive`, `GET /api/v1/procurement/goods-receipts`)
   - Supports draft/ordered PO creation, partial or full goods receipts (`GRN-...`) with batch numbers and expiry dates, and weighted moving-average `unit_cost` recalculation on stock receipt.

5. **Wastage & Immutable Stock Movement Ledger** (`GET/POST /api/v1/inventory/wastage`, `GET /api/v1/inventory/movements`)
   - Kitchen spoilage/expiry/prep-trim logging computes `estimated_cost` loss and posts a `wastage` ledger movement.
   - All read endpoints require `inventory.view` (granted to Accountant, Kitchen Manager, Inventory Manager, Branch Manager, Administrator, Owner); all mutating endpoints require `inventory.manage` (Accountant remains read-only).
