<?php

namespace Tests\Feature\Phase5;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PosAndPaymentTest extends TestCase
{
    use RefreshDatabase;

    public function test_split_tender_payment_issues_invoice_and_reconciles_cashier_shift(): void
    {
        $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'POS Bistro',
                'address_line_1' => '55 Commerce St',
                'city' => 'Austin',
                'country_code' => 'US',
                'phone' => '+15125550177',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Chicago',
                'default_tax_rate' => 10,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => [
                'name' => 'Main',
                'code' => 'MAIN',
                'floors' => [['name' => 'Floor 1', 'table_count' => 2]],
            ],
            'kitchen_stations' => ['Kitchen'],
            'owner' => [
                'name' => 'POS Owner',
                'email' => 'owner@posbistro.local',
                'password' => 'StrongPass#2026',
                'pin' => '9988',
            ],
        ])->assertCreated();

        $token = $this->postJson('/api/v1/auth/login', [
            'email' => 'owner@posbistro.local',
            'password' => 'StrongPass#2026',
        ])->json('data.token');

        $shiftUuid = $this->withToken($token)->postJson('/api/v1/pos/shifts/open', [
            'opening_float' => 100.00,
        ])->assertCreated()->json('data.uuid');

        $menuId = $this->withToken($token)->postJson('/api/v1/menu', ['name' => 'All Day'])->json('data.id');
        $catId = $this->withToken($token)->postJson('/api/v1/menu/categories', ['menu_id' => $menuId, 'name' => 'Bowls'])->json('data.id');
        $prodId = $this->withToken($token)->postJson('/api/v1/products', [
            'category_id' => $catId,
            'name' => 'Salmon Bowl',
            'sku' => 'BWL-01',
            'base_price' => 20.00,
        ])->json('data.id');

        // Grand total = 20 + 2 tax = 22.00
        $orderUuid = $this->withToken($token)->postJson('/api/v1/orders', [
            'order_type' => 'takeaway',
            'source' => 'pos',
            'items' => [['product_id' => $prodId, 'quantity' => 1]],
        ])->assertCreated()->json('data.uuid');

        // Split payment: $10 cash (tendered $20 -> $10 change) + $12 card
        $payRes = $this->withToken($token)->postJson("/api/v1/orders/{$orderUuid}/pay", [
            'tenders' => [
                ['payment_method' => 'cash', 'amount' => 10.00, 'tendered_amount' => 20.00],
                ['payment_method' => 'card', 'amount' => 12.00, 'reference_number' => 'AUTH-8812'],
            ],
        ])->assertCreated();

        $this->assertEquals('paid', $payRes->json('data.order.payment_status'));
        $this->assertNotNull($payRes->json('data.invoice.invoice_number'));

        $closed = $this->withToken($token)->postJson("/api/v1/pos/shifts/{$shiftUuid}/close", [
            'counted_cash' => 110.00,
        ])->assertOk();

        $this->assertEquals(110.0, $closed->json('data.expected_cash'));
        $this->assertEquals(0.0, $closed->json('data.cash_variance'));
    }
}
