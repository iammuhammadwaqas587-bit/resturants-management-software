<?php

namespace Tests\Feature\Phase11;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CloudSyncAndBackupTest extends TestCase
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

    public function test_cloud_registration_encrypted_backup_and_sync_push(): void
    {
        $ctx = $this->bootstrapAndAuth();

        $status = $this->getJson('/api/v1/cloud/sync/status', $ctx['headers'])
            ->assertOk()
            ->json('data');

        $this->assertFalse($status['cloud_registered']);

        // Register with cloud backup service
        $this->postJson('/api/v1/cloud/sync/register', ['cloud_api_token' => 'secret_cloud_token_123456'], $ctx['headers'])
            ->assertOk();

        // Create encrypted cloud backup
        $backup = $this->postJson('/api/v1/cloud/backups', [], $ctx['headers'])
            ->assertStatus(201)
            ->json('data');

        $this->assertTrue($backup['is_encrypted']);
        $this->assertNotEmpty($backup['checksum_sha256']);

        // Push sync mutations
        $syncRes = $this->postJson('/api/v1/cloud/sync/push', [
            'mutations' => [
                [
                    'mutation_id' => 'mut-001',
                    'entity_type' => 'Order',
                    'entity_id' => 101,
                    'action' => 'create',
                    'payload' => ['order_number' => 'ORD-1001', 'grand_total' => 45.00],
                ],
            ],
        ], $ctx['headers'])->assertOk()->json('data');

        $this->assertEquals(1, $syncRes['applied_count']);
    }
}
