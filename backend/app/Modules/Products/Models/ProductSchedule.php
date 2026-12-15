<?php

namespace App\Modules\Products\Models;

use Illuminate\Database\Eloquent\Model;

class ProductSchedule extends Model
{
    protected $fillable = ['product_id', 'day_of_week', 'start_time', 'end_time'];
}
