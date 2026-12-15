<?php

namespace Tests\Feature\Phase6;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

class KdsAndWaiterTest extends TestCase
{
    use RefreshDatabase;

    private function bootstrapAndGetToken(): string
    {
        $res = $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'Copper Bistro',
                'address_line_1' => '100 Market Way',
                'city' => 'Austin',
                'country_code' => 'US',
                'phone' => '+15125550199',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Chicago',
                'default_tax_rate' => 8.25,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => [
                'name' => 'Main Kitchen Branch',
                'code' => 'MAIN',
                'floors' => [['name' => 'Dining Hall', 'table_count' => 3]],
            ],
            'kitchen_stations' => ['Grill', 'Drinks'],
            'wifi' => ['ssid' => 'BistroGuest', 'password' => 'Pass1234'],
            'owner' => [
                'name' => 'Chef Owner',
                'email' => 'owner@copperbistro.local',
                'password' => 'StrongPass123!',
                'pin' => '1234',
            ],
        ]);
        $res->assertCreated();
        return $res->json('data.token');
    }

    public function test_kds_station_routing_progression_recall_and_waiter_serve(): void
    {
        Event::fake();
        $token = $this->bootstrapAndGetToken();

        $menuId = $this->withToken($token)->postJson('/api/v1/menu', ['name' => 'Dinner'])->json('data.id');
        $catId = $this->withToken($token)->postJson('/api/v1/menu/categories', ['menu_id' => $menuId, 'name' => 'Plates'])->json('data.id');

        $stations = DB::table('kitchen_stations')->pluck('id', 'name');
        $grillId = $stations['Grill'];

        $product = $this->withToken($token)->postJson('/api/v1/products', [
            'category_id' => $catId,
            'name' => 'Ribeye Steak',
            'sku' => 'STEAK-1',
            'base_price' => 32.00,
            'kitchen_station_ids' => [$grillId],
        ])->assertCreated()->json('data');

        $tableId = DB::table('restaurant_tables')->value('id');
        $orderRes = $this->withToken($token)->postJson('/api/v1/orders', [
            'order_type' => 'dine_in',
            'table_id' => $tableId,
            'items' => [['product_id' => $product['id'], 'quantity' => 1]],
        ])->assertCreated();

        $orderUuid = $orderRes->json('data.uuid');

        // Filter by station
        $kdsList = $this->withToken($token)->getJson("/api/v1/kds/tickets?station_id={$grillId}")->assertOk();
        $this->assertCount(1, $kdsList->json('data'));
        $ticketUuid = $kdsList->json('data.0.uuid');

        // Start preparing -> syncs parent order
        $this->withToken($token)->patchJson("/api/v1/kds/tickets/{$ticketUuid}/status", [
            'status' => 'preparing',
        ])->assertOk();
        $this->assertSame('preparing', DB::table('orders')->where('uuid', $orderUuid)->value('status'));

        // Rush priority bump
        $this->withToken($token)->patchJson("/api/v1/kds/tickets/{$ticketUuid}/priority", [
            'priority' => 1,
        ])->assertOk();
        $this->assertSame(1, (int) DB::table('kitchen_tickets')->where('uuid', $ticketUuid)->value('priority'));

        // Mark ready -> syncs parent order to ready
        $this->withToken($token)->patchJson("/api/v1/kds/tickets/{$ticketUuid}/status", [
            'status' => 'ready',
        ])->assertOk();
        $this->assertSame('ready', DB::table('orders')->where('uuid', $orderUuid)->value('status'));

        // Waiter dashboard shows ready order
        $waiterOverview = $this->withToken($token)->getJson('/api/v1/waiter/overview')->assertOk();
        $this->assertCount(1, $waiterOverview->json('data.ready_orders'));

        // Waiter marks order served
        $this->withToken($token)->postJson("/api/v1/waiter/orders/{$orderUuid}/mark-served")
            ->assertOk()
            ->assertJsonPath('data.status', 'served');

        // Kitchen recall brings served ticket back to preparing
        $this->withToken($token)->patchJson("/api/v1/kds/tickets/{$ticketUuid}/status", [
            'status' => 'preparing',
            'recall' => true,
        ])->assertOk();
        $this->assertNotNull(DB::table('kitchen_tickets')->where('uuid', $ticketUuid)->value('recalled_at'));
    }

    public function test_waiter_cannot_mutate_kitchen_tickets_without_kitchen_update_permission(): void
    {
        $ownerToken = $this->bootstrapAndGetToken();

        $this->withToken($ownerToken)->postJson('/api/v1/staff', [
            'name' => 'Sam Waiter',
            'email' => 'waiter@copperbistro.local',
            'password' => 'StrongPass123!',
            'role_slug' => 'waiter',
        ])->assertCreated();

        $waiterToken = $this->postJson('/api/v1/auth/login', [
            'email' => 'waiter@copperbistro.local',
            'password' => 'StrongPass123!',
        ])->assertOk()->json('data.token');

        $this->withToken($waiterToken)->getJson('/api/v1/waiter/overview')->assertOk();
        $this->withToken($waiterToken)->getJson('/api/v1/kds/tickets')->assertStatus(403);
    }
}
