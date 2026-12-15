<?php

namespace App\Modules\Restaurants\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class RestaurantSetting extends Model
{
    protected $fillable = [
        'restaurant_id',
        'receipt_header',
        'receipt_footer',
        'printer_connection_type',
        'printer_address',
        'customer_registration_required',
        'auto_backup_enabled',
        'backup_frequency',
        'cloud_sync_enabled',
        'opening_hours',
    ];

    protected $casts = [
        'customer_registration_required' => 'boolean',
        'auto_backup_enabled' => 'boolean',
        'cloud_sync_enabled' => 'boolean',
        'opening_hours' => 'array',
    ];

    public function restaurant(): BelongsTo
    {
        return $this->belongsTo(Restaurant::class);
    }
}
