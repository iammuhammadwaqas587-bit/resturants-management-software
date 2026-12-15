<?php

namespace App\Modules\Payments\Models;

use Illuminate\Database\Eloquent\Model;

class CashDrawerMovement extends Model
{
    public $timestamps = false;
    protected $guarded = ['id'];

    protected $casts = [
        'amount' => 'float',
        'created_at' => 'datetime',
    ];
}
