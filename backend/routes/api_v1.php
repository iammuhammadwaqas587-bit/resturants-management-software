<?php

use App\Modules\Branches\Http\Controllers\BranchController;
use App\Modules\CRM\Http\Controllers\CrmController;
use App\Modules\Finance\Http\Controllers\FinanceController;
use App\Modules\HR\Http\Controllers\HrController;
use App\Modules\Inventory\Http\Controllers\InventoryController;
use App\Modules\Kitchen\Http\Controllers\KitchenDisplayController;
use App\Modules\Menus\Http\Controllers\MenuController;
use App\Modules\Orders\Http\Controllers\CustomerOrderController;
use App\Modules\Orders\Http\Controllers\OrderController;
use App\Modules\Payments\Http\Controllers\CashierShiftController;
use App\Modules\Payments\Http\Controllers\PaymentController;
use App\Modules\Procurement\Http\Controllers\ProcurementController;
use App\Modules\Products\Http\Controllers\ModifierGroupController;
use App\Modules\Products\Http\Controllers\ProductController;
use App\Modules\Reports\Http\Controllers\ReportController;
use App\Modules\Restaurants\Http\Controllers\RestaurantController;
use App\Modules\Restaurants\Http\Controllers\SetupWizardController;
use App\Modules\Settings\Http\Controllers\AndroidPackagingController;
use App\Modules\Settings\Http\Controllers\DesktopShellController;
use App\Modules\Settings\Http\Controllers\LocalDeploymentController;
use App\Modules\Settings\Http\Controllers\ReleaseAuditController;
use App\Modules\Settings\Http\Controllers\SystemHealthController;
use App\Modules\Sync\Http\Controllers\CloudSyncController;
use App\Modules\Tables\Http\Controllers\TableController;
use App\Modules\Tables\Http\Controllers\TableSessionController;
use App\Modules\Tables\Http\Controllers\WifiSettingController;
use App\Modules\Users\Http\Controllers\AuthController;
use App\Modules\Users\Http\Controllers\RoleController;
use App\Modules\Users\Http\Controllers\StaffController;
use App\Modules\Waiters\Http\Controllers\WaiterDashboardController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    // Public Setup & Health Endpoints
    Route::get('/system/health', [SystemHealthController::class, 'health']);
    Route::get('/system/readiness', [ReleaseAuditController::class, 'readiness']);
    Route::get('/auth/setup-wizard/status', [SetupWizardController::class, 'status']);
    Route::post('/auth/setup-wizard/bootstrap', [SetupWizardController::class, 'bootstrap'])
        ->middleware('throttle:10,1');

    // Public Staff Auth Endpoints
    Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:15,1');
    Route::post('/auth/pin-login', [AuthController::class, 'pinLogin'])->middleware('throttle:20,1');

    // Public Guest QR Table Session & Ordering Endpoints (LAN-accessible)
    Route::post('/table-sessions/join/{qrToken}', [TableSessionController::class, 'joinByQr'])
        ->middleware('throttle:30,1');
    Route::post('/table-sessions/request', [TableSessionController::class, 'raiseRequest'])
        ->middleware('throttle:30,1');
    Route::get('/customer/menu/{qrToken}', [CustomerOrderController::class, 'menu'])
        ->middleware('throttle:60,1');
    Route::get('/customer/orders', [CustomerOrderController::class, 'sessionOrders'])
        ->middleware('throttle:60,1');
    Route::post('/customer/orders', [CustomerOrderController::class, 'store'])
        ->middleware('throttle:30,1');

    // Authenticated Staff Endpoints
    Route::middleware('auth:sanctum')->group(function () {
        Route::get('/auth/me', [AuthController::class, 'me']);
        Route::post('/auth/logout', [AuthController::class, 'logout']);

        Route::get('/restaurant', [RestaurantController::class, 'show']);
        Route::put('/restaurant', [RestaurantController::class, 'update'])
            ->middleware('permission:settings.manage');
        Route::get('/restaurant/wifi', [WifiSettingController::class, 'show']);
        Route::put('/restaurant/wifi', [WifiSettingController::class, 'update'])
            ->middleware('permission:settings.manage');

        Route::get('/branches', [BranchController::class, 'index']);
        Route::post('/branches', [BranchController::class, 'store'])
            ->middleware('permission:settings.manage');

        Route::get('/staff', [StaffController::class, 'index'])
            ->middleware('permission:staff.manage');
        Route::post('/staff', [StaffController::class, 'store'])
            ->middleware('permission:staff.manage');
        Route::patch('/staff/{id}/status', [StaffController::class, 'updateStatus'])
            ->middleware('permission:staff.manage');

        Route::get('/roles', [RoleController::class, 'index'])
            ->middleware('permission:staff.manage');
        Route::get('/audit-logs', [RoleController::class, 'auditLogs'])
            ->middleware('permission:settings.manage');

        // Phase 2: Menus, Categories, Products, Variations & Modifiers
        Route::get('/menu/catalog', [MenuController::class, 'catalog']);
        Route::get('/menu/allergens', [ProductController::class, 'allergens']);
        Route::get('/menu', [MenuController::class, 'index'])->middleware('permission:menu.manage');
        Route::post('/menu', [MenuController::class, 'store'])->middleware('permission:menu.manage');
        Route::post('/menu/categories', [MenuController::class, 'storeCategory'])->middleware('permission:menu.manage');

        Route::get('/products', [ProductController::class, 'index']);
        Route::post('/products', [ProductController::class, 'store'])->middleware('permission:menu.manage');
        Route::put('/products/{id}', [ProductController::class, 'update'])->middleware('permission:menu.manage');
        Route::patch('/products/{id}/availability', [ProductController::class, 'toggleAvailability'])
            ->middleware('permission:menu.manage');

        Route::get('/modifier-groups', [ModifierGroupController::class, 'index']);
        Route::post('/modifier-groups', [ModifierGroupController::class, 'store'])->middleware('permission:menu.manage');

        // Phase 3: Tables, Floors, QR Codes, Reservations & Table Sessions
        Route::get('/tables/floors', [TableController::class, 'floors']);
        Route::post('/tables/floors', [TableController::class, 'storeFloor'])->middleware('permission:tables.manage');
        Route::post('/tables', [TableController::class, 'storeTable'])->middleware('permission:tables.manage');
        Route::post('/tables/{id}/rotate-qr', [TableController::class, 'rotateQr'])->middleware('permission:tables.manage');
        Route::patch('/tables/{id}/status', [TableController::class, 'updateStatus'])->middleware('permission:tables.manage');
        Route::post('/tables/transfer', [TableController::class, 'transfer'])->middleware('permission:tables.manage');
        Route::post('/tables/merge', [TableController::class, 'merge'])->middleware('permission:tables.manage');
        Route::post('/tables/split', [TableController::class, 'split'])->middleware('permission:tables.manage');
        Route::get('/tables/reservations', [TableController::class, 'reservations'])->middleware('permission:tables.manage');
        Route::post('/tables/reservations', [TableController::class, 'storeReservation'])->middleware('permission:tables.manage');
        Route::patch('/tables/reservations/{uuid}/status', [TableController::class, 'updateReservationStatus'])->middleware('permission:tables.manage');
        Route::post('/table-sessions/{uuid}/close', [TableSessionController::class, 'close'])
            ->middleware('permission:tables.manage');

        // Phase 4: Order Management Engine & Customer Service Requests
        Route::get('/orders', [OrderController::class, 'index'])->middleware('permission:orders.view');
        Route::post('/orders', [OrderController::class, 'store'])->middleware('permission:orders.create');
        Route::get('/orders/{uuid}', [OrderController::class, 'show'])->middleware('permission:orders.view');
        Route::post('/orders/{uuid}/items', [OrderController::class, 'addItems'])->middleware('permission:orders.update');
        Route::patch('/orders/{uuid}/status', [OrderController::class, 'updateStatus'])->middleware('permission:orders.update');
        Route::post('/orders/{uuid}/items/{itemId}/cancel', [OrderController::class, 'cancelItem'])->middleware('permission:orders.cancel');
        Route::get('/customer-requests', [OrderController::class, 'customerRequests'])->middleware('permission:orders.view');
        Route::patch('/customer-requests/{uuid}', [OrderController::class, 'resolveCustomerRequest'])->middleware('permission:orders.update');

        // Phase 5: POS Checkout, Cashier Shifts, Payments, Refunds & Invoices
        Route::get('/pos/shifts', [CashierShiftController::class, 'index'])->middleware('permission:payments.view');
        Route::post('/pos/shifts/open', [CashierShiftController::class, 'open'])->middleware('permission:payments.manage');
        Route::post('/pos/shifts/{uuid}/movements', [CashierShiftController::class, 'movement'])->middleware('permission:payments.manage');
        Route::post('/pos/shifts/{uuid}/close', [CashierShiftController::class, 'close'])->middleware('permission:payments.manage');
        Route::get('/payments', [PaymentController::class, 'index'])->middleware('permission:payments.view');
        Route::post('/orders/{uuid}/pay', [PaymentController::class, 'payOrder'])->middleware('permission:payments.manage');
        Route::post('/payments/{uuid}/refund', [PaymentController::class, 'refund'])->middleware('permission:orders.refund');
        Route::get('/invoices', [PaymentController::class, 'invoices'])->middleware('permission:payments.view');

        // Phase 6: Kitchen Display System (KDS) & Waiter Dashboard
        Route::get('/kds/tickets', [KitchenDisplayController::class, 'index'])->middleware('permission:kitchen.view');
        Route::patch('/kds/tickets/{uuid}/status', [KitchenDisplayController::class, 'updateStatus'])->middleware('permission:kitchen.update');
        Route::patch('/kds/tickets/{uuid}/items/{itemId}/status', [KitchenDisplayController::class, 'updateItemStatus'])->middleware('permission:kitchen.update');
        Route::patch('/kds/tickets/{uuid}/priority', [KitchenDisplayController::class, 'updatePriority'])->middleware('permission:kitchen.update');
        Route::get('/waiter/overview', [WaiterDashboardController::class, 'overview'])->middleware('permission:orders.view');
        Route::post('/waiter/orders/{uuid}/mark-served', [WaiterDashboardController::class, 'markServed'])->middleware('permission:orders.update');

        // Phase 7: Inventory, Recipes, Stock Movement Ledger, Suppliers, POs & Wastage
        Route::get('/inventory/ingredients', [InventoryController::class, 'ingredients'])->middleware('permission:inventory.view');
        Route::post('/inventory/ingredients', [InventoryController::class, 'storeIngredient'])->middleware('permission:inventory.manage');
        Route::post('/inventory/ingredients/{uuid}/adjust', [InventoryController::class, 'adjustStock'])->middleware('permission:inventory.manage');
        Route::get('/inventory/movements', [InventoryController::class, 'movements'])->middleware('permission:inventory.view');
        Route::get('/inventory/recipes', [InventoryController::class, 'recipes'])->middleware('permission:inventory.view');
        Route::post('/inventory/recipes', [InventoryController::class, 'upsertRecipe'])->middleware('permission:inventory.manage');
        Route::get('/inventory/wastage', [InventoryController::class, 'wastage'])->middleware('permission:inventory.view');
        Route::post('/inventory/wastage', [InventoryController::class, 'storeWastage'])->middleware('permission:inventory.manage');

        Route::get('/procurement/suppliers', [ProcurementController::class, 'suppliers'])->middleware('permission:inventory.view');
        Route::post('/procurement/suppliers', [ProcurementController::class, 'storeSupplier'])->middleware('permission:inventory.manage');
        Route::get('/procurement/purchase-orders', [ProcurementController::class, 'purchaseOrders'])->middleware('permission:inventory.view');
        Route::post('/procurement/purchase-orders', [ProcurementController::class, 'storePurchaseOrder'])->middleware('permission:inventory.manage');
        Route::patch('/procurement/purchase-orders/{uuid}/status', [ProcurementController::class, 'updatePurchaseOrderStatus'])->middleware('permission:inventory.manage');
        Route::post('/procurement/purchase-orders/{uuid}/receive', [ProcurementController::class, 'receiveGoods'])->middleware('permission:inventory.manage');
        Route::get('/procurement/goods-receipts', [ProcurementController::class, 'goodsReceipts'])->middleware('permission:inventory.view');

        // Phase 8: Finance, Expenses, HR/Payroll, CRM/Loyalty & Reports
        Route::get('/finance/categories', [FinanceController::class, 'categories'])->middleware('permission:finance.manage');
        Route::post('/finance/categories', [FinanceController::class, 'storeCategory'])->middleware('permission:finance.manage');
        Route::get('/finance/expenses', [FinanceController::class, 'expenses'])->middleware('permission:finance.manage');
        Route::post('/finance/expenses', [FinanceController::class, 'storeExpense'])->middleware('permission:finance.manage');

        Route::get('/hr/profiles', [HrController::class, 'profiles'])->middleware('permission:staff.manage');
        Route::post('/hr/profiles', [HrController::class, 'upsertProfile'])->middleware('permission:staff.manage');
        Route::get('/hr/attendance', [HrController::class, 'attendance'])->middleware('permission:staff.manage');
        Route::post('/hr/attendance/clock-in', [HrController::class, 'clockIn'])->middleware('permission:staff.manage');
        Route::post('/hr/attendance/{uuid}/clock-out', [HrController::class, 'clockOut'])->middleware('permission:staff.manage');
        Route::get('/hr/payroll', [HrController::class, 'payrollRuns'])->middleware('permission:finance.manage');
        Route::post('/hr/payroll/generate', [HrController::class, 'generatePayroll'])->middleware('permission:finance.manage');
        Route::post('/hr/payroll/{uuid}/pay', [HrController::class, 'payPayroll'])->middleware('permission:finance.manage');

        Route::get('/crm/customers', [CrmController::class, 'customers'])->middleware('permission:crm.manage');
        Route::post('/crm/customers', [CrmController::class, 'storeCustomer'])->middleware('permission:crm.manage');
        Route::get('/crm/customers/{uuid}/transactions', [CrmController::class, 'customerTransactions'])->middleware('permission:crm.manage');
        Route::post('/crm/customers/{uuid}/loyalty', [CrmController::class, 'adjustLoyalty'])->middleware('permission:crm.manage');
        Route::get('/crm/coupons', [CrmController::class, 'coupons'])->middleware('permission:crm.manage');
        Route::post('/crm/coupons', [CrmController::class, 'storeCoupon'])->middleware('permission:crm.manage');
        Route::patch('/crm/coupons/{uuid}/toggle', [CrmController::class, 'toggleCoupon'])->middleware('permission:crm.manage');
        Route::post('/orders/{uuid}/apply-coupon', [CrmController::class, 'applyCouponToOrder'])->middleware('permission:payments.manage');

        Route::get('/reports/summary', [ReportController::class, 'summary'])->middleware('permission:reports.view');
        Route::get('/reports/export', [ReportController::class, 'exportCsv'])->middleware('permission:reports.view');

        // Phase 9: Local Server Deployment, Split-Horizon DNS/LAN TLS & LAN Device Registry
        Route::get('/deployment/network', [LocalDeploymentController::class, 'network'])->middleware('permission:settings.manage');
        Route::put('/deployment/network', [LocalDeploymentController::class, 'updateNetwork'])->middleware('permission:settings.manage');
        Route::post('/deployment/devices/register', [LocalDeploymentController::class, 'registerDevice']);
        Route::patch('/deployment/devices/{uuid}/revoke', [LocalDeploymentController::class, 'revokeDevice'])->middleware('permission:settings.manage');
        Route::get('/deployment/artifacts/{artifact}', [LocalDeploymentController::class, 'downloadArtifact'])->middleware('permission:settings.manage');

        // Phase 10: Electron Desktop Shell & Windows Installer Artifacts
        Route::get('/desktop/shell-info', [DesktopShellController::class, 'shellInfo'])->middleware('permission:settings.manage');
        Route::get('/desktop/artifacts/{artifact}', [DesktopShellController::class, 'downloadArtifact'])->middleware('permission:settings.manage');

        // Phase 11: Cloud Backup, Restore, Outbox Sync & Conflict Resolution
        Route::get('/cloud/sync/status', [CloudSyncController::class, 'status'])->middleware('permission:settings.manage');
        Route::post('/cloud/sync/register', [CloudSyncController::class, 'register'])->middleware('permission:settings.manage');
        Route::post('/cloud/backups', [CloudSyncController::class, 'createBackup'])->middleware('permission:settings.manage');
        Route::post('/cloud/sync/push', [CloudSyncController::class, 'syncPush'])->middleware('permission:settings.manage');
        Route::patch('/cloud/sync/conflicts/{uuid}/resolve', [CloudSyncController::class, 'resolveConflict'])->middleware('permission:settings.manage');

        // Phase 12: Capacitor Android Packaging (Customer, Waiter, Kitchen, POS APKs)
        Route::get('/android/flavors', [AndroidPackagingController::class, 'flavors'])->middleware('permission:settings.manage');
        Route::get('/android/artifacts/{flavor}/{artifact}', [AndroidPackagingController::class, 'downloadArtifact'])->middleware('permission:settings.manage');

        // Phase 13: Commercial Release Verification & Security Audit
        Route::get('/system/release-audit', [ReleaseAuditController::class, 'readiness'])->middleware('permission:settings.manage');
    });
});
