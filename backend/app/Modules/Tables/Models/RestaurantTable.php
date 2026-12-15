<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;

class RestaurantTable extends Model
{
    protected $table = 'restaurant_tables';

    protected $fillable = [
        'uuid',
        'branch_id',
        'floor_id',
        'table_number',
        'name',
        'capacity',
        'status',
        'merged_group_uuid',
        'is_active',
    ];

    protected $casts = [
        'capacity' => 'integer',
        'is_active' => 'boolean',
    ];

    public function floor(): BelongsTo
    {
        return $this->belongsTo(Floor::class, 'floor_id');
    }

    public function activeQr(): HasOne
    {
        return $this->hasOne(TableQrCode::class, 'table_id')->where('is_active', true);
    }

    public function activeSession(): HasOne
    {
        return $this->hasOne(TableSession::class, 'table_id')->where('status', 'active');
    }
}
