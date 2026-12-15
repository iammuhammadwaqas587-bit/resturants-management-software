<?php

namespace App\Modules\Users\Http\Controllers;

use App\Modules\Users\Models\Role;
use App\Modules\Users\Models\User;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class StaffController
{
    public function index(Request $request): JsonResponse
    {
        $staff = User::query()
            ->where('restaurant_id', $request->user()->restaurant_id)
            ->with('roles')
            ->orderByDesc('is_owner')
            ->orderBy('name')
            ->get()
            ->map(fn (User $u) => [
                'id' => $u->id,
                'uuid' => $u->uuid,
                'name' => $u->name,
                'email' => $u->email,
                'phone' => $u->phone,
                'is_owner' => $u->is_owner,
                'is_active' => $u->is_active,
                'has_pin' => $u->pin_hash !== null,
                'default_branch_id' => $u->default_branch_id,
                'last_login_at' => $u->last_login_at?->toIso8601ZuluString(),
                'roles' => $u->roles->map(fn ($r) => [
                    'id' => $r->id,
                    'slug' => $r->slug,
                    'name' => $r->name,
                    'branch_id' => $r->pivot->branch_id,
                ]),
            ]);

        return ApiResponse::ok($staff);
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:160', 'unique:users,email'],
            'phone' => ['nullable', 'string', 'max:40'],
            'password' => ['required', 'string', 'min:8'],
            'pin' => ['nullable', 'string', 'min:4', 'max:8', 'regex:/^\d+$/'],
            'role_slug' => ['required', 'string', Rule::exists('roles', 'slug')],
            'default_branch_id' => ['nullable', 'integer', 'exists:branches,id'],
        ]);

        $actor = $request->user();
        $role = Role::where('slug', $validated['role_slug'])->firstOrFail();

        $user = DB::transaction(function () use ($validated, $actor, $role) {
            $user = User::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'default_branch_id' => $validated['default_branch_id'] ?? $actor->default_branch_id,
                'name' => $validated['name'],
                'email' => strtolower($validated['email']),
                'phone' => $validated['phone'] ?? null,
                'password' => Hash::make($validated['password']),
                'pin_hash' => isset($validated['pin']) ? Hash::make($validated['pin']) : null,
                'is_owner' => false,
                'is_active' => true,
            ]);

            DB::table('user_roles')->insert([
                'user_id' => $user->id,
                'role_id' => $role->id,
                'branch_id' => $user->default_branch_id,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $user;
        });

        AuditLogger::record('staff.created', $actor->id, $user->default_branch_id, User::class, $user->id, null, [
            'email' => $user->email,
            'role' => $role->slug,
        ], $request);

        return ApiResponse::ok($user->load('roles'), [], 201);
    }

    public function updateStatus(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'is_active' => ['required', 'boolean'],
        ]);

        $actor = $request->user();
        $staff = User::where('restaurant_id', $actor->restaurant_id)->findOrFail($id);

        if ($staff->is_owner && ! $validated['is_active']) {
            return ApiResponse::error('CANNOT_DEACTIVATE_OWNER', 'The primary restaurant owner cannot be deactivated.', [], 422);
        }

        $old = ['is_active' => $staff->is_active];
        $staff->update(['is_active' => $validated['is_active']]);

        AuditLogger::record('staff.status_updated', $actor->id, $staff->default_branch_id, User::class, $staff->id, $old, ['is_active' => $staff->is_active], $request);

        return ApiResponse::ok($staff);
    }
}
