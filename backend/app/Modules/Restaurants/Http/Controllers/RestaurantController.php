<?php

namespace App\Modules\Restaurants\Http\Controllers;

use App\Modules\Restaurants\Models\Restaurant;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class RestaurantController
{
    public function show(Request $request): JsonResponse
    {
        $restaurant = Restaurant::with(['settings', 'branches'])->findOrFail($request->user()->restaurant_id);
        return ApiResponse::ok($restaurant);
    }

    public function update(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:160'],
            'phone' => ['sometimes', 'string', 'max:40'],
            'email' => ['nullable', 'email', 'max:160'],
            'currency_code' => ['sometimes', 'string', 'size:3'],
            'currency_symbol' => ['sometimes', 'string', 'max:8'],
            'timezone' => ['sometimes', 'timezone'],
            'default_tax_rate' => ['sometimes', 'numeric', 'min:0', 'max:100'],
            'tax_inclusive' => ['sometimes', 'boolean'],
            'service_charge_rate' => ['sometimes', 'numeric', 'min:0', 'max:100'],
            'settings.receipt_header' => ['nullable', 'string', 'max:500'],
            'settings.receipt_footer' => ['nullable', 'string', 'max:500'],
            'settings.auto_backup_enabled' => ['sometimes', 'boolean'],
            'settings.backup_frequency' => ['sometimes', 'in:hourly,daily,weekly'],
            'settings.cloud_sync_enabled' => ['sometimes', 'boolean'],
        ]);

        $user = $request->user();
        $restaurant = Restaurant::with('settings')->findOrFail($user->restaurant_id);
        $old = $restaurant->toArray();

        $restaurant->fill(collect($validated)->except('settings')->toArray())->save();
        if (isset($validated['settings']) && $restaurant->settings) {
            $restaurant->settings->update($validated['settings']);
        }

        AuditLogger::record('restaurant.updated', $user->id, $user->default_branch_id, Restaurant::class, $restaurant->id, $old, $restaurant->fresh('settings')->toArray(), $request);

        return ApiResponse::ok($restaurant->fresh(['settings', 'branches']));
    }
}
