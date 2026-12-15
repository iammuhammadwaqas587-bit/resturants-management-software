<?php

namespace Tests\Feature\Phase13;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ReleaseAuditTest extends TestCase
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

    public function test_release_readiness_audit_endpoint(): void
    {
        $ctx = $this->bootstrapAndAuth();

        // Public readiness check
        $publicRes = $this->getJson('/api/v1/system/readiness')
            ->assertOk()
            ->json('data');

        $this->assertEquals(100, $publicRes['readiness_score']);
        $this->assertEquals('1.0.0-commercial-release', $publicRes['release_version']);
        $this->assertTrue($publicRes['compliance']['pci_dss_aligned']);
        $this->assertTrue($publicRes['compliance']['offline_first_certified']);
        $this->assertNotEmpty($publicRes['security_checks']);
        $this->assertNotEmpty($publicRes['performance_checks']);
        $this->assertNotEmpty($publicRes['hardware_checks']);

        // Authenticated audit endpoint
        $authRes = $this->getJson('/api/v1/system/release-audit', $ctx['headers'])
            ->assertOk()
            ->json('data');

        $this->assertEquals(100, $authRes['readiness_score']);
        $this->assertCount(8, $authRes['security_checks']);
    }
}
