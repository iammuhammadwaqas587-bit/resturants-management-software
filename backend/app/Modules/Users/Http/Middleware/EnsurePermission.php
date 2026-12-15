<?php

namespace App\Modules\Users\Http\Middleware;

use App\Services\ApiResponse;
use Closure;
use Illuminate\Http\Request;

class EnsurePermission
{
    public function handle(Request $request, Closure $next, string $permission): mixed
    {
        $user = $request->user();
        if (! $user) {
            return ApiResponse::error('UNAUTHENTICATED', 'Authentication is required.', [], 401);
        }

        $branchId = $request->header('X-Branch-Id') ? (int) $request->header('X-Branch-Id') : $user->default_branch_id;

        if (! $user->hasPermission($permission, $branchId)) {
            return ApiResponse::error(
                'FORBIDDEN',
                'You do not have permission to perform this action.',
                ['required_permission' => $permission],
                403
            );
        }

        return $next($request);
    }
}
