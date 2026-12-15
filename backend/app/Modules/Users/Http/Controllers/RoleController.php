<?php

namespace App\Modules\Users\Http\Controllers;

use App\Modules\Users\Models\Role;
use App\Services\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RoleController
{
    public function index(): JsonResponse
    {
        $roles = Role::with('permissions')->orderBy('id')->get();
        return ApiResponse::ok($roles);
    }

    public function auditLogs(Request $request): JsonResponse
    {
        $logs = DB::table('audit_logs')
            ->leftJoin('users', 'audit_logs.user_id', '=', 'users.id')
            ->select([
                'audit_logs.uuid',
                'audit_logs.action',
                'audit_logs.auditable_type',
                'audit_logs.auditable_id',
                'audit_logs.ip_address',
                'audit_logs.new_values',
                'audit_logs.created_at',
                'users.name as actor_name',
                'users.email as actor_email',
            ])
            ->orderByDesc('audit_logs.id')
            ->limit(100)
            ->get();

        return ApiResponse::ok($logs);
    }
}
