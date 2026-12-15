<?php

namespace Tests\Feature\Phase7;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class InventoryAndProcurementTest extends TestCase
{
    use RefreshDatabase;

    private function bootstrapAndGetToken(): string
    {
        $res = $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'Harbor Kitchen',
                'address_line_1' => '250 Dockside Rd',
                'city' => 'Seattle',
                'country_code' => 'US',
                'phone' => '+12065550101',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Los_Angeles',
                'default_tax_rate' => 10.0,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => [
                'name' => 'Waterfront Main',
                'code' => 'MAIN',
                'floors' => [['name' => 'Main Floor', 'table_count' => 2]],
            ],
            'kitchen_stations' => ['Main Kitchen'],
            'wifi' => ['ssid' => 'HarborWiFi', 'password' => 'Pass1234'],
            'owner' => [
                'name' => 'Ops Owner',
                'email' => 'owner@harborkitchen.local',
                'password' => 'StrongPass123!',
                'pin' => '1234',
            ],
        ]);
        $res->assertCreated();
        return $res->json('data.token');
    }

    public function test_recipe_deduction_on_order_void_restore_and_grn_weighted_cost(): void
    {
        $token = $this->bootstrapAndGetToken();

        $menuId = $this->withToken($token)->postJson('/api/v1/menu', ['name' => 'All Day'])->json('data.id');
        $catId = $this->withToken($token)->postJson('/api/v1/menu/categories', ['menu_id' => $menuId, 'name' => 'Burgers'])->json('data.id');
        $product = $this->withToken($token)->postJson('/api/v1/products', [
            'category_id' => $catId,
            'name' => 'Classic Beef Burger',
            'sku' => 'BRG-1',
            'base_price' => 16.00,
        ])->assertCreated()->json('data');

        $beef = $this->withToken($token)->postJson('/api/v1/inventory/ingredients', [
            'name' => 'Ground Beef',
            'sku' => 'ING-BEEF',
            'category' => 'meat',
            'base_unit' => 'kg',
            'current_stock' => 10,
            'par_level' => 15,
            'reorder_point' => 3,
            'unit_cost' => 12.00,
        ])->assertCreated()->json('data');

        // 250g per burger = 0.25 kg
        $this->withToken($token)->postJson('/api/v1/inventory/recipes', [
            'product_id' => $product['id'],
            'yield_quantity' => 1,
            'items' => [
                [
                    'ingredient_id' => $beef['id'],
                    'quantity_required' => 250,
                    'unit' => 'g',
                    'wastage_factor_pct' => 0,
                ],
            ],
        ])->assertCreated();

        // Order 4 burgers -> deducts 1.0 kg (10 -> 9 kg)
        $orderRes = $this->withToken($token)->postJson('/api/v1/orders', [
            'order_type' => 'takeaway',
            'items' => [['product_id' => $product['id'], 'quantity' => 4]],
        ])->assertCreated();
        $orderUuid = $orderRes->json('data.uuid');
        $orderItemId = $orderRes->json('data.items.0.id');

        $this->assertEquals(9.0, (float) DB::table('ingredients')->where('id', $beef['id'])->value('current_stock'));

        // Void item -> restores 1.0 kg back to 10 kg
        $this->withToken($token)->postJson("/api/v1/orders/{$orderUuid}/items/{$orderItemId}/cancel", [
            'reason' => 'Guest changed order',
        ])->assertOk();
        $this->assertEquals(10.0, (float) DB::table('ingredients')->where('id', $beef['id'])->value('current_stock'));

        // Supplier + PO + Goods Receipt (10 kg @ $14.00 -> weighted average $13.00, stock 20 kg)
        $supplier = $this->withToken($token)->postJson('/api/v1/procurement/suppliers', [
            'name' => 'Prime Meats Co.',
            'phone' => '+12065559999',
        ])->assertCreated()->json('data');

        $po = $this->withToken($token)->postJson('/api/v1/procurement/purchase-orders', [
            'supplier_id' => $supplier['id'],
            'items' => [
                ['ingredient_id' => $beef['id'], 'quantity_ordered' => 10, 'unit_cost' => 14.00],
            ],
        ])->assertCreated()->json('data');

        $this->withToken($token)->postJson("/api/v1/procurement/purchase-orders/{$po['uuid']}/receive", [
            'supplier_invoice_number' => 'SUP-901',
            'items' => [
                [
                    'purchase_order_item_id' => $po['items'][0]['id'],
                    'quantity_received' => 10,
                    'unit_cost' => 14.00,
                    'batch_number' => 'B-2026-01',
                ],
            ],
        ])->assertCreated();

        $this->assertEquals(20.0, (float) DB::table('ingredients')->where('id', $beef['id'])->value('current_stock'));
        $this->assertEquals(13.0, (float) DB::table('ingredients')->where('id', $beef['id'])->value('unit_cost'));
        $this->assertSame('received', DB::table('purchase_orders')->where('id', $po['id'])->value('status'));

        // Log 1 kg wastage -> stock drops to 19 kg
        $this->withToken($token)->postJson('/api/v1/inventory/wastage', [
            'ingredient_id' => $beef['id'],
            'quantity' => 1.0,
            'reason' => 'spoiled',
            'notes' => 'Trimmed batch',
        ])->assertCreated();

        $this->assertEquals(19.0, (float) DB::table('ingredients')->where('id', $beef['id'])->value('current_stock'));
    }

    public function test_accountant_can_view_inventory_but_cannot_adjust_stock(): void
    {
        $ownerToken = $this->bootstrapAndGetToken();

        $this->withToken($ownerToken)->postJson('/api/v1/staff', [
            'name' => 'Alex Accountant',
            'email' => 'acc@harborkitchen.local',
            'password' => 'StrongPass123!',
            'role_slug' => 'accountant',
        ])->assertCreated();

        $accToken = $this->postJson('/api/v1/auth/login', [
            'email' => 'acc@harborkitchen.local',
            'password' => 'StrongPass123!',
        ])->assertOk()->json('data.token');

        $this->withToken($accToken)->getJson('/api/v1/inventory/ingredients')->assertOk();
        $this->withToken($accToken)->postJson('/api/v1/inventory/ingredients', [
            'name' => 'Salt',
            'sku' => 'SALT-1',
            'category' => 'dry_goods',
            'base_unit' => 'kg',
            'unit_cost' => 2.0,
        ])->assertStatus(403);
    }
}
