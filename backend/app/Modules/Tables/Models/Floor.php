<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Floor extends Model
{
    protected $table = 'restaurant_floors';

    protected $fillable = ['uuid', 'branch_id', 'name', 'sort_order', 'is_active'];

    protected $casts = [
        'is_active' => 'boolean',
        'sort_order' => 'integer',
    ];

    public function tables(): HasMany
    {
        return $this->hasMany(RestaurantTable::class, 'floor_id')->orderBy('table_number');
    }
}
