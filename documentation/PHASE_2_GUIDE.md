# Phase 2 Verification & Execution Guide

## 1. Interactive Preview (Admin -> Menu & Catalog)
1. Sign in as an Owner, Administrator, Branch Manager, or Kitchen Manager (roles with `menu.manage`).
2. Navigate to **Menu & Catalog** in the sidebar.
3. Open **Menus & Categories**:
   - Create a Menu (e.g., `All-Day Dining`), then add Top-Level Categories (e.g., `Burgers`, `Wood-Fired Pizza`, `Beverages`) and optional Subcategories.
4. Open **Modifier Groups**:
   - Create reusable groups (e.g., `Cheese & Add-Ons` with min `0`, max `3`, or `Cooking Temperature` marked Required with min `1`, max `1`).
5. Open **Products**:
   - Click **Add Product**, assign Category, Kitchen Station, Base / Dine-In / Takeaway / Delivery prices, Prep Time, Dietary flags, Allergens, Variations, Modifier Groups, and optional Schedule window.
   - Test the 1-click **Sold Out / Restock** toggle in the catalog table and confirm persistence across reloads.

## 2. External Laravel + MySQL Verification
```bash
cd backend
php artisan migrate --seed --seeder=AllergensSeeder
php artisan test tests/Feature/Phase2/MenuAndProductTest.php
```
