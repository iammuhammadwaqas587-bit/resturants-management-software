<?php

namespace App\Modules\Sync\Models;

use Illuminate\Database\Eloquent\Model;

class CloudBackup extends Model
{
    protected $fillable = [
        'uuid',
        'installation_id',
        'backup_filename',
        'file_size_bytes',
        'checksum_sha256',
        'is_encrypted',
        'backed_up_at',
    ];

    protected $casts = [
        'is_encrypted' => 'boolean',
        'file_size_bytes' => 'integer',
        'backed_up_at' => 'datetime',
    ];
}
