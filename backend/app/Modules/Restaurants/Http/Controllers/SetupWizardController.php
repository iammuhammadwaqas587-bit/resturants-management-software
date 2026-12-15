<?php

namespace App\Modules\Restaurants\Http\Controllers;

use App\Modules\Restaurants\Models\Branch;
use App\Modules\Restaurants\Models\InstallationRegistry;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Restaurants\Models\RestaurantSetting;
use App\Modules\Users\Models\Role;
use App\Modules\Users\Models\User;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class SetupWizardController
{
    public function status(): JsonResponse
    {
        $registry = InstallationRegistry::first();
        $hasRestaurant = Restaurant::query()->exists();

        return ApiResponse::ok([
            'setup_completed' => (bool) ($registry?->setup_completed && $hasRestaurant),
            'installation_uuid' => $registry?->installation_uuid,
            'app_version' => $registry?->app_version ?? '1.0.0',
        ]);
    }

    public function bootstrap(Request $request): JsonResponse
    {
        $existing = InstallationRegistry::first();
        if ($existing?->setup_completed && Restaurant::query()->exists()) {
            return ApiResponse::error(
                'SETUP_ALREADY_COMPLETED',
                'This restaurant installation has already been initialized.',
                [],
                409
            );
        }

        $validated = $request->validate([
            'restaurant.name' => ['required', 'string', 'max:160'],
            'restaurant.address_line_1' => ['required', 'string', 'max:255'],
            'restaurant.city' => ['required', 'string', 'max:100'],
            'restaurant.country_code' => ['required', 'string', 'size:2'],
            'restaurant.phone' => ['required', 'string', 'max:40'],
            'restaurant.email' => ['nullable', 'email', 'max:160'],
            'restaurant.currency_code' => ['required', 'string', 'size:3'],
            'restaurant.currency_symbol' => ['required', 'string', 'max:8'],
            'restaurant.timezone' => ['required', 'timezone'],
            'restaurant.default_tax_rate' => ['required', 'numeric', 'min:0', 'max:100'],
            'restaurant.tax_inclusive' => ['required', 'boolean'],
            'restaurant.service_charge_rate' => ['required', 'numeric', 'min:0', 'max:100'],
            'branch.name' => ['required', 'string', 'max:120'],
            'branch.code' => ['required', 'string', 'max:24'],
            'branch.floors' => ['nullable', 'array'],
            'branch.floors.*.name' => ['required_with:branch.floors', 'string', 'max:80'],
            'branch.floors.*.table_count' => ['required_with:branch.floors', 'integer', 'min:0', 'max:200'],
            'kitchen_stations' => ['nullable', 'array'],
            'kitchen_stations.*' => ['string', 'max:80'],
            'wifi.ssid' => ['nullable', 'string', 'max:64'],
            'wifi.password' => ['nullable', 'string', 'max:128'],
            'settings.receipt_header' => ['nullable', 'string', 'max:500'],
            'settings.receipt_footer' => ['nullable', 'string', 'max:500'],
            'settings.printer_connection_type' => ['nullable', 'in:lan,usb,none'],
            'settings.printer_address' => ['nullable', 'string', 'max:128'],
            'settings.auto_backup_enabled' => ['nullable', 'boolean'],
            'settings.backup_frequency' => ['nullable', 'in:hourly,daily,weekly'],
            'settings.cloud_sync_enabled' => ['nullable', 'boolean'],
            'owner.name' => ['required', 'string', 'max:120'],
            'owner.email' => ['required', 'email', 'max:160'],
            'owner.password' => ['required', 'string', 'min:8'],
            'owner.pin' => ['required', 'string', 'min:4', 'max:8', 'regex:/^\d+$/'],
        ]);

        $result = DB::transaction(function () use ($validated, $request) {
            $installationUuid = (string) Str::uuid();
            $registry = InstallationRegistry::updateOrCreate(
                ['id' => 1],
                [
                    'installation_uuid' => $installationUuid,
                    'app_version' => '1.0.0',
                    'setup_completed' => true,
                    'setup_completed_at' => now(),
                ]
            );

            $rData = $validated['restaurant'];
            $restaurant = Restaurant::create([
                'uuid' => (string) Str::uuid(),
                'name' => $rData['name'],
                'address_line_1' => $rData['address_line_1'],
                'city' => $rData['city'],
                'country_code' => strtoupper($rData['country_code']),
                'phone' => $rData['phone'],
                'email' => $rData['email'] ?? null,
                'currency_code' => strtoupper($rData['currency_code']),
                'currency_symbol' => $rData['currency_symbol'],
                'timezone' => $rData['timezone'],
                'default_tax_rate' => $rData['default_tax_rate'],
                'tax_inclusive' => $rData['tax_inclusive'],
                'service_charge_rate' => $rData['service_charge_rate'],
            ]);

            $sData = $validated['settings'] ?? [];
            RestaurantSetting::create([
                'restaurant_id' => $restaurant->id,
                'receipt_header' => $sData['receipt_header'] ?? $restaurant->name,
                'receipt_footer' => $sData['receipt_footer'] ?? 'Thank you for dining with us.',
                'printer_connection_type' => $sData['printer_connection_type'] ?? 'lan',
                'printer_address' => $sData['printer_address'] ?? null,
                'auto_backup_enabled' => $sData['auto_backup_enabled'] ?? true,
                'backup_frequency' => $sData['backup_frequency'] ?? 'daily',
                'cloud_sync_enabled' => $sData['cloud_sync_enabled'] ?? false,
            ]);

            $branch = Branch::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $restaurant->id,
                'name' => $validated['branch']['name'],
                'code' => strtoupper($validated['branch']['code']),
                'address' => $rData['address_line_1'],
                'phone' => $rData['phone'],
                'timezone' => $rData['timezone'],
                'is_primary' => true,
                'is_active' => true,
            ]);

            $floors = $validated['branch']['floors'] ?? [['name' => 'Main Dining', 'table_count' => 8]];
            $tableIndex = 1;
            foreach ($floors as $idx => $floorInput) {
                $floorId = DB::table('restaurant_floors')->insertGetId([
                    'uuid' => (string) Str::uuid(),
                    'branch_id' => $branch->id,
                    'name' => $floorInput['name'],
                    'sort_order' => $idx + 1,
                    'is_active' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                for ($i = 0; $i < (int) $floorInput['table_count']; $i++) {
                    $tableId = DB::table('restaurant_tables')->insertGetId([
                        'uuid' => (string) Str::uuid(),
                        'branch_id' => $branch->id,
                        'floor_id' => $floorId,
                        'table_number' => 'T' . str_pad((string) $tableIndex, 2, '0', STR_PAD_LEFT),
                        'name' => 'Table ' . $tableIndex,
                        'capacity' => 4,
                        'status' => 'available',
                        'is_active' => true,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);

                    DB::table('table_qr_codes')->insert([
                        'table_id' => $tableId,
                        'qr_token' => bin2hex(random_bytes(24)),
                        'is_active' => true,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);

                    $tableIndex++;
                }
            }

            $stations = $validated['kitchen_stations'] ?? ['Main Kitchen', 'Grill', 'Drinks'];
            foreach ($stations as $stationName) {
                DB::table('kitchen_stations')->insert([
                    'uuid' => (string) Str::uuid(),
                    'branch_id' => $branch->id,
                    'name' => $stationName,
                    'code' => Str::upper(Str::slug($stationName, '_')),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            if (! empty($validated['wifi']['ssid'])) {
                DB::table('wifi_settings')->insert([
                    'branch_id' => $branch->id,
                    'ssid' => $validated['wifi']['ssid'],
                    'encrypted_password' => ! empty($validated['wifi']['password'])
                        ? Crypt::encryptString($validated['wifi']['password'])
                        : null,
                    'security_type' => 'WPA2',
                    'show_on_qr_menu' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            $ownerData = $validated['owner'];
            $owner = User::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $restaurant->id,
                'default_branch_id' => $branch->id,
                'name' => $ownerData['name'],
                'email' => strtolower($ownerData['email']),
                'password' => Hash::make($ownerData['password']),
                'pin_hash' => Hash::make($ownerData['pin']),
                'is_owner' => true,
                'is_active' => true,
            ]);

            $ownerRole = Role::where('slug', 'owner')->first();
            if ($ownerRole) {
                DB::table('user_roles')->insert([
                    'user_id' => $owner->id,
                    'role_id' => $ownerRole->id,
                    'branch_id' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            AuditLogger::record('installation.bootstrapped', $owner->id, $branch->id, Restaurant::class, $restaurant->id, null, [
                'installation_uuid' => $installationUuid,
                'restaurant_name' => $restaurant->name,
            ], $request);

            return [
                'installation' => $registry,
                'restaurant' => $restaurant->load(['settings', 'branches']),
                'token' => $owner->createToken('setup-wizard')->plainTextToken,
                'user' => $owner,
            ];
        });

        return ApiResponse::ok($result, [], 201);
    }
}
