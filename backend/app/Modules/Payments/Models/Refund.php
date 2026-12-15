<?php

namespace App\Modules\Payments\Models;

use Illuminate\Database\Eloquent\Model;

class Refund extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'amount' => 'float',
        'refunded_at' => 'datetime',
    ];
}
