<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TableQrCode extends Model
{
    protected $table = 'table_qr_codes';

    protected $fillable = ['table_id', 'qr_token', 'is_active', 'rotated_at'];

    protected $casts = [
        'is_active' => 'boolean',
        'rotated_at' => 'datetime',
    ];

    public function table(): BelongsTo
    {
        return $this->belongsTo(RestaurantTable::class, 'table_id');
    }
}
