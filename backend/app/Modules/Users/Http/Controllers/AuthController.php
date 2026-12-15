<?php

namespace App\Modules\Users\Http\Controllers;

use App\Modules\Restaurants\Models\InstallationRegistry;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Users\Models\User;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;

class AuthController
{
    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
            'device_name' => ['nullable', 'string', 'max:80'],
        ]);

        $user = User::where('email', strtolower($validated['email']))->first();

        if (! $user || ! Hash::check($validated['password'], $user->password)) {
            AuditLogger::record('auth.login_failed', null, null, User::class, null, null, ['email' => $validated['email']], $request);
            return ApiResponse::error('INVALID_CREDENTIALS', 'Invalid email or password.', [], 401);
        }

        if (! $user->is_active) {
            return ApiResponse::error('ACCOUNT_DISABLED', 'This staff account is deactivated.', [], 403);
        }

        return $this->issueTokenResponse($user, $validated['device_name'] ?? 'admin-web', $request);
    }

    public function pinLogin(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'pin' => ['required', 'string', 'min:4', 'max:8'],
            'branch_id' => ['nullable', 'integer'],
            'device_name' => ['nullable', 'string', 'max:80'],
        ]);

        $candidates = User::query()
            ->where('is_active', true)
            ->whereNotNull('pin_hash')
            ->when($validated['branch_id'] ?? null, fn ($q, $b) => $q->where('default_branch_id', $b))
            ->get();

        $matchedUser = $candidates->first(fn (User $u) => Hash::check($validated['pin'], (string) $u->pin_hash));

        if (! $matchedUser) {
            return ApiResponse::error('INVALID_PIN', 'PIN code was not recognized for an active staff member.', [], 401);
        }

        return $this->issueTokenResponse($matchedUser, $validated['device_name'] ?? 'pos-terminal', $request);
    }

    public function me(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $restaurant = Restaurant::with(['settings', 'branches'])->find($user->restaurant_id);
        $installation = InstallationRegistry::first();

        return ApiResponse::ok([
            'user' => $this->serializeUser($user),
            'restaurant' => $restaurant,
            'installation' => $installation,
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $user->currentAccessToken()?->delete();
        AuditLogger::record('auth.logout', $user->id, $user->default_branch_id, User::class, $user->id, null, null, $request);

        return ApiResponse::ok(['logged_out' => true]);
    }

    private function issueTokenResponse(User $user, string $deviceName, Request $request): JsonResponse
    {
        $user->forceFill(['last_login_at' => now()])->save();
        $token = $user->createToken($deviceName)->plainTextToken;
        $restaurant = Restaurant::with(['settings', 'branches'])->find($user->restaurant_id);

        AuditLogger::record('auth.login', $user->id, $user->default_branch_id, User::class, $user->id, null, ['device' => $deviceName], $request);

        return ApiResponse::ok([
            'token' => $token,
            'user' => $this->serializeUser($user),
            'restaurant' => $restaurant,
        ]);
    }

    private function serializeUser(User $user): array
    {
        $user->loadMissing('roles');

        return [
            'id' => $user->id,
            'uuid' => $user->uuid,
            'name' => $user->name,
            'email' => $user->email,
            'phone' => $user->phone,
            'is_owner' => $user->is_owner,
            'is_active' => $user->is_active,
            'default_branch_id' => $user->default_branch_id,
            'roles' => $user->roles->map(fn ($r) => [
                'id' => $r->id,
                'slug' => $r->slug,
                'name' => $r->name,
                'branch_id' => $r->pivot->branch_id,
            ])->values(),
            'permissions' => $user->permissionKeys($user->default_branch_id)->values(),
        ];
    }
}
