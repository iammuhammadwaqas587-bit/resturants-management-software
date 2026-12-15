<?php

namespace App\Modules\HR\Models;

use App\Modules\Users\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StaffProfile extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'base_salary' => 'float',
        'hourly_rate' => 'float',
        'is_active' => 'boolean',
        'hired_on' => 'date',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }
}
