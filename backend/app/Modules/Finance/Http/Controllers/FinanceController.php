<?php

namespace App\Modules\Finance\Http\Controllers;

use App\Modules\Finance\Models\Expense;
use App\Modules\Finance\Models\ExpenseCategory;
use App\Modules\Restaurants\Models\Branch;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class FinanceController
{
    public static function ensureDefaultCategories(int $restaurantId): void
    {
        if (ExpenseCategory::where('restaurant_id', $restaurantId)->exists()) {
            return;
        }

        $defaults = [
            ['code' => 'SUPPLIES', 'name' => 'Ingredients & Kitchen Supplies'],
            ['code' => 'UTILITIES', 'name' => 'Utilities & Internet'],
            ['code' => 'RENT', 'name' => 'Facility Rent & Lease'],
            ['code' => 'PAYROLL', 'name' => 'Staff Salaries & Wages'],
            ['code' => 'MARKETING', 'name' => 'Marketing & Promotions'],
            ['code' => 'MAINTENANCE', 'name' => 'Equipment Maintenance'],
            ['code' => 'OTHER', 'name' => 'General Operating Expense'],
        ];

        foreach ($defaults as $row) {
            ExpenseCategory::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $restaurantId,
                'code' => $row['code'],
                'name' => $row['name'],
                'is_system' => true,
            ]);
        }
    }

    public function categories(Request $request): JsonResponse
    {
        $restId = $request->user()->restaurant_id;
        self::ensureDefaultCategories($restId);

        $rows = ExpenseCategory::where('restaurant_id', $restId)
            ->orderBy('name')
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['required', 'string', 'max:40'],
        ]);

        $code = strtoupper(preg_replace('/[^A-Za-z0-9_]/', '_', trim($validated['code'])));
        if (ExpenseCategory::where('restaurant_id', $actor->restaurant_id)->where('code', $code)->exists()) {
            return ApiResponse::error('DUPLICATE_CODE', 'An expense category with this code already exists.', [], 422);
        }

        $cat = ExpenseCategory::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'name' => trim($validated['name']),
            'code' => $code,
            'is_system' => false,
        ]);

        return ApiResponse::ok($cat, [], 201);
    }

    public function expenses(Request $request): JsonResponse
    {
        $actor = $request->user();
        self::ensureDefaultCategories($actor->restaurant_id);
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);
        $from = $request->query('from');
        $to = $request->query('to');

        $rows = Expense::with('category')
            ->where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->when($from, fn ($q) => $q->whereDate('incurred_at', '>=', $from))
            ->when($to, fn ($q) => $q->whereDate('incurred_at', '<=', $to))
            ->orderByDesc('incurred_at')
            ->orderByDesc('id')
            ->limit(200)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeExpense(Request $request): JsonResponse
    {
        $actor = $request->user();
        self::ensureDefaultCategories($actor->restaurant_id);
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer'],
            'expense_category_id' => ['required', 'integer'],
            'vendor_name' => ['required', 'string', 'max:160'],
            'description' => ['required', 'string', 'max:255'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'payment_method' => ['required', 'in:cash,card,bank_transfer,mobile_wallet'],
            'reference_number' => ['nullable', 'string', 'max:64'],
            'incurred_at' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        Branch::where('restaurant_id', $actor->restaurant_id)->findOrFail($branchId);
        $cat = ExpenseCategory::where('restaurant_id', $actor->restaurant_id)
            ->findOrFail($validated['expense_category_id']);

        $expense = Expense::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'branch_id' => $branchId,
            'expense_category_id' => $cat->id,
            'recorded_by_user_id' => $actor->id,
            'reference_number' => $validated['reference_number'] ?? null,
            'vendor_name' => trim($validated['vendor_name']),
            'description' => trim($validated['description']),
            'amount' => round((float) $validated['amount'], 2),
            'payment_method' => $validated['payment_method'],
            'incurred_at' => $validated['incurred_at'] ?? now(),
            'notes' => $validated['notes'] ?? null,
        ]);

        AuditLogger::record('expense.created', $actor->id, $branchId, Expense::class, $expense->id, null, [
            'amount' => $expense->amount,
            'category' => $cat->code,
        ], $request);

        return ApiResponse::ok($expense->load('category'), [], 201);
    }
}
