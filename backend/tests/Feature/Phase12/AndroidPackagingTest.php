<?php

namespace Tests\Feature\Phase12;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AndroidPackagingTest extends TestCase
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

    public function test_android_flavors_and_artifact_downloads(): void
    {
        $ctx = $this->bootstrapAndAuth();

        $res = $this->getJson('/api/v1/android/flavors', $ctx['headers'])
            ->assertOk()
            ->json('data');

        $this->assertCount(4, $res['flavors']);
        $keys = collect($res['flavors'])->pluck('key')->all();
        $this->assertEquals(['pos', 'kds', 'waiter', 'customer'], $keys);

        // Download artifacts for pos flavor
        $this->get('/api/v1/android/artifacts/pos/capacitor_config', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="capacitor.config.pos.json"');

        $this->get('/api/v1/android/artifacts/pos/network_security', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="network_security_config.xml"');

        $this->get('/api/v1/android/artifacts/kds/manifest', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="AndroidManifest.kds.xml"');

        $this->get('/api/v1/android/artifacts/waiter/build_script', $ctx['headers'])
            ->assertOk()
            ->assertHeader('Content-Disposition', 'attachment; filename="build-waiter.sh"');
    }
}
