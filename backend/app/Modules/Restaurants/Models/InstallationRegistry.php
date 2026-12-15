<?php

namespace App\Modules\Restaurants\Models;

use Illuminate\Database\Eloquent\Model;

class InstallationRegistry extends Model
{
    protected $table = 'installation_registry';

    protected $fillable = [
        'installation_uuid',
        'hardware_fingerprint',
        'app_version',
        'setup_completed',
        'setup_completed_at',
        'cloud_registered',
        'cloud_registered_at',
    ];

    protected $casts = [
        'setup_completed' => 'boolean',
        'setup_completed_at' => 'datetime',
        'cloud_registered' => 'boolean',
        'cloud_registered_at' => 'datetime',
    ];
}
