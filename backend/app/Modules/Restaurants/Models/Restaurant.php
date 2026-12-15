<?php

namespace App\Modules\Restaurants\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Restaurant extends Model
{
    protected $fillable = [
        'uuid',
        'name',
        'legal_name',
        'logo_path',
        'address_line_1',
        'address_line_2',
        'city',
        'country_code',
        'phone',
        'email',
        'currency_code',
        'currency_symbol',
        'timezone',
        'default_tax_rate',
        'tax_inclusive',
        'service_charge_rate',
    ];

    protected $casts = [
        'default_tax_rate' => 'float',
        'tax_inclusive' => 'boolean',
        'service_charge_rate' => 'float',
    ];

    public function branches(): HasMany
    {
        return $this->hasMany(Branch::class);
    }

    public function settings(): HasOne
    {
        return $this->hasOne(RestaurantSetting::class);
    }
}
