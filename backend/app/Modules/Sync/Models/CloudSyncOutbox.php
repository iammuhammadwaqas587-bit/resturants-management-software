<?php

namespace App\Modules\Sync\Models;

use Illuminate\Database\Eloquent\Model;

class CloudSyncOutbox extends Model
{
    protected $table = 'cloud_sync_outbox';

    protected $fillable = [
        'uuid',
        'installation_id',
        'mutation_id',
        'entity_type',
        'entity_id',
        'action',
        'payload',
        'status',
        'conflict_details',
        'occurred_at',
    ];

    protected $casts = [
        'payload' => 'array',
        'conflict_details' => 'array',
        'occurred_at' => 'datetime',
    ];
}
