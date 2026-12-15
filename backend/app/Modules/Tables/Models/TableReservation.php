<?php

namespace App\Modules\Tables\Models;

use Illuminate\Database\Eloquent\Model;

class TableReservation extends Model
{
    protected $fillable = ['uuid', 'branch_id', 'table_id', 'guest_name', 'guest_phone', 'party_size', 'reserved_for', 'status', 'notes'];

    protected $casts = [
        'party_size' => 'integer',
        'reserved_for' => 'datetime',
    ];
}
