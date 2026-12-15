<?php

namespace Tests\Feature\Phase4;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class OrderEngineTest extends TestCase
{
    use RefreshDatabase;

    public function test_customer_qr_order_creates_immutable_snapshots_and_respects_idempotency(): void
    {
        $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'Order House',
                'address_line_1' => '10 Kitchen Lane',
                'city' => 'Austin',
                'country_code' => 'US',
                'phone' => '+15125550199',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Chicago',
                'default_tax_rate' => 10,
                'tax_inclusive' => false,
                'service_charge_rate' => 5,
            ],
            'branch' => [
                'name' => 'Main Floor',
                'code' => 'MAIN',
                'floors' => [['name' => 'Dining Room', 'table_count' => 3]],
            ],
            'kitchen_stations' => ['Hot Grill', 'Bar'],
            'owner' => [
                'name' => 'Chef Owner',
                'email' => 'owner@orderhouse.local',
                'password' => 'StrongPass#2026',
                'pin' => '4545',
            ],
        ])->assertCreated();

        $token = $this->postJson('/api/v1/auth/login', [
            'email' => 'owner@orderhouse.local',
            'password' => 'StrongPass#2026',
        ])->json('data.token');

        $menuId = $this->withToken($token)->postJson('/api/v1/menu', ['name' => 'Dinner'])->json('data.id');
        $catId = $this->withToken($token)->postJson('/api/v1/menu/categories', [
            'menu_id' => $menuId,
            'name' => 'Mains',
        ])->json('data.id');

        $modGroupId = $this->withToken($token)->postJson('/api/v1/modifier-groups', [
            'name' => 'Cooking Temp',
            'is_required' => true,
            'min_selections' => 1,
            'max_selections' => 1,
            'modifiers' => [
                ['name' => 'Medium Rare', 'price_delta' => 0],
                ['name' => 'Truffle Butter', 'price_delta' => 4],
            ],
        ])->json('data.id');

        $modId = DB::table('modifiers')->where('modifier_group_id', $modGroupId)->where('name', 'Truffle Butter')->value('id');

        $productId = $this->withToken($token)->postJson('/api/v1/products', [
            'category_id' => $catId,
            'name' => 'Ribeye Steak',
            'sku' => 'STK-01',
            'base_price' => 30,
            'modifier_group_ids' => [$modGroupId],
        ])->assertCreated()->json('data.id');

        $qrToken = DB::table('table_qr_codes')->where('is_active', true)->value('qr_token');
        $join = $this->postJson("/api/v1/table-sessions/join/{$qrToken}", ['guest_label' => 'Sam'])
            ->assertCreated();
        $guestToken = $join->json('data.guest_token');

        $orderRes = $this->withHeaders([
            'X-Table-Session-Token' => $guestToken,
            'Idempotency-Key' => 'idem-order-1',
        ])->postJson('/api/v1/customer/orders', [
            'items' => [
                ['product_id' => $productId, 'quantity' => 1, 'modifier_ids' => [$modId]],
            ],
        ])->assertCreated();

        $orderUuid = $orderRes->json('data.uuid');
        $this->assertEquals(34.0, $orderRes->json('data.subtotal'));
        $this->assertEquals(3.4, $orderRes->json('data.tax_total'));
        $this->assertEquals(1.7, $orderRes->json('data.service_charge_total'));
        $this->assertEquals(39.1, $orderRes->json('data.grand_total'));

        // Replay with identical Idempotency-Key returns same order without duplicating
        $replay = $this->withHeaders([
            'X-Table-Session-Token' => $guestToken,
            'Idempotency-Key' => 'idem-order-1',
        ])->postJson('/api/v1/customer/orders', [
            'items' => [
                ['product_id' => $productId, 'quantity' => 1, 'modifier_ids' => [$modId]],
            ],
        ])->assertOk();

        $this->assertEquals($orderUuid, $replay->json('data.uuid'));
        $this->assertEquals(1, DB::table('orders')->count());

        // Later menu price change does NOT mutate historical order item snapshot
        $this->withToken($token)->putJson("/api/v1/products/{$productId}", [
            'name' => 'Ribeye Steak',
            'sku' => 'STK-01',
            'base_price' => 55,
        ])->assertOk();

        $fetched = $this->withToken($token)->getJson("/api/v1/orders/{$orderUuid}")->assertOk();
        $this->assertEquals(30.0, $fetched->json('data.items.0.unit_price'));
        $this->assertEquals(39.1, $fetched->json('data.grand_total'));
    }
}
