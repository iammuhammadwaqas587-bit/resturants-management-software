<?php

namespace App\Modules\Payments\Http\Controllers;

use App\Modules\Payments\Models\CashDrawerMovement;
use App\Modules\Payments\Models\CashierShift;
use App\Modules\Payments\Models\Payment;
use App\Modules\Payments\Models\Refund;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class CashierShiftController
{
    public function index(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $shifts = CashierShift::query()
            ->where('branch_id', $branchId)
            ->with(['user:id,name,email', 'movements'])
            ->orderByDesc('id')
            ->limit(30)
            ->get()
            ->map(function (CashierShift $shift) {
                $expected = $this->computeExpectedCash($shift);
                return array_merge($shift->toArray(), ['expected_cash' => $expected]);
            });

        return ApiResponse::ok($shifts);
    }

    public function open(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'terminal_name' => ['nullable', 'string', 'max:80'],
            'opening_float' => ['required', 'numeric', 'min:0', 'max:100000'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        $existingOpen = CashierShift::where('branch_id', $branchId)
            ->where('user_id', $actor->id)
            ->where('status', 'open')
            ->first();

        if ($existingOpen) {
            return ApiResponse::error('SHIFT_ALREADY_OPEN', 'You already have an open cashier shift on this branch.', [], 409);
        }

        $shift = CashierShift::create([
            'uuid' => (string) Str::uuid(),
            'branch_id' => $branchId,
            'user_id' => $actor->id,
            'terminal_name' => $validated['terminal_name'] ?? 'POS-01',
            'status' => 'open',
            'opening_float' => round((float) $validated['opening_float'], 2),
            'expected_cash' => round((float) $validated['opening_float'], 2),
            'opened_at' => now(),
        ]);

        AuditLogger::record('cashier_shift.opened', $actor->id, $branchId, CashierShift::class, $shift->id, null, $shift->toArray(), $request);

        return ApiResponse::ok($shift->load(['user:id,name,email', 'movements']), [], 201);
    }

    public function movement(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'movement_type' => ['required', 'in:cash_in,cash_out'],
            'amount' => ['required', 'numeric', 'min:0.01', 'max:100000'],
            'reason' => ['required', 'string', 'max:255'],
        ]);

        $shift = CashierShift::where('uuid', $uuid)->firstOrFail();
        if ($shift->status !== 'open') {
            return ApiResponse::error('SHIFT_CLOSED', 'Cannot record drawer movement on a closed shift.', [], 409);
        }

        $movement = CashDrawerMovement::create([
            'uuid' => (string) Str::uuid(),
            'cashier_shift_id' => $shift->id,
            'user_id' => $actor->id,
            'movement_type' => $validated['movement_type'],
            'amount' => round((float) $validated['amount'], 2),
            'reason' => $validated['reason'],
            'created_at' => now(),
        ]);

        $expected = $this->computeExpectedCash($shift);
        $shift->update(['expected_cash' => $expected]);

        AuditLogger::record('cash_drawer.movement', $actor->id, $shift->branch_id, CashDrawerMovement::class, $movement->id, null, $movement->toArray(), $request);

        return ApiResponse::ok($shift->fresh(['user:id,name,email', 'movements']), [], 201);
    }

    public function close(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'counted_cash' => ['required', 'numeric', 'min:0', 'max:1000000'],
            'closing_notes' => ['nullable', 'string', 'max:500'],
        ]);

        $shift = CashierShift::where('uuid', $uuid)->firstOrFail();
        if ($shift->status !== 'open') {
            return ApiResponse::error('SHIFT_ALREADY_CLOSED', 'This cashier shift is already closed.', [], 409);
        }

        $expectedCash = $this->computeExpectedCash($shift);
        $countedCash = round((float) $validated['counted_cash'], 2);
        $variance = round($countedCash - $expectedCash, 2);

        $shift->update([
            'status' => 'closed',
            'expected_cash' => $expectedCash,
            'counted_cash' => $countedCash,
            'cash_variance' => $variance,
            'closing_notes' => $validated['closing_notes'] ?? null,
            'closed_at' => now(),
        ]);

        AuditLogger::record('cashier_shift.closed', $actor->id, $shift->branch_id, CashierShift::class, $shift->id, null, [
            'expected_cash' => $expectedCash,
            'counted_cash' => $countedCash,
            'cash_variance' => $variance,
        ], $request);

        return ApiResponse::ok($shift->fresh(['user:id,name,email', 'movements']));
    }

    public function computeExpectedCash(CashierShift $shift): float
    {
        $cashSales = (float) Payment::where('cashier_shift_id', $shift->id)
            ->where('payment_method', 'cash')
            ->sum('amount');

        $cashRefunds = (float) Refund::where('cashier_shift_id', $shift->id)
            ->where('refund_method', 'cash')
            ->sum('amount');

        $cashIn = (float) CashDrawerMovement::where('cashier_shift_id', $shift->id)
            ->where('movement_type', 'cash_in')
            ->sum('amount');

        $cashOut = (float) CashDrawerMovement::where('cashier_shift_id', $shift->id)
            ->where('movement_type', 'cash_out')
            ->sum('amount');

        return round((float) $shift->opening_float + $cashSales - $cashRefunds + $cashIn - $cashOut, 2);
    }
}
