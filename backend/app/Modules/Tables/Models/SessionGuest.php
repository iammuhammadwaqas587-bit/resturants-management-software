<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;

class SessionGuest extends Model
{
    protected $fillable = ['uuid', 'table_session_id', 'guest_label', 'guest_token_hash', 'is_host', 'joined_at', 'last_seen_at'];

    protected $hidden = ['guest_token_hash'];

    protected $casts = [
        'is_host' => 'boolean',
        'joined_at' => 'datetime',
        'last_seen_at' => 'datetime',
    ];
}
