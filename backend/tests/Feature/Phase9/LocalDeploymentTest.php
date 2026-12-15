<?php

namespace Tests\Feature\Phase9;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class LocalDeploymentTest extends TestCase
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
            'branch_id' => $res->json('data.restaurant.branches.0.id'),
        ];
    }

    public function test_lan_network_config_tls_rotation_and_device_revocation(): void
    {
        $ctx = $this->bootstrapAndAuth();

        $net = $this->getJson('/api/v1/deployment/network', $ctx['headers'])
            ->assertOk()
            ->json('data');

        $initialFingerprint = $net['config']['ca_fingerprint_sha256'];
        $this->assertNotEmpty($initialFingerprint);

        // Reject invalid hostname / directive injection attempt
        $this->putJson('/api/v1/deployment/network', [
            'branch_id' => $ctx['branch_id'],
            'local_domain' => 'bad; include /etc/passwd;',
            'local_server_ip' => '192.168.10.50',
            'https_port' => 443,
            'ws_port' => 8080,
            'mdns_enabled' => true,
            'split_dns_enabled' => true,
            'tls_enabled' => true,
        ], $ctx['headers'])->assertStatus(422);

        $updated = $this->putJson('/api/v1/deployment/network', [
            'branch_id' => $ctx['branch_id'],
            'local_domain' => 'harbor.restaurant.local',
            'local_server_ip' => '192.168.50.10',
            'https_port' => 8443,
            'ws_port' => 8080,
            'mdns_enabled' => true,
            'split_dns_enabled' => true,
            'tls_enabled' => true,
            'upstream_dns' => '1.1.1.1, 9.9.9.9',
            'rotate_ca' => true,
        ], $ctx['headers'])->assertOk()->json('data');

        $this->assertNotSame($initialFingerprint, $updated['config']['ca_fingerprint_sha256']);
        $this->assertStringContainsString('192.168.50.10 harbor.restaurant.local', $updated['templates']['hosts_entries']);

        // Register & revoke a LAN POS tablet
        $device = $this->postJson('/api/v1/deployment/devices/register', [
            'branch_id' => $ctx['branch_id'],
            'device_uuid' => 'tablet-pos-001',
            'device_name' => 'Bar iPad POS 1',
            'device_role' => 'pos',
            'platform' => 'pwa',
        ], $ctx['headers'])->assertStatus(201)->json('data');

        $this->patchJson("/api/v1/deployment/devices/{$device['uuid']}/revoke", [], $ctx['headers'])
            ->assertOk();

        // Revoked device is blocked from re-registering with same UUID
        $this->postJson('/api/v1/deployment/devices/register', [
            'branch_id' => $ctx['branch_id'],
            'device_uuid' => 'tablet-pos-001',
            'device_name' => 'Bar iPad POS 1',
            'device_role' => 'pos',
            'platform' => 'pwa',
        ], $ctx['headers'])->assertStatus(403);
    }
}
