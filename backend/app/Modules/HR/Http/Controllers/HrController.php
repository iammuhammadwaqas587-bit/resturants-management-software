<?php

namespace App\Modules\HR\Http\Controllers;

use App\Modules\Finance\Http\Controllers\FinanceController;
use App\Modules\Finance\Models\Expense;
use App\Modules\Finance\Models\ExpenseCategory;
use App\Modules\HR\Models\PayrollItem;
use App\Modules\HR\Models\PayrollRun;
use App\Modules\HR\Models\StaffAttendanceLog;
use App\Modules\HR\Models\StaffProfile;
use App\Modules\Users\Models\User;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class HrController
{
    public function profiles(Request $request): JsonResponse
    {
        $actor = $request->user();
        $users = User::where('restaurant_id', $actor->restaurant_id)
            ->with('roles')
            ->orderBy('name')
            ->get();

        $profiles = StaffProfile::whereIn('user_id', $users->pluck('id'))
            ->get()
            ->keyBy('user_id');

        $rows = $users->map(function (User $u) use ($profiles) {
            return [
                'user_id' => $u->id,
                'name' => $u->name,
                'email' => $u->email,
                'is_active' => $u->is_active,
                'default_branch_id' => $u->default_branch_id,
                'roles' => $u->roles->map(fn ($r) => $r->name)->values(),
                'profile' => $profiles->get($u->id),
            ];
        });

        return ApiResponse::ok($rows);
    }

    public function upsertProfile(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'user_id' => ['required', 'integer'],
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'job_title' => ['required', 'string', 'max:120'],
            'employment_type' => ['required', 'in:full_time,part_time,contract'],
            'pay_basis' => ['required', 'in:monthly,hourly'],
            'base_salary' => ['nullable', 'numeric', 'min:0'],
            'hourly_rate' => ['nullable', 'numeric', 'min:0'],
            'hired_on' => ['nullable', 'date'],
        ]);

        $staff = User::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['user_id']);

        $profile = StaffProfile::updateOrCreate(
            ['user_id' => $staff->id],
            [
                'uuid' => StaffProfile::where('user_id', $staff->id)->value('uuid') ?? (string) Str::uuid(),
                'branch_id' => $validated['branch_id'] ?? $staff->default_branch_id,
                'job_title' => trim($validated['job_title']),
                'employment_type' => $validated['employment_type'],
                'pay_basis' => $validated['pay_basis'],
                'base_salary' => round((float) ($validated['base_salary'] ?? 0), 2),
                'hourly_rate' => round((float) ($validated['hourly_rate'] ?? 0), 2),
                'hired_on' => $validated['hired_on'] ?? null,
                'is_active' => true,
            ]
        );

        AuditLogger::record('hr.profile_saved', $actor->id, $profile->branch_id, StaffProfile::class, $profile->id, null, [
            'user_id' => $staff->id,
            'pay_basis' => $profile->pay_basis,
        ], $request);

        return ApiResponse::ok($profile, [], 201);
    }

    public function attendance(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $rows = StaffAttendanceLog::with('user:id,name,email')
            ->where('branch_id', $branchId)
            ->orderByDesc('id')
            ->limit(150)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function clockIn(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'user_id' => ['required', 'integer'],
            'notes' => ['nullable', 'string', 'max:255'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        $staff = User::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['user_id']);

        if (StaffAttendanceLog::where('user_id', $staff->id)->whereNull('clock_out_at')->exists()) {
            return ApiResponse::error('ALREADY_CLOCKED_IN', 'This staff member already has an open attendance shift.', [], 409);
        }

        $log = StaffAttendanceLog::create([
            'uuid' => (string) Str::uuid(),
            'branch_id' => $branchId,
            'user_id' => $staff->id,
            'clock_in_at' => now(),
            'minutes_worked' => 0,
            'notes' => $validated['notes'] ?? null,
        ]);

        return ApiResponse::ok($log->load('user:id,name,email'), [], 201);
    }

    public function clockOut(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $log = StaffAttendanceLog::with('user')
            ->where('uuid', $uuid)
            ->firstOrFail();

        if ($log->user?->restaurant_id !== $actor->restaurant_id) {
            return ApiResponse::error('FORBIDDEN', 'Unauthorized attendance record.', [], 403);
        }
        if ($log->clock_out_at) {
            return ApiResponse::error('ALREADY_CLOCKED_OUT', 'This attendance entry is already clocked out.', [], 409);
        }

        $now = now();
        $minutes = max(1, (int) $log->clock_in_at->diffInMinutes($now));
        $log->update([
            'clock_out_at' => $now,
            'minutes_worked' => $minutes,
        ]);

        return ApiResponse::ok($log->fresh('user:id,name,email'));
    }

    public function payrollRuns(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $rows = PayrollRun::with('items')
            ->where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->orderByDesc('id')
            ->limit(50)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function generatePayroll(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'period_label' => ['required', 'string', 'max:80'],
            'period_start' => ['required', 'date'],
            'period_end' => ['required', 'date', 'after_or_equal:period_start'],
            'adjustments' => ['nullable', 'array'],
            'adjustments.*.user_id' => ['required', 'integer'],
            'adjustments.*.bonus_pay' => ['nullable', 'numeric', 'min:0'],
            'adjustments.*.deductions' => ['nullable', 'numeric', 'min:0'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        $adjustByUser = collect($validated['adjustments'] ?? [])->keyBy('user_id');

        $profiles = StaffProfile::with('user')
            ->whereHas('user', fn ($q) => $q->where('restaurant_id', $actor->restaurant_id))
            ->where(function ($q) use ($branchId) {
                $q->where('branch_id', $branchId)->orWhereNull('branch_id');
            })
            ->where('is_active', true)
            ->get();

        if ($profiles->isEmpty()) {
            return ApiResponse::error('NO_STAFF_PROFILES', 'Configure at least one staff compensation profile before running payroll.', [], 422);
        }

        $run = DB::transaction(function () use ($actor, $branchId, $validated, $profiles, $adjustByUser) {
            $run = PayrollRun::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'branch_id' => $branchId,
                'generated_by_user_id' => $actor->id,
                'period_label' => trim($validated['period_label']),
                'period_start' => $validated['period_start'],
                'period_end' => $validated['period_end'],
                'status' => 'draft',
            ]);

            $totalGross = 0.0;
            $totalDeductions = 0.0;
            $totalNet = 0.0;

            foreach ($profiles as $profile) {
                $minutes = (int) StaffAttendanceLog::where('branch_id', $branchId)
                    ->where('user_id', $profile->user_id)
                    ->whereDate('clock_in_at', '>=', $validated['period_start'])
                    ->whereDate('clock_in_at', '<=', $validated['period_end'])
                    ->sum('minutes_worked');

                $hours = round($minutes / 60.0, 2);
                $basePay = $profile->pay_basis === 'hourly'
                    ? round($hours * (float) $profile->hourly_rate, 2)
                    : round((float) $profile->base_salary, 2);

                $adj = $adjustByUser->get($profile->user_id);
                $bonus = round((float) ($adj['bonus_pay'] ?? 0), 2);
                $deductions = round((float) ($adj['deductions'] ?? 0), 2);
                $gross = round($basePay + $bonus, 2);
                $net = max(0.0, round($gross - $deductions, 2));

                PayrollItem::create([
                    'payroll_run_id' => $run->id,
                    'user_id' => $profile->user_id,
                    'staff_name' => $profile->user?->name ?? "Staff #{$profile->user_id}",
                    'hours_worked' => $hours,
                    'base_pay' => $basePay,
                    'overtime_pay' => 0,
                    'bonus_pay' => $bonus,
                    'deductions' => $deductions,
                    'net_pay' => $net,
                ]);

                $totalGross += $gross;
                $totalDeductions += $deductions;
                $totalNet += $net;
            }

            $run->update([
                'total_gross' => round($totalGross, 2),
                'total_deductions' => round($totalDeductions, 2),
                'total_net' => round($totalNet, 2),
            ]);

            return $run->fresh('items');
        });

        AuditLogger::record('hr.payroll_generated', $actor->id, $branchId, PayrollRun::class, $run->id, null, [
            'period' => $run->period_label,
            'total_net' => $run->total_net,
        ], $request);

        return ApiResponse::ok($run, [], 201);
    }

    public function payPayroll(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $run = PayrollRun::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        if ($run->status === 'paid') {
            return ApiResponse::error('PAYROLL_ALREADY_PAID', 'This payroll run has already been paid.', [], 409);
        }

        DB::transaction(function () use ($actor, $run) {
            FinanceController::ensureDefaultCategories($actor->restaurant_id);
            $payrollCat = ExpenseCategory::where('restaurant_id', $actor->restaurant_id)
                ->where('code', 'PAYROLL')
                ->first();

            $run->update([
                'status' => 'paid',
                'paid_at' => now(),
            ]);

            if ($payrollCat && $run->total_net > 0) {
                Expense::create([
                    'uuid' => (string) Str::uuid(),
                    'restaurant_id' => $actor->restaurant_id,
                    'branch_id' => $run->branch_id,
                    'expense_category_id' => $payrollCat->id,
                    'recorded_by_user_id' => $actor->id,
                    'reference_number' => "PAY-{$run->id}",
                    'vendor_name' => 'Staff Payroll Disbursement',
                    'description' => "Payroll Run: {$run->period_label}",
                    'amount' => $run->total_net,
                    'payment_method' => 'bank_transfer',
                    'incurred_at' => now(),
                ]);
            }
        });

        AuditLogger::record('hr.payroll_paid', $actor->id, $run->branch_id, PayrollRun::class, $run->id, null, [
            'total_net' => $run->total_net,
        ], $request);

        return ApiResponse::ok($run->fresh('items'));
    }
}
