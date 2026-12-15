<?php

namespace App\Modules\Products\Models;

use App\Modules\Menus\Models\MenuCategory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Product extends Model
{
    protected $fillable = [
        'uuid',
        'restaurant_id',
        'category_id',
        'name',
        'description',
        'sku',
        'base_price',
        'dine_in_price',
        'takeaway_price',
        'delivery_price',
        'tax_rate_override',
        'prep_time_minutes',
        'is_available',
        'is_sold_out',
        'dietary_tags',
        'spice_level',
        'sort_order',
    ];

    protected $casts = [
        'base_price' => 'float',
        'dine_in_price' => 'float',
        'takeaway_price' => 'float',
        'delivery_price' => 'float',
        'tax_rate_override' => 'float',
        'prep_time_minutes' => 'integer',
        'is_available' => 'boolean',
        'is_sold_out' => 'boolean',
        'dietary_tags' => 'array',
        'spice_level' => 'integer',
    ];

    public function category(): BelongsTo
    {
        return $this->belongsTo(MenuCategory::class, 'category_id');
    }

    public function variations(): HasMany
    {
        return $this->hasMany(ProductVariation::class)->orderBy('sort_order');
    }

    public function modifierGroups(): BelongsToMany
    {
        return $this->belongsToMany(ModifierGroup::class, 'product_modifier_groups')
            ->withPivot('sort_order')
            ->orderBy('product_modifier_groups.sort_order');
    }

    public function allergens(): BelongsToMany
    {
        return $this->belongsToMany(Allergen::class, 'product_allergens');
    }

    public function images(): HasMany
    {
        return $this->hasMany(ProductImage::class)->orderBy('sort_order');
    }

    public function schedules(): HasMany
    {
        return $this->hasMany(ProductSchedule::class);
    }
}
