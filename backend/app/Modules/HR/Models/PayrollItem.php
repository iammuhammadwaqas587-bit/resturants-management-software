<?php

namespace App\Modules\HR\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PayrollItem extends Model
{
    protected $guarded = ['id'];

    protected $casts = [
        'hours_worked' => 'float',
        'base_pay' => 'float',
        'overtime_pay' => 'float',
        'bonus_pay' => 'float',
        'deductions' => 'float',
        'net_pay' => 'float',
    ];

    public function payrollRun(): BelongsTo
    {
        return $this->belongsTo(PayrollRun::class, 'payroll_run_id');
    }
}
