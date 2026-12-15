<?php

namespace Tests\Feature\Phase10;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DesktopShellTest extends TestCase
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
            'headers' => ['Authorization' => "Bearer {$token}"],
        ];
    }

    public function test_desktop_shell_info_and_artifact_downloads(): void
    {
        $ctx = $this->bootstrapAndAuth();

        $info = $this->getJson('/api/v1/desktop/shell-info', $ctx['headers'])
            ->assertOk()
            ->json('data');

        $this->assertTrue($info['electron_supported']);
        $this->assertStringContainsString('SmartRestaurantOS', $info['windows_service_command']);
        $this->assertStringContainsString('SmartRestaurantSetup.exe', $info['nsis_config_preview']);

        $this->get('/api/v1/desktop/artifacts/service_script', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="windows-service-manager.ps1"');

        $this->get('/api/v1/desktop/artifacts/nsis_script', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="SmartRestaurantSetup.nsi"');

        $this->get('/api/v1/desktop/artifacts/electron_config', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="electron-builder.json"');
    }
}
