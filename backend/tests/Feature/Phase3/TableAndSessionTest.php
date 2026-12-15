<?php

namespace Tests\Feature\Phase3;

use Database\Seeders\RolesAndPermissionsSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class TableAndSessionTest extends TestCase
{
    use RefreshDatabase;

    public function test_shared_qr_table_session_and_closed_session_protection(): void
    {
        $this->seed(RolesAndPermissionsSeeder::class);

        $bootstrap = $this->postJson('/api/v1/auth/setup-wizard/bootstrap', [
            'restaurant' => [
                'name' => 'Harbor Bistro',
                'address_line_1' => '10 Dock Rd',
                'city' => 'Seattle',
                'country_code' => 'US',
                'phone' => '+1-206-555-0100',
                'currency_code' => 'USD',
                'currency_symbol' => '$',
                'timezone' => 'America/Los_Angeles',
                'default_tax_rate' => 10,
                'tax_inclusive' => false,
                'service_charge_rate' => 0,
            ],
            'branch' => [
                'name' => 'Main',
                'code' => 'MAIN',
                'floors' => [['name' => 'Patio', 'table_count' => 2]],
            ],
            'owner' => [
                'name' => 'Owner',
                'email' => 'owner@harbor.local',
                'password' => 'StrongPass!2026',
                'pin' => '4821',
            ],
        ]);
        $token = $bootstrap->json('data.token');

        $floors = $this->withToken($token)->getJson('/api/v1/tables/floors')->assertOk();
        $qrToken = $floors->json('data.0.tables.0.active_qr.qr_token');
        $this->assertNotEmpty($qrToken);

        // Two guests scan the same table QR token and share one active dining session
        $guest1 = $this->postJson("/api/v1/table-sessions/join/{$qrToken}", ['guest_label' => 'Alex'])
            ->assertCreated();
        $guest2 = $this->postJson("/api/v1/table-sessions/join/{$qrToken}", ['guest_label' => 'Sam'])
            ->assertCreated();

        $this->assertEquals($guest1->json('data.session.uuid'), $guest2->json('data.session.uuid'));
        $sessionUuid = $guest1->json('data.session.uuid');
        $guestToken = $guest1->json('data.guest_token');

        // Guest raises water request
        $this->withHeader('X-Table-Session-Token', $guestToken)
            ->postJson('/api/v1/table-sessions/request', ['request_type' => 'water'])
            ->assertCreated();

        // Staff closes the table session
        $this->withToken($token)->postJson("/api/v1/table-sessions/{$sessionUuid}/close")->assertOk();

        // Closed session must reject further guest requests
        $this->withHeader('X-Table-Session-Token', $guestToken)
            ->postJson('/api/v1/table-sessions/request', ['request_type' => 'bill'])
            ->assertStatus(409);
    }
}
