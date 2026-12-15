<?php

namespace App\Modules\Inventory\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Ingredient extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'current_stock' => 'float',
        'par_level' => 'float',
        'reorder_point' => 'float',
        'unit_cost' => 'float',
        'is_active' => 'boolean',
    ];

    public function movements(): HasMany
    {
        return $this->hasMany(StockMovement::class, 'ingredient_id')->orderByDesc('id');
    }
}
