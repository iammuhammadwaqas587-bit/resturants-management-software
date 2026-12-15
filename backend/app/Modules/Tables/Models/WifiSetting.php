<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;

class WifiSetting extends Model
{
    protected $fillable = ['branch_id', 'ssid', 'encrypted_password', 'security_type', 'show_on_qr_menu'];

    protected $hidden = ['encrypted_password'];

    protected $casts = [
        'show_on_qr_menu' => 'boolean',
    ];
}
