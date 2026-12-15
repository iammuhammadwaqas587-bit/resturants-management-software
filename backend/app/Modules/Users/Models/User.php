<?php

namespace App\Modules\Users\Models;

use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Support\Collection;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use HasApiTokens;

    protected $fillable = [
        'uuid',
        'restaurant_id',
        'default_branch_id',
        'name',
        'email',
        'phone',
        'password',
        'pin_hash',
        'is_owner',
        'is_active',
        'last_login_at',
    ];

    protected $hidden = [
        'password',
        'pin_hash',
    ];

    protected $casts = [
        'is_owner' => 'boolean',
        'is_active' => 'boolean',
        'last_login_at' => 'datetime',
    ];

    public function roles(): BelongsToMany
    {
        return $this->belongsToMany(Role::class, 'user_roles')
            ->withPivot('branch_id')
            ->withTimestamps();
    }

    public function permissionKeys(?int $branchId = null): Collection
    {
        if ($this->is_owner) {
            return Permission::query()->pluck('key');
        }

        return Permission::query()
            ->join('role_permissions', 'permissions.id', '=', 'role_permissions.permission_id')
            ->join('user_roles', 'role_permissions.role_id', '=', 'user_roles.role_id')
            ->where('user_roles.user_id', $this->id)
            ->where(function ($query) use ($branchId) {
                $query->whereNull('user_roles.branch_id');
                if ($branchId !== null) {
                    $query->orWhere('user_roles.branch_id', $branchId);
                }
            })
            ->distinct()
            ->pluck('permissions.key');
    }

    public function hasPermission(string $permission, ?int $branchId = null): bool
    {
        if (! $this->is_active) {
            return false;
        }
        if ($this->is_owner) {
            return true;
        }
        return $this->permissionKeys($branchId)->contains($permission);
    }
}
