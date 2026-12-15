<?php

namespace App\Modules\Finance\Models;

use Illuminate\Database\Eloquent\Model;

class ExpenseCategory extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'is_system' => 'boolean',
    ];
}
