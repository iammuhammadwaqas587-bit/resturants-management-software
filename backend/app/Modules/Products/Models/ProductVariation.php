<?php

namespace App\Modules\Products\Models;

use Illuminate\Database\Eloquent\Model;

class ProductVariation extends Model
{
    protected $fillable = ['uuid', 'product_id', 'name', 'sku', 'price', 'takeaway_price', 'delivery_price', 'is_default', 'is_available', 'sort_order'];

    protected $casts = [
        'price' => 'float',
        'takeaway_price' => 'float',
        'delivery_price' => 'float',
        'is_default' => 'boolean',
        'is_available' => 'boolean',
    ];
}
