# Phase 1 Verification & Execution Guide

## 1. Interactive Preview (Node.js + Vite in Current Environment)
1. Start or open the running app on port `3000`.
2. On first launch, the **First-Run Restaurant Setup Wizard** appears automatically.
3. Complete the 5 steps (or use **Skip Optional Steps** after Step 1) to create your restaurant, primary branch, initial tables with CSPRNG QR tokens, kitchen stations, and owner account + PIN.
4. Test **Staff & Roles**:
   - Create a Cashier or Waiter account with a 4–8 digit PIN.
   - Sign out and test signing back in with the **Staff PIN Pad** or **Email & Password**.
   - Verify non-owner accounts only see permitted navigation items and receive `403 Forbidden` if calling protected admin routes.
5. Test **Branches**, **Settings**, and **Audit Logs** to confirm atomic local persistence across reloads.

## 2. Production Laravel + MySQL Verification (External PHP 8.3 + MariaDB/MySQL Environment)
Because PHP, Composer, and MySQL/MariaDB are not installed in the AI Studio preview container, run the Laravel test suite on a local workstation or CI runner:

```bash
cd backend
cp .env.example .env
composer install
php artisan key:generate
php artisan migrate --seed --seeder=RolesAndPermissionsSeeder
php artisan test tests/Feature/Phase1/SetupWizardAndAuthTest.php
```
