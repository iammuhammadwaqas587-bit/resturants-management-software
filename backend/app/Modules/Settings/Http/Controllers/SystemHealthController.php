<?php

namespace App\Modules\Settings\Http\Controllers;

use App\Modules\Restaurants\Models\InstallationRegistry;
use App\Services\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class SystemHealthController
{
    public function health(): JsonResponse
    {
        $dbConnected = false;
        try {
            DB::select('SELECT 1');
            $dbConnected = true;
        } catch (\Throwable) {
            $dbConnected = false;
        }

        $registry = InstallationRegistry::first();

        return ApiResponse::ok([
            'status' => $dbConnected ? 'healthy' : 'degraded',
            'database_connected' => $dbConnected,
            'setup_completed' => (bool) $registry?->setup_completed,
            'installation_uuid' => $registry?->installation_uuid,
            'app_version' => $registry?->app_version ?? '1.0.0',
            'local_mode' => true,
        ]);
    }
}
