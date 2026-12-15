<?php

namespace App\Modules\CRM\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Customer extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'loyalty_points' => 'integer',
        'lifetime_spend' => 'float',
        'visit_count' => 'integer',
        'last_visit_at' => 'datetime',
    ];

    public function loyaltyTransactions(): HasMany
    {
        return $this->hasMany(LoyaltyTransaction::class, 'customer_id')->orderByDesc('id');
    }
}
