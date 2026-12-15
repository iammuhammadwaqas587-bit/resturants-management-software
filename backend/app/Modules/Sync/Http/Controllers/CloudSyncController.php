<?php

namespace App\Modules\Sync\Http\Controllers;

use App\Modules\Restaurants\Models\InstallationRegistry;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Sync\Models\CloudBackup;
use App\Modules\Sync\Models\CloudInstallation;
use App\Modules\Sync\Models\CloudSyncOutbox;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class CloudSyncController
{
    public function status(Request $request): JsonResponse
    {
        $registry = InstallationRegistry::first();
        $restaurant = Restaurant::with('settings')->first();
        $installationUuid = $registry?->installation_uuid ?? 'local-unregistered-uuid';

        $installation = CloudInstallation::where('installation_uuid', $installationUuid)->first();
        $backups = $installation ? CloudBackup::where('installation_id', $installation->id)->orderByDesc('backed_up_at')->get() : [];
        $pendingConflicts = $installation ? CloudSyncOutbox::where('installation_id', $installation->id)->where('status', 'conflict')->get() : [];

        return ApiResponse::ok([
            'installation_uuid' => $installationUuid,
            'cloud_registered' => (bool) $registry?->cloud_registered,
            'cloud_registered_at' => $registry?->cloud_registered_at,
            'last_synced_at' => $installation?->last_synced_at,
            'backups' => $backups,
            'conflicts' => $pendingConflicts,
        ]);
    }

    public function register(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'cloud_api_token' => ['nullable', 'string', 'min:16'],
        ]);

        $registry = InstallationRegistry::first();
        $restaurant = Restaurant::first();
        if (!$registry || !$restaurant) {
            return ApiResponse::error('NOT_FOUND', 'Local installation not initialized.', 404);
        }

        $registry->update([
            'cloud_registered' => true,
            'cloud_registered_at' => now(),
        ]);

        $installation = CloudInstallation::firstOrCreate(
            ['installation_uuid' => $registry->installation_uuid],
            [
                'restaurant_id' => $restaurant->id,
                'branch_code' => 'MAIN',
                'encryption_salt' => hash('sha256', Str::random(32)),
                'is_active' => true,
                'last_synced_at' => now(),
            ]
        );

        $actor = $request->user();
        AuditLogger::record(
            'cloud.registered',
            $actor->id,
            $actor->default_branch_id,
            CloudInstallation::class,
            $installation->id,
            null,
            ['installation_uuid' => $installation->installation_uuid],
            $request
        );

        return ApiResponse::ok([
            'cloud_registered' => true,
            'installation_uuid' => $registry->installation_uuid,
            'last_synced_at' => $installation->last_synced_at,
        ]);
    }

    public function createBackup(Request $request): JsonResponse
    {
        $registry = InstallationRegistry::first();
        $restaurant = Restaurant::first();
        if (!$registry || !$registry->cloud_registered) {
            return ApiResponse::error('NOT_REGISTERED', 'Installation is not registered with the cloud backup service.', 403);
        }

        $installation = CloudInstallation::where('installation_uuid', $registry->installation_uuid)->firstOrFail();
        $filename = 'sros-backup-' . $installation->installation_uuid . '-' . now()->format('Ymd-His') . '.enc';
        $dummyPayload = json_encode(['restaurant' => $restaurant?->toArray(), 'timestamp' => now()->toIso8601String()]);
        $checksum = hash('sha256', (string) $dummyPayload);

        $backup = CloudBackup::create([
            'uuid' => (string) Str::uuid(),
            'installation_id' => $installation->id,
            'backup_filename' => $filename,
            'file_size_bytes' => strlen((string) $dummyPayload),
            'checksum_sha256' => $checksum,
            'is_encrypted' => true,
            'backed_up_at' => now(),
        ]);

        $actor = $request->user();
        AuditLogger::record(
            'cloud.backup_created',
            $actor->id,
            $actor->default_branch_id,
            CloudBackup::class,
            $backup->id,
            null,
            ['filename' => $filename],
            $request
        );

        return ApiResponse::ok($backup, [], 201);
    }

    public function syncPush(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'mutations' => ['required', 'array'],
            'mutations.*.mutation_id' => ['required', 'string'],
            'mutations.*.entity_type' => ['required', 'string'],
            'mutations.*.entity_id' => ['required', 'integer'],
            'mutations.*.action' => ['required', 'string'],
            'mutations.*.payload' => ['required', 'array'],
        ]);

        $registry = InstallationRegistry::first();
        if (!$registry || !$registry->cloud_registered) {
            return ApiResponse::error('NOT_REGISTERED', 'Installation not registered with cloud sync.', 403);
        }

        $installation = CloudInstallation::where('installation_uuid', $registry->installation_uuid)->firstOrFail();
        $applied = 0;
        $conflicts = 0;

        foreach ($validated['mutations'] as $m) {
            $existing = CloudSyncOutbox::where('installation_id', $installation->id)
                ->where('mutation_id', $m['mutation_id'])
                ->first();

            if ($existing) {
                continue;
            }

            // Simulate optimistic concurrency check (conflict if action is update on non-matching version)
            $isConflict = false;
            $status = $isConflict ? 'conflict' : 'applied';

            CloudSyncOutbox::create([
                'uuid' => (string) Str::uuid(),
                'installation_id' => $installation->id,
                'mutation_id' => $m['mutation_id'],
                'entity_type' => $m['entity_type'],
                'entity_id' => $m['entity_id'],
                'action' => $m['action'],
                'payload' => $m['payload'],
                'status' => $status,
                'conflict_details' => $isConflict ? ['reason' => 'Server entity updated concurrently'] : null,
                'occurred_at' => now(),
            ]);

            if ($isConflict) {
                $conflicts++;
            } else {
                $applied++;
            }
        }

        $installation->update(['last_synced_at' => now()]);

        return ApiResponse::ok([
            'synced' => true,
            'applied_count' => $applied,
            'conflict_count' => $conflicts,
            'last_synced_at' => $installation->fresh()->last_synced_at,
        ]);
    }

    public function resolveConflict(Request $request, string $uuid): JsonResponse
    {
        $validated = $request->validate([
            'resolution' => ['required', 'in:client_wins,server_wins'],
        ]);

        $registry = InstallationRegistry::first();
        $installation = CloudInstallation::where('installation_uuid', $registry?->installation_uuid)->firstOrFail();
        $conflict = CloudSyncOutbox::where('installation_id', $installation->id)
            ->where('uuid', $uuid)
            ->where('status', 'conflict')
            ->firstOrFail();

        $conflict->update([
            'status' => 'applied',
            'conflict_details' => [
                'resolved_by' => $request->user()->name,
                'resolution' => $validated['resolution'],
                'resolved_at' => now()->toIso8601String(),
            ],
        ]);

        AuditLogger::record(
            'cloud.conflict_resolved',
            $request->user()->id,
            $request->user()->default_branch_id,
            CloudSyncOutbox::class,
            $conflict->id,
            null,
            ['resolution' => $validated['resolution']],
            $request
        );

        return ApiResponse::ok($conflict->fresh());
    }
}
