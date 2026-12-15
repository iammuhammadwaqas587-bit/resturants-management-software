<?php

namespace App\Modules\CRM\Http\Controllers;

use App\Modules\CRM\Models\Coupon;
use App\Modules\CRM\Models\Customer;
use App\Modules\CRM\Models\LoyaltyTransaction;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Services\OrderEngineService;
use App\Modules\Restaurants\Models\Restaurant;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class CrmController
{
    public function __construct(private readonly OrderEngineService $orderEngine)
    {
    }

    public function customers(Request $request): JsonResponse
    {
        $actor = $request->user();
        $q = trim((string) $request->query('q', ''));

        $rows = Customer::where('restaurant_id', $actor->restaurant_id)
            ->when($q !== '', function ($query) use ($q) {
                $like = '%' . $q . '%';
                $query->where(fn ($sub) => $sub->where('name', 'like', $like)->orWhere('phone', 'like', $like));
            })
            ->orderByDesc('id')
            ->limit(150)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeCustomer(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'phone' => ['required', 'string', 'max:40'],
            'email' => ['nullable', 'email', 'max:160'],
            'notes' => ['nullable', 'string', 'max:500'],
            'initial_points' => ['nullable', 'integer', 'min:0'],
        ]);

        $phone = trim($validated['phone']);
        if (Customer::where('restaurant_id', $actor->restaurant_id)->where('phone', $phone)->exists()) {
            return ApiResponse::error('DUPLICATE_CUSTOMER', 'A customer with this phone number already exists.', [], 422);
        }

        $initialPts = (int) ($validated['initial_points'] ?? 0);
        $customer = DB::transaction(function () use ($actor, $validated, $phone, $initialPts) {
            $customer = Customer::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'name' => trim($validated['name']),
                'phone' => $phone,
                'email' => $validated['email'] ?? null,
                'loyalty_points' => $initialPts,
                'notes' => $validated['notes'] ?? null,
            ]);

            if ($initialPts > 0) {
                LoyaltyTransaction::create([
                    'uuid' => (string) Str::uuid(),
                    'customer_id' => $customer->id,
                    'branch_id' => $actor->default_branch_id,
                    'type' => 'adjust',
                    'points_delta' => $initialPts,
                    'balance_after' => $initialPts,
                    'notes' => 'Welcome loyalty bonus',
                    'created_at' => now(),
                ]);
            }

            return $customer;
        });

        AuditLogger::record('customer.created', $actor->id, $actor->default_branch_id, Customer::class, $customer->id, null, [
            'phone' => $phone,
        ], $request);

        return ApiResponse::ok($customer, [], 201);
    }

    public function customerTransactions(Request $request, string $uuid): JsonResponse
    {
        $customer = Customer::where('restaurant_id', $request->user()->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        return ApiResponse::ok($customer->loyaltyTransactions()->limit(100)->get());
    }

    public function adjustLoyalty(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'points_delta' => ['required', 'integer', 'not_in:0'],
            'notes' => ['required', 'string', 'max:300'],
        ]);

        $customer = Customer::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        $delta = (int) $validated['points_delta'];
        $nextBalance = $customer->loyalty_points + $delta;
        if ($nextBalance < 0) {
            return ApiResponse::error('INSUFFICIENT_POINTS', 'Customer loyalty points balance cannot drop below zero.', [], 422);
        }

        $tx = DB::transaction(function () use ($actor, $customer, $delta, $nextBalance, $validated) {
            $customer->update(['loyalty_points' => $nextBalance]);
            return LoyaltyTransaction::create([
                'uuid' => (string) Str::uuid(),
                'customer_id' => $customer->id,
                'branch_id' => $actor->default_branch_id,
                'type' => 'adjust',
                'points_delta' => $delta,
                'balance_after' => $nextBalance,
                'notes' => trim($validated['notes']),
                'created_at' => now(),
            ]);
        });

        return ApiResponse::ok(['customer' => $customer->fresh(), 'transaction' => $tx]);
    }

    public function coupons(Request $request): JsonResponse
    {
        $rows = Coupon::where('restaurant_id', $request->user()->restaurant_id)
            ->orderByDesc('id')
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeCoupon(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'code' => ['required', 'string', 'max:40'],
            'description' => ['required', 'string', 'max:255'],
            'discount_type' => ['required', 'in:percentage,fixed'],
            'discount_value' => ['required', 'numeric', 'gt:0'],
            'min_order_amount' => ['nullable', 'numeric', 'min:0'],
            'max_discount_amount' => ['nullable', 'numeric', 'min:0'],
            'usage_limit' => ['nullable', 'integer', 'min:1'],
            'expires_at' => ['nullable', 'date'],
        ]);

        $code = strtoupper(trim($validated['code']));
        if (Coupon::where('restaurant_id', $actor->restaurant_id)->where('code', $code)->exists()) {
            return ApiResponse::error('DUPLICATE_COUPON', 'A coupon with this code already exists.', [], 422);
        }
        if ($validated['discount_type'] === 'percentage' && (float) $validated['discount_value'] > 100) {
            return ApiResponse::error('INVALID_PERCENTAGE', 'Percentage discount cannot exceed 100%.', [], 422);
        }

        $coupon = Coupon::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'code' => $code,
            'description' => trim($validated['description']),
            'discount_type' => $validated['discount_type'],
            'discount_value' => round((float) $validated['discount_value'], 2),
            'min_order_amount' => round((float) ($validated['min_order_amount'] ?? 0), 2),
            'max_discount_amount' => isset($validated['max_discount_amount']) ? round((float) $validated['max_discount_amount'], 2) : null,
            'usage_limit' => $validated['usage_limit'] ?? null,
            'is_active' => true,
            'expires_at' => $validated['expires_at'] ?? null,
        ]);

        return ApiResponse::ok($coupon, [], 201);
    }

    public function toggleCoupon(Request $request, string $uuid): JsonResponse
    {
        $coupon = Coupon::where('restaurant_id', $request->user()->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        $coupon->update(['is_active' => ! $coupon->is_active]);
        return ApiResponse::ok($coupon);
    }

    public function applyCouponToOrder(Request $request, string $orderUuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'code' => ['required', 'string', 'max:40'],
            'customer_id' => ['nullable', 'integer'],
        ]);

        $order = Order::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $orderUuid)
            ->firstOrFail();

        if ($order->payment_status === 'paid' || $order->status === 'cancelled') {
            return ApiResponse::error('ORDER_LOCKED', 'Discounts cannot be applied to paid or cancelled orders.', [], 422);
        }

        $code = strtoupper(trim($validated['code']));
        $coupon = Coupon::where('restaurant_id', $actor->restaurant_id)
            ->where('code', $code)
            ->first();

        if (! $coupon || ! $coupon->is_active) {
            return ApiResponse::error('INVALID_COUPON', 'Coupon code is invalid or inactive.', [], 422);
        }
        if ($coupon->expires_at && $coupon->expires_at->isPast()) {
            return ApiResponse::error('COUPON_EXPIRED', 'This coupon has expired.', [], 422);
        }
        if ($coupon->usage_limit !== null && $coupon->times_used >= $coupon->usage_limit) {
            return ApiResponse::error('COUPON_LIMIT_REACHED', 'Coupon usage limit has been reached.', [], 422);
        }
        if ((float) $order->subtotal < (float) $coupon->min_order_amount) {
            return ApiResponse::error('MIN_ORDER_NOT_MET', "Minimum subtotal of {$coupon->min_order_amount} is required.", [], 422);
        }

        $discount = $coupon->discount_type === 'percentage'
            ? round((float) $order->subtotal * ((float) $coupon->discount_value / 100.0), 2)
            : round((float) $coupon->discount_value, 2);

        if ($coupon->max_discount_amount !== null) {
            $discount = min($discount, (float) $coupon->max_discount_amount);
        }
        $discount = min($discount, (float) $order->subtotal);

        $restaurant = Restaurant::findOrFail($actor->restaurant_id);

        $updatedOrder = DB::transaction(function () use ($order, $coupon, $discount, $validated, $restaurant) {
            $updates = [
                'discount_total' => $discount,
                'coupon_code' => $coupon->code,
            ];
            if (! empty($validated['customer_id'])) {
                $updates['customer_id'] = (int) $validated['customer_id'];
            }
            $order->update($updates);
            $coupon->increment('times_used');
            return $this->orderEngine->recalculateOrderTotals($order, $restaurant);
        });

        return ApiResponse::ok($updatedOrder->fresh(['table', 'items.modifiers', 'kitchenTickets', 'statusHistory']));
    }
}
