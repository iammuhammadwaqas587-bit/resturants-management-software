<?php

namespace App\Modules\Sync\Models;

use Illuminate\Database\Eloquent\Model;

class CloudInstallation extends Model
{
    protected $fillable = [
        'installation_uuid',
        'restaurant_id',
        'branch_code',
        'encryption_salt',
        'is_active',
        'last_synced_at',
    ];

    protected $casts = [
        'is_active' => 'boolean',
        'last_synced_at' => 'datetime',
    ];
}
