<?php

namespace App\Modules\Tables\Http\Controllers;

use App\Modules\Tables\Models\WifiSetting;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;

class WifiSettingController
{
    public function show(Request $request): JsonResponse
    {
        $branchId = $request->integer('branch_id') ?: $request->user()->default_branch_id;
        $wifi = WifiSetting::where('branch_id', $branchId)->first();

        return ApiResponse::ok($wifi ? [
            'branch_id' => $wifi->branch_id,
            'ssid' => $wifi->ssid,
            'password' => $wifi->encrypted_password ? Crypt::decryptString($wifi->encrypted_password) : '',
            'security_type' => $wifi->security_type,
            'show_on_qr_menu' => $wifi->show_on_qr_menu,
        ] : null);
    }

    public function update(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'branch_id' => ['required', 'integer', 'exists:branches,id'],
            'ssid' => ['required', 'string', 'max:64'],
            'password' => ['nullable', 'string', 'max:128'],
            'security_type' => ['required', 'in:WPA2,WPA3,nopass'],
            'show_on_qr_menu' => ['required', 'boolean'],
        ]);

        $actor = $request->user();
        $wifi = WifiSetting::updateOrCreate(
            ['branch_id' => $validated['branch_id']],
            [
                'ssid' => $validated['ssid'],
                'encrypted_password' => ! empty($validated['password'])
                    ? Crypt::encryptString($validated['password'])
                    : null,
                'security_type' => $validated['security_type'],
                'show_on_qr_menu' => $validated['show_on_qr_menu'],
            ]
        );

        AuditLogger::record('wifi.updated', $actor->id, $wifi->branch_id, WifiSetting::class, $wifi->id, null, [
            'ssid' => $wifi->ssid,
            'show_on_qr_menu' => $wifi->show_on_qr_menu,
        ], $request);

        return ApiResponse::ok([
            'branch_id' => $wifi->branch_id,
            'ssid' => $wifi->ssid,
            'password' => $validated['password'] ?? '',
            'security_type' => $wifi->security_type,
            'show_on_qr_menu' => $wifi->show_on_qr_menu,
        ]);
    }
}
