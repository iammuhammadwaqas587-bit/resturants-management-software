<?php

namespace App\Modules\Products\Models;

use Illuminate\Database\Eloquent\Model;

class Modifier extends Model
{
    protected $fillable = ['uuid', 'modifier_group_id', 'name', 'price_delta', 'is_default', 'is_available', 'sort_order'];

    protected $casts = [
        'price_delta' => 'float',
        'is_default' => 'boolean',
        'is_available' => 'boolean',
    ];
}
