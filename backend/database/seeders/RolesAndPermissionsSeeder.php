<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class RolesAndPermissionsSeeder extends Seeder
{
    public function run(): void
    {
        $permissions = [
            ['key' => 'orders.view', 'group' => 'Orders', 'description' => 'View restaurant orders'],
            ['key' => 'orders.create', 'group' => 'Orders', 'description' => 'Create dine-in and takeaway orders'],
            ['key' => 'orders.update', 'group' => 'Orders', 'description' => 'Update order items and status'],
            ['key' => 'orders.cancel', 'group' => 'Orders', 'description' => 'Cancel orders or individual items'],
            ['key' => 'orders.refund', 'group' => 'Orders', 'description' => 'Issue order refunds'],
            ['key' => 'menu.manage', 'group' => 'Menu', 'description' => 'Manage menus, categories, products, and modifiers'],
            ['key' => 'tables.manage', 'group' => 'Tables', 'description' => 'Manage floors, tables, QR tokens, and sessions'],
            ['key' => 'kitchen.view', 'group' => 'Kitchen', 'description' => 'Access Kitchen Display System tickets'],
            ['key' => 'kitchen.update', 'group' => 'Kitchen', 'description' => 'Update ticket preparation statuses'],
            ['key' => 'inventory.view', 'group' => 'Inventory', 'description' => 'View ingredients, batches, and stock ledger'],
            ['key' => 'inventory.manage', 'group' => 'Inventory', 'description' => 'Record stock adjustments, wastage, and purchase orders'],
            ['key' => 'payments.view', 'group' => 'Payments', 'description' => 'View payments, invoices, and cashier shifts'],
            ['key' => 'payments.manage', 'group' => 'Payments', 'description' => 'Process POS payments and manage cashier shifts'],
            ['key' => 'staff.manage', 'group' => 'Staff', 'description' => 'Create and manage staff accounts and role assignments'],
            ['key' => 'crm.manage', 'group' => 'CRM', 'description' => 'Manage customers, loyalty, coupons, and reservations'],
            ['key' => 'finance.manage', 'group' => 'Finance', 'description' => 'Manage expenses, salaries, and financial ledgers'],
            ['key' => 'reports.view', 'group' => 'Reports', 'description' => 'View and export sales, inventory, and P&L reports'],
            ['key' => 'settings.manage', 'group' => 'Settings', 'description' => 'Configure restaurant settings, backups, and cloud sync'],
        ];

        $now = now();
        foreach ($permissions as $perm) {
            DB::table('permissions')->updateOrInsert(
                ['key' => $perm['key']],
                array_merge($perm, ['created_at' => $now, 'updated_at' => $now])
            );
        }

        $allKeys = array_column($permissions, 'key');

        $roles = [
            'owner' => ['name' => 'Owner', 'description' => 'Full installation authority', 'perms' => $allKeys],
            'administrator' => ['name' => 'Administrator', 'description' => 'System and operations administrator', 'perms' => $allKeys],
            'branch_manager' => [
                'name' => 'Branch Manager',
                'description' => 'Branch operations, staff, menu, and reporting',
                'perms' => ['orders.view', 'orders.create', 'orders.update', 'orders.cancel', 'orders.refund', 'menu.manage', 'tables.manage', 'kitchen.view', 'inventory.view', 'inventory.manage', 'payments.view', 'payments.manage', 'staff.manage', 'crm.manage', 'reports.view'],
            ],
            'supervisor' => [
                'name' => 'Supervisor',
                'description' => 'Floor shift supervision, cancellations, and POS overrides',
                'perms' => ['orders.view', 'orders.create', 'orders.update', 'orders.cancel', 'tables.manage', 'kitchen.view', 'payments.view', 'payments.manage', 'reports.view'],
            ],
            'cashier' => [
                'name' => 'Cashier',
                'description' => 'POS checkout, cash drawer, shifts, and receipts',
                'perms' => ['orders.view', 'orders.create', 'orders.update', 'payments.view', 'payments.manage', 'tables.manage'],
            ],
            'waiter' => [
                'name' => 'Waiter',
                'description' => 'Table service, customer requests, and order entry',
                'perms' => ['orders.view', 'orders.create', 'orders.update', 'tables.manage'],
            ],
            'kitchen_manager' => [
                'name' => 'Kitchen Manager',
                'description' => 'KDS coordination, prep times, and kitchen stock',
                'perms' => ['orders.view', 'kitchen.view', 'kitchen.update', 'inventory.view', 'inventory.manage', 'menu.manage'],
            ],
            'chef' => [
                'name' => 'Chef',
                'description' => 'Kitchen station display and ticket preparation',
                'perms' => ['kitchen.view', 'kitchen.update'],
            ],
            'inventory_manager' => [
                'name' => 'Inventory Manager',
                'description' => 'Ingredients, recipes, suppliers, and purchase orders',
                'perms' => ['inventory.view', 'inventory.manage', 'reports.view'],
            ],
            'accountant' => [
                'name' => 'Accountant',
                'description' => 'Payments reconciliation, expenses, taxes, and P&L',
                'perms' => ['payments.view', 'finance.manage', 'reports.view', 'inventory.view'],
            ],
            'marketing_manager' => [
                'name' => 'Marketing Manager',
                'description' => 'CRM, loyalty rewards, coupons, and campaigns',
                'perms' => ['crm.manage', 'reports.view'],
            ],
        ];

        $permIdsByKey = DB::table('permissions')->pluck('id', 'key');

        foreach ($roles as $slug => $meta) {
            $existing = DB::table('roles')->where('slug', $slug)->first();
            if ($existing) {
                $roleId = $existing->id;
            } else {
                $roleId = DB::table('roles')->insertGetId([
                    'uuid' => (string) Str::uuid(),
                    'slug' => $slug,
                    'name' => $meta['name'],
                    'description' => $meta['description'],
                    'is_system' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }

            foreach ($meta['perms'] as $permKey) {
                if (isset($permIdsByKey[$permKey])) {
                    DB::table('role_permissions')->updateOrInsert([
                        'role_id' => $roleId,
                        'permission_id' => $permIdsByKey[$permKey],
                    ]);
                }
            }
        }
    }
}
