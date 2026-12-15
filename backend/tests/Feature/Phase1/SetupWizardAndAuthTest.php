<?php

namespace Tests\Feature\Phase1;

use Database\Seeders\RolesAndPermissionsSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class SetupWizardAndAuthTest extends TestCase
{
    use RefreshDatabase;

    public function test_setup_wizard_bootstraps_installation_once_and_enforces_rbac(): void
    {
        $this->seed(RolesAndPermissionsSeeder::class);

        $statusResponse = $this->getJson('/api/v1/auth/setup-wizard/status');
        $statusResponse->assertOk()->assertJsonPath('data.setup_completed', false);

        $bootstrapPayload = [
            'restaurant' => [
                'name' => 'Harbor Bistro',
                'address_line_1' => '42 Pier Avenue',
                'city' => 'Seattle',
                'country_code' => 'US',
                'phone' => '+1-206-555-0142',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Los_Angeles',
                'default_tax_rate' => 10.1,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => [
                'name' => 'Waterfront Flagship',
                'code' => 'MAIN',
                'floors' => [['name' => 'Main Dining', 'table_count' => 6]],
            ],
            'kitchen_stations' => ['Main Kitchen', 'Grill', 'Bar'],
            'owner' => [
                'name' => 'Elena Vance',
                'email' => 'elena@harborbistro.local',
                'password' => 'StrongPass!2026',
                'pin' => '4821',
            ],
        ];

        $bootstrap = $this->postJson('/api/v1/auth/setup-wizard/bootstrap', $bootstrapPayload);
        $bootstrap->assertCreated()
            ->assertJsonPath('data.installation.setup_completed', true)
            ->assertJsonPath('data.restaurant.name', 'Harbor Bistro');

        $ownerToken = $bootstrap->json('data.token');

        // Re-running bootstrap must fail with 409 Conflict
        $this->postJson('/api/v1/auth/setup-wizard/bootstrap', $bootstrapPayload)->assertStatus(409);

        // Create a Cashier staff member as Owner
        $createCashier = $this->withToken($ownerToken)->postJson('/api/v1/staff', [
            'name' => 'Marcus Reed',
            'email' => 'marcus@harborbistro.local',
            'password' => 'CashierPass!2026',
            'pin' => '1937',
            'role_slug' => 'cashier',
        ]);
        $createCashier->assertCreated();

        // Cashier logs in with PIN
        $pinLogin = $this->postJson('/api/v1/auth/pin-login', ['pin' => '1937']);
        $pinLogin->assertOk();
        $cashierToken = $pinLogin->json('data.token');

        // Cashier must be denied settings.manage / staff.manage (403 Forbidden)
        $this->withToken($cashierToken)->getJson('/api/v1/staff')->assertForbidden();
        $this->withToken($cashierToken)->putJson('/api/v1/restaurant', ['name' => 'Hacked'])->assertForbidden();
    }
}
