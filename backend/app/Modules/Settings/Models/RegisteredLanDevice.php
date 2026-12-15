<?php

namespace App\Modules\Settings\Models;

use Illuminate\Database\Eloquent\Model;

class RegisteredLanDevice extends Model
{
    protected $fillable = [
        'uuid',
        'restaurant_id',
        'branch_id',
        'device_uuid',
        'device_name',
        'device_role',
        'platform',
        'lan_ip',
        'user_agent',
        'is_active',
        'last_seen_at',
        'registered_by_user_id',
        'revoked_at',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'last_seen_at' => 'datetime',
        'revoked_at' => 'datetime',
    ];
}
