<?php

namespace App\Modules\Procurement\Models;

use App\Modules\Inventory\Models\Ingredient;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class GoodsReceiptItem extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'quantity_received' => 'float',
        'unit_cost' => 'float',
        'expiry_date' => 'date',
    ];

    public function ingredient(): BelongsTo
    {
        return $this->belongsTo(Ingredient::class, 'ingredient_id');
    }
}
