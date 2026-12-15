<?php

namespace App\Modules\Tables\Http\Controllers;

use App\Modules\Restaurants\Models\Branch;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Tables\Models\SessionGuest;
use App\Modules\Tables\Models\TableQrCode;
use App\Modules\Tables\Models\TableSession;
use App\Modules\Tables\Models\WifiSetting;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class TableSessionController
{
    public function joinByQr(Request $request, string $qrToken): JsonResponse
    {
        $qr = TableQrCode::with('table.floor')->where('qr_token', $qrToken)->where('is_active', true)->first();
        if (! $qr || ! $qr->table || ! $qr->table->is_active) {
            return ApiResponse::error('INVALID_QR_TOKEN', 'This table QR code is invalid or has been rotated.', [], 404);
        }

        $validated = $request->validate([
            'guest_label' => ['nullable', 'string', 'max:80'],
        ]);

        $table = $qr->table;
        $branch = Branch::findOrFail($table->branch_id);
        $restaurant = Restaurant::findOrFail($branch->restaurant_id);
        $wifi = WifiSetting::where('branch_id', $branch->id)->where('show_on_qr_menu', true)->first();

        $result = DB::transaction(function () use ($table, $branch, $validated) {
            $session = TableSession::where('table_id', $table->id)->where('status', 'active')->first();
            if ($session && $session->expires_at && $session->expires_at->isPast()) {
                $session->update(['status' => 'expired', 'closed_at' => now()]);
                $session = null;
            }

            if (! $session) {
                $session = TableSession::create([
                    'uuid' => (string) Str::uuid(),
                    'branch_id' => $branch->id,
                    'table_id' => $table->id,
                    'session_code' => strtoupper(Str::random(6)),
                    'status' => 'active',
                    'opened_at' => now(),
                    'expires_at' => now()->addHours(8),
                ]);
                $table->update(['status' => 'occupied']);
            }

            $guestCount = SessionGuest::where('table_session_id', $session->id)->count();
            $plainGuestToken = bin2hex(random_bytes(24));

            $guest = SessionGuest::create([
                'uuid' => (string) Str::uuid(),
                'table_session_id' => $session->id,
                'guest_label' => $validated['guest_label'] ?? ('Guest ' . ($guestCount + 1)),
                'guest_token_hash' => hash('sha256', $plainGuestToken),
                'is_host' => $guestCount === 0,
                'joined_at' => now(),
                'last_seen_at' => now(),
            ]);

            return [
                'guest_token' => $plainGuestToken,
                'guest' => $guest,
                'session' => $session->fresh('guests'),
            ];
        });

        $wifiPayload = null;
        if ($wifi) {
            $wifiPayload = [
                'ssid' => $wifi->ssid,
                'security_type' => $wifi->security_type,
                'password' => $wifi->encrypted_password ? Crypt::decryptString($wifi->encrypted_password) : null,
            ];
        }

        return ApiResponse::ok([
            'restaurant' => [
                'name' => $restaurant->name,
                'currency_code' => $restaurant->currency_code,
                'currency_symbol' => $restaurant->currency_symbol,
            ],
            'branch' => [
                'uuid' => $branch->uuid,
                'name' => $branch->name,
            ],
            'table' => [
                'uuid' => $table->uuid,
                'table_number' => $table->table_number,
                'name' => $table->name,
                'floor_name' => $table->floor?->name,
            ],
            'wifi' => $wifiPayload,
            'session' => $result['session'],
            'guest' => $result['guest'],
            'guest_token' => $result['guest_token'],
        ], 201);
    }

    public function raiseRequest(Request $request): JsonResponse
    {
        $guestToken = $request->header('X-Table-Session-Token');
        if (! $guestToken) {
            return ApiResponse::error('MISSING_SESSION_TOKEN', 'Table session token is required.', [], 401);
        }

        $guest = SessionGuest::where('guest_token_hash', hash('sha256', $guestToken))->first();
        if (! $guest) {
            return ApiResponse::error('INVALID_SESSION_TOKEN', 'Guest session was not recognized.', [], 401);
        }

        $session = TableSession::findOrFail($guest->table_session_id);
        if ($session->status !== 'active' || ($session->expires_at && $session->expires_at->isPast())) {
            return ApiResponse::error('SESSION_CLOSED', 'This dining session has ended.', [], 409);
        }

        $validated = $request->validate([
            'request_type' => ['required', 'in:waiter,water,cutlery,cleaning,bill,split_bill'],
            'notes' => ['nullable', 'string', 'max:255'],
        ]);

        $reqId = DB::table('customer_requests')->insertGetId([
            'uuid' => (string) Str::uuid(),
            'branch_id' => $session->branch_id,
            'table_id' => $session->table_id,
            'table_session_id' => $session->id,
            'session_guest_id' => $guest->id,
            'request_type' => $validated['request_type'],
            'notes' => $validated['notes'] ?? null,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if (in_array($validated['request_type'], ['bill', 'split_bill'], true)) {
            DB::table('restaurant_tables')->where('id', $session->table_id)->update(['status' => 'bill_requested']);
        }

        return ApiResponse::ok(['id' => $reqId, 'status' => 'pending'], [], 201);
    }

    public function close(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $session = TableSession::where('uuid', $uuid)->firstOrFail();

        if ($session->status !== 'active') {
            return ApiResponse::error('SESSION_ALREADY_CLOSED', 'Table session is already closed.', [], 409);
        }

        DB::transaction(function () use ($session) {
            $session->update(['status' => 'closed', 'closed_at' => now()]);
            $session->table->update(['status' => 'cleaning', 'merged_group_uuid' => null]);
            if (! empty($session->merged_table_ids)) {
                DB::table('restaurant_tables')->whereIn('id', $session->merged_table_ids)->update([
                    'status' => 'cleaning',
                    'merged_group_uuid' => null,
                ]);
            }
        });

        AuditLogger::record('table_session.closed', $actor->id, $session->branch_id, TableSession::class, $session->id, null, null, $request);

        return ApiResponse::ok($session->fresh());
    }
}
