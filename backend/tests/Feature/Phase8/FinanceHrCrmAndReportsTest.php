<?php

namespace Tests\Feature\Phase8;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class FinanceHrCrmAndReportsTest extends TestCase
{
    use RefreshDatabase;

    private function bootstrapAndAuth(): array
    {
        $res = $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'Harbor Bistro',
                'address_line_1' => '100 Quay Rd',
                'city' => 'Boston',
                'country_code' => 'US',
                'phone' => '+15550009999',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'UTC',
                'default_tax_rate' => 10,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => ['name' => 'Main', 'code' => 'MAIN', 'floors' => [['name' => 'Dining', 'table_count' => 2]]],
            'kitchen_stations' => ['Main Kitchen'],
            'wifi' => ['ssid' => 'HarborGuest', 'password' => 'secret123'],
            'owner' => ['name' => 'Owner', 'email' => 'owner@harbor.local', 'password' => 'SecretPass123!', 'pin' => '1234'],
        ]);
        $res->assertStatus(201);
        $token = $res->json('data.access_token');
        return [
            'token' => $token,
            'headers' => ['Authorization' => "Bearer {$token}"],
            'user_id' => $res->json('data.user.id'),
            'branch_id' => $res->json('data.restaurant.branches.0.id'),
        ];
    }

    public function test_finance_hr_payroll_crm_coupon_and_pnl_reports_workflow(): void
    {
        $ctx = $this->bootstrapAndAuth();

        // 1. Finance expense category & expense entry
        $cats = $this->getJson('/api/v1/finance/categories', $ctx['headers'])->assertOk()->json('data');
        $utilId = collect($cats)->firstWhere('code', 'UTILITIES')['id'];

        $this->postJson('/api/v1/finance/expenses', [
            'branch_id' => $ctx['branch_id'],
            'expense_category_id' => $utilId,
            'vendor_name' => 'City Power Co',
            'description' => 'Monthly electricity bill',
            'amount' => 150.00,
            'payment_method' => 'bank_transfer',
        ], $ctx['headers'])->assertStatus(201);

        // 2. HR profile, attendance & payroll payment
        $this->postJson('/api/v1/hr/profiles', [
            'user_id' => $ctx['user_id'],
            'branch_id' => $ctx['branch_id'],
            'job_title' => 'General Manager',
            'employment_type' => 'full_time',
            'pay_basis' => 'monthly',
            'base_salary' => 500.00,
        ], $ctx['headers'])->assertStatus(201);

        $run = $this->postJson('/api/v1/hr/payroll/generate', [
            'branch_id' => $ctx['branch_id'],
            'period_label' => 'Dec Week 1',
            'period_start' => now()->startOfMonth()->toDateString(),
            'period_end' => now()->endOfMonth()->toDateString(),
        ], $ctx['headers'])->assertStatus(201)->json('data');

        $this->assertEquals(500.00, $run['total_net']);

        $this->postJson("/api/v1/hr/payroll/{$run['uuid']}/pay", [], $ctx['headers'])
            ->assertOk()
            ->assertJsonPath('data.status', 'paid');

        // 3. CRM customer & promo coupon applied on order
        $customer = $this->postJson('/api/v1/crm/customers', [
            'name' => 'Maya Lin',
            'phone' => '+15551112233',
            'initial_points' => 100,
        ], $ctx['headers'])->assertStatus(201)->json('data');

        $this->assertEquals(100, $customer['loyalty_points']);

        $this->postJson('/api/v1/crm/coupons', [
            'code' => 'VIP10',
            'description' => '10% Off Guest Order',
            'discount_type' => 'percentage',
            'discount_value' => 10,
            'min_order_amount' => 20,
        ], $ctx['headers'])->assertStatus(201);

        // 4. Reports summary reflects $650 operating expenses (150 utilities + 500 paid payroll)
        $summary = $this->getJson("/api/v1/reports/summary?branch_id={$ctx['branch_id']}", $ctx['headers'])
            ->assertOk()
            ->json('data');

        $this->assertEquals(650.00, $summary['costs']['operating_expenses']);
        $this->assertEquals(500.00, $summary['costs']['payroll_paid']);
    }
}
