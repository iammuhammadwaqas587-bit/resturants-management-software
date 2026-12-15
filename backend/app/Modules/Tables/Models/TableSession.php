<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class TableSession extends Model
{
    protected $fillable = [
        'uuid',
        'branch_id',
        'table_id',
        'opened_by_user_id',
        'session_code',
        'status',
        'merged_table_ids',
        'opened_at',
        'expires_at',
        'closed_at',
    ];

    protected $casts = [
        'merged_table_ids' => 'array',
        'opened_at' => 'datetime',
        'expires_at' => 'datetime',
        'closed_at' => 'datetime',
    ];

    public function table(): BelongsTo
    {
        return $this->belongsTo(RestaurantTable::class, 'table_id');
    }

    public function guests(): HasMany
    {
        return $this->hasMany(SessionGuest::class);
    }
}
