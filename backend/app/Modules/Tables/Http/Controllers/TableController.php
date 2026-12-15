<?php

namespace App\Modules\Tables\Http\Controllers;

use App\Modules\Restaurants\Models\Branch;
use App\Modules\Tables\Models\Floor;
use App\Modules\Tables\Models\RestaurantTable;
use App\Modules\Tables\Models\TableQrCode;
use App\Modules\Tables\Models\TableReservation;
use App\Modules\Tables\Models\TableSession;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class TableController
{
    public function floors(Request $request): JsonResponse
    {
        $branchId = $request->integer('branch_id') ?: $request->user()->default_branch_id;
        $floors = Floor::query()
            ->where('branch_id', $branchId)
            ->with(['tables.activeQr', 'tables.activeSession.guests'])
            ->orderBy('sort_order')
            ->get();

        return ApiResponse::ok($floors);
    }

    public function storeFloor(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'branch_id' => ['required', 'integer', 'exists:branches,id'],
            'name' => ['required', 'string', 'max:80'],
        ]);

        $actor = $request->user();
        Branch::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['branch_id']);

        $floor = Floor::create([
            'uuid' => (string) Str::uuid(),
            'branch_id' => $validated['branch_id'],
            'name' => $validated['name'],
            'sort_order' => Floor::where('branch_id', $validated['branch_id'])->count() + 1,
            'is_active' => true,
        ]);

        AuditLogger::record('floor.created', $actor->id, $floor->branch_id, Floor::class, $floor->id, null, $floor->toArray(), $request);

        return ApiResponse::ok($floor->load('tables'), [], 201);
    }

    public function storeTable(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'branch_id' => ['required', 'integer', 'exists:branches,id'],
            'floor_id' => ['required', 'integer', 'exists:restaurant_floors,id'],
            'table_number' => ['required', 'string', 'max:24'],
            'name' => ['nullable', 'string', 'max:80'],
            'capacity' => ['required', 'integer', 'min:1', 'max:40'],
        ]);

        $actor = $request->user();
        Floor::where('branch_id', $validated['branch_id'])->findOrFail($validated['floor_id']);

        $table = DB::transaction(function () use ($validated) {
            $table = RestaurantTable::create([
                'uuid' => (string) Str::uuid(),
                'branch_id' => $validated['branch_id'],
                'floor_id' => $validated['floor_id'],
                'table_number' => strtoupper($validated['table_number']),
                'name' => $validated['name'] ?? ('Table ' . strtoupper($validated['table_number'])),
                'capacity' => $validated['capacity'],
                'status' => 'available',
                'is_active' => true,
            ]);

            TableQrCode::create([
                'table_id' => $table->id,
                'qr_token' => bin2hex(random_bytes(24)),
                'is_active' => true,
            ]);

            return $table;
        });

        AuditLogger::record('table.created', $actor->id, $table->branch_id, RestaurantTable::class, $table->id, null, $table->toArray(), $request);

        return ApiResponse::ok($table->load(['activeQr', 'activeSession']), [], 201);
    }

    public function rotateQr(Request $request, int $id): JsonResponse
    {
        $actor = $request->user();
        $table = RestaurantTable::findOrFail($id);

        $qr = DB::transaction(function () use ($table) {
            TableQrCode::where('table_id', $table->id)->update(['is_active' => false]);
            return TableQrCode::create([
                'table_id' => $table->id,
                'qr_token' => bin2hex(random_bytes(24)),
                'is_active' => true,
                'rotated_at' => now(),
            ]);
        });

        AuditLogger::record('table.qr_rotated', $actor->id, $table->branch_id, RestaurantTable::class, $table->id, null, null, $request);

        return ApiResponse::ok($qr);
    }

    public function updateStatus(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'status' => ['required', 'in:available,occupied,bill_requested,cleaning,reserved'],
        ]);

        $actor = $request->user();
        $table = RestaurantTable::findOrFail($id);
        $old = ['status' => $table->status];
        $table->update(['status' => $validated['status']]);

        AuditLogger::record('table.status_updated', $actor->id, $table->branch_id, RestaurantTable::class, $table->id, $old, ['status' => $table->status], $request);

        return ApiResponse::ok($table->fresh(['activeQr', 'activeSession.guests']));
    }

    public function transfer(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'from_table_id' => ['required', 'integer', 'exists:restaurant_tables,id'],
            'to_table_id' => ['required', 'integer', 'different:from_table_id', 'exists:restaurant_tables,id'],
        ]);

        $actor = $request->user();

        $session = DB::transaction(function () use ($validated) {
            $from = RestaurantTable::findOrFail($validated['from_table_id']);
            $to = RestaurantTable::findOrFail($validated['to_table_id']);
            $session = TableSession::where('table_id', $from->id)->where('status', 'active')->firstOrFail();

            if (TableSession::where('table_id', $to->id)->where('status', 'active')->exists()) {
                abort(422, 'Target table already has an active session.');
            }

            $session->update(['table_id' => $to->id]);
            $from->update(['status' => 'cleaning', 'merged_group_uuid' => null]);
            $to->update(['status' => 'occupied']);

            return $session->fresh(['table', 'guests']);
        });

        AuditLogger::record('table.transferred', $actor->id, $session->branch_id, TableSession::class, $session->id, null, $validated, $request);

        return ApiResponse::ok($session);
    }

    public function merge(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'primary_table_id' => ['required', 'integer', 'exists:restaurant_tables,id'],
            'table_ids' => ['required', 'array', 'min:1'],
            'table_ids.*' => ['integer', 'exists:restaurant_tables,id'],
        ]);

        $actor = $request->user();
        $mergeGroupUuid = (string) Str::uuid();

        $session = DB::transaction(function () use ($validated, $mergeGroupUuid, $actor) {
            $primary = RestaurantTable::findOrFail($validated['primary_table_id']);
            $session = TableSession::firstOrCreate(
                ['table_id' => $primary->id, 'status' => 'active'],
                [
                    'uuid' => (string) Str::uuid(),
                    'branch_id' => $primary->branch_id,
                    'opened_by_user_id' => $actor->id,
                    'session_code' => strtoupper(Str::random(6)),
                    'opened_at' => now(),
                    'expires_at' => now()->addHours(8),
                ]
            );

            $mergedIds = array_values(array_unique(array_merge($session->merged_table_ids ?? [], $validated['table_ids'])));
            $session->update(['merged_table_ids' => $mergedIds]);
            $primary->update(['status' => 'occupied', 'merged_group_uuid' => $mergeGroupUuid]);

            RestaurantTable::whereIn('id', $validated['table_ids'])->update([
                'status' => 'occupied',
                'merged_group_uuid' => $mergeGroupUuid,
            ]);

            return $session->fresh(['table', 'guests']);
        });

        AuditLogger::record('table.merged', $actor->id, $session->branch_id, TableSession::class, $session->id, null, $validated, $request);

        return ApiResponse::ok($session);
    }

    public function split(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'table_id' => ['required', 'integer', 'exists:restaurant_tables,id'],
        ]);

        $actor = $request->user();
        $table = RestaurantTable::findOrFail($validated['table_id']);

        DB::transaction(function () use ($table) {
            $sessions = TableSession::where('status', 'active')->get();
            foreach ($sessions as $s) {
                $merged = $s->merged_table_ids ?? [];
                if (in_array($table->id, $merged, true)) {
                    $s->update(['merged_table_ids' => array_values(array_diff($merged, [$table->id]))]);
                }
            }
            $table->update(['status' => 'available', 'merged_group_uuid' => null]);
        });

        AuditLogger::record('table.split', $actor->id, $table->branch_id, RestaurantTable::class, $table->id, null, null, $request);

        return ApiResponse::ok($table->fresh());
    }

    public function reservations(Request $request): JsonResponse
    {
        $branchId = $request->integer('branch_id') ?: $request->user()->default_branch_id;
        $list = TableReservation::where('branch_id', $branchId)->orderBy('reserved_for')->get();
        return ApiResponse::ok($list);
    }

    public function storeReservation(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'branch_id' => ['required', 'integer', 'exists:branches,id'],
            'table_id' => ['nullable', 'integer', 'exists:restaurant_tables,id'],
            'guest_name' => ['required', 'string', 'max:120'],
            'guest_phone' => ['required', 'string', 'max:40'],
            'party_size' => ['required', 'integer', 'min:1', 'max:30'],
            'reserved_for' => ['required', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $reservation = TableReservation::create(array_merge($validated, [
            'uuid' => (string) Str::uuid(),
            'status' => 'confirmed',
        ]));

        return ApiResponse::ok($reservation, [], 201);
    }

    public function updateReservationStatus(Request $request, string $uuid): JsonResponse
    {
        $validated = $request->validate([
            'status' => ['required', 'in:confirmed,seated,cancelled,no_show'],
        ]);

        $reservation = TableReservation::where('uuid', $uuid)->firstOrFail();
        $reservation->update(['status' => $validated['status']]);

        if ($reservation->table_id) {
            $table = RestaurantTable::find($reservation->table_id);
            if ($table) {
                if ($validated['status'] === 'seated') {
                    $table->update(['status' => 'occupied']);
                } elseif (in_array($validated['status'], ['cancelled', 'no_show'], true) && $table->status === 'reserved') {
                    $table->update(['status' => 'available']);
                }
            }
        }

        return ApiResponse::ok($reservation->fresh());
    }
}
