<?php

namespace App\Modules\Payments\Http\Controllers;

use App\Modules\Orders\Models\Order;
use App\Modules\Payments\Models\CashierShift;
use App\Modules\Payments\Models\Invoice;
use App\Modules\Payments\Models\Payment;
use App\Modules\Payments\Models\Refund;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Restaurants\Models\RestaurantSetting;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PaymentController
{
    public function index(Request $request): JsonResponse
    {
        $branchId = (int) $request->query('branch_id', $request->user()->default_branch_id ?? 1);
        $payments = Payment::where('branch_id', $branchId)
            ->with(['order:id,uuid,order_number,grand_total,payment_status', 'refunds'])
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        return ApiResponse::ok($payments);
    }

    public function payOrder(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'tenders' => ['required', 'array', 'min:1', 'max:10'],
            'tenders.*.payment_method' => ['required', 'in:cash,card,mobile_wallet,bank_transfer,voucher'],
            'tenders.*.amount' => ['required', 'numeric', 'min:0.01'],
            'tenders.*.tip_amount' => ['nullable', 'numeric', 'min:0'],
            'tenders.*.tendered_amount' => ['nullable', 'numeric', 'min:0'],
            'tenders.*.reference_number' => ['nullable', 'string', 'max:100'],
            'complete_order' => ['sometimes', 'boolean'],
        ]);

        $order = Order::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->with(['items.modifiers', 'table'])
            ->firstOrFail();

        if ($order->status === 'cancelled') {
            return ApiResponse::error('ORDER_CANCELLED', 'Cancelled orders cannot accept payments.', [], 422);
        }

        $idempotencyKey = $request->header('Idempotency-Key');
        if ($idempotencyKey) {
            $existing = Payment::where('branch_id', $order->branch_id)
                ->where('idempotency_key', $idempotencyKey)
                ->first();
            if ($existing) {
                return ApiResponse::ok([
                    'order' => $order->fresh(['table', 'items.modifiers']),
                    'invoice' => Invoice::where('order_id', $order->id)->first(),
                ], ['idempotent_replay' => true]);
            }
        }

        $netPaidBefore = $this->calculateOrderNetPaid($order->id);
        $balanceDue = round(max(0.0, (float) $order->grand_total - $netPaidBefore), 2);
        if ($balanceDue <= 0) {
            return ApiResponse::error('ORDER_ALREADY_PAID', 'This order is already fully settled.', [], 409);
        }

        $tendersTotal = round(collect($validated['tenders'])->sum('amount'), 2);
        if ($tendersTotal > $balanceDue + 0.01) {
            return ApiResponse::error(
                'OVERPAYMENT_NOT_ALLOWED',
                "Applied payment ({$tendersTotal}) exceeds balance due ({$balanceDue}). Use tendered_amount for cash change.",
                [],
                422
            );
        }

        $openShift = CashierShift::where('branch_id', $order->branch_id)
            ->where('user_id', $actor->id)
            ->where('status', 'open')
            ->first();

        $result = DB::transaction(function () use ($actor, $order, $validated, $openShift, $idempotencyKey) {
            $createdPayments = [];
            foreach ($validated['tenders'] as $idx => $tender) {
                $amount = round((float) $tender['amount'], 2);
                $tendered = isset($tender['tendered_amount']) ? round((float) $tender['tendered_amount'], 2) : $amount;
                if ($tender['payment_method'] === 'cash' && $tendered < $amount) {
                    abort(422, 'Cash tendered amount cannot be less than the applied payment amount.');
                }
                $changeGiven = $tender['payment_method'] === 'cash' ? round(max(0.0, $tendered - $amount), 2) : 0.0;

                $createdPayments[] = Payment::create([
                    'uuid' => (string) Str::uuid(),
                    'branch_id' => $order->branch_id,
                    'order_id' => $order->id,
                    'cashier_shift_id' => $openShift?->id,
                    'processed_by_user_id' => $actor->id,
                    'payment_method' => $tender['payment_method'],
                    'amount' => $amount,
                    'tip_amount' => round((float) ($tender['tip_amount'] ?? 0), 2),
                    'tendered_amount' => $tendered,
                    'change_given' => $changeGiven,
                    'reference_number' => $tender['reference_number'] ?? null,
                    'status' => 'completed',
                    'idempotency_key' => $idempotencyKey ? "{$idempotencyKey}:{$idx}" : null,
                    'paid_at' => now(),
                ]);
            }

            $netPaidAfter = $this->calculateOrderNetPaid($order->id);
            $fullyPaid = $netPaidAfter + 0.01 >= (float) $order->grand_total;
            $paymentStatus = $fullyPaid ? 'paid' : ($netPaidAfter > 0 ? 'partially_paid' : 'unpaid');

            $orderUpdates = ['payment_status' => $paymentStatus];
            if ($fullyPaid && ($validated['complete_order'] ?? true)) {
                $orderUpdates['status'] = 'completed';
                $orderUpdates['completed_at'] = now();
            }
            $order->update($orderUpdates);

            $invoice = null;
            if ($fullyPaid) {
                $invoice = $this->issueInvoice($order->fresh(['items.modifiers', 'table']), $netPaidAfter, $actor->name);
            }

            return [
                'payments' => $createdPayments,
                'order' => $order->fresh(['table', 'items.modifiers', 'kitchenTickets', 'statusHistory']),
                'invoice' => $invoice,
            ];
        });

        AuditLogger::record('order.paid', $actor->id, $order->branch_id, Order::class, $order->id, null, [
            'payment_status' => $result['order']->payment_status,
            'tenders_count' => count($result['payments']),
        ], $request);

        return ApiResponse::ok($result, [], 201);
    }

    public function refund(Request $request, string $paymentUuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'amount' => ['required', 'numeric', 'min:0.01'],
            'refund_method' => ['required', 'in:cash,original_method'],
            'reason' => ['required', 'string', 'max:255'],
        ]);

        $payment = Payment::with('order')->where('uuid', $paymentUuid)->firstOrFail();
        $alreadyRefunded = (float) Refund::where('payment_id', $payment->id)->sum('amount');
        $remainingRefundable = round((float) $payment->amount - $alreadyRefunded, 2);
        $refundAmount = round((float) $validated['amount'], 2);

        if ($refundAmount > $remainingRefundable) {
            return ApiResponse::error(
                'REFUND_EXCEEDS_PAYMENT',
                "Maximum refundable amount on this tender is {$remainingRefundable}.",
                [],
                422
            );
        }

        $openShift = CashierShift::where('branch_id', $payment->branch_id)
            ->where('user_id', $actor->id)
            ->where('status', 'open')
            ->first();

        $refund = DB::transaction(function () use ($actor, $payment, $refundAmount, $alreadyRefunded, $validated, $openShift) {
            $refund = Refund::create([
                'uuid' => (string) Str::uuid(),
                'branch_id' => $payment->branch_id,
                'order_id' => $payment->order_id,
                'payment_id' => $payment->id,
                'cashier_shift_id' => $openShift?->id,
                'refunded_by_user_id' => $actor->id,
                'refund_method' => $validated['refund_method'],
                'amount' => $refundAmount,
                'reason' => $validated['reason'],
                'refunded_at' => now(),
            ]);

            $fullyRefunded = ($alreadyRefunded + $refundAmount) + 0.01 >= (float) $payment->amount;
            $payment->update(['status' => $fullyRefunded ? 'refunded' : 'partially_refunded']);

            $netPaid = $this->calculateOrderNetPaid($payment->order_id);
            $order = $payment->order;
            $nextPaymentStatus = $netPaid <= 0 ? 'refunded' : ($netPaid + 0.01 >= (float) $order->grand_total ? 'paid' : 'partially_paid');
            $order->update(['payment_status' => $nextPaymentStatus]);

            return $refund;
        });

        AuditLogger::record('payment.refunded', $actor->id, $payment->branch_id, Refund::class, $refund->id, null, [
            'amount' => $refundAmount,
            'reason' => $validated['reason'],
        ], $request);

        return ApiResponse::ok($refund, [], 201);
    }

    public function invoices(Request $request): JsonResponse
    {
        $branchId = (int) $request->query('branch_id', $request->user()->default_branch_id ?? 1);
        $invoices = Invoice::where('branch_id', $branchId)->orderByDesc('id')->limit(100)->get();
        return ApiResponse::ok($invoices);
    }

    private function calculateOrderNetPaid(int $orderId): float
    {
        $paid = (float) Payment::where('order_id', $orderId)->sum('amount');
        $refunded = (float) Refund::where('order_id', $orderId)->sum('amount');
        return round(max(0.0, $paid - $refunded), 2);
    }

    private function issueInvoice(Order $order, float $paidTotal, string $cashierName): Invoice
    {
        $existing = Invoice::where('order_id', $order->id)->first();
        if ($existing) {
            return $existing;
        }

        $restaurant = Restaurant::find($order->restaurant_id);
        $settings = RestaurantSetting::where('restaurant_id', $order->restaurant_id)->first();
        $seq = Invoice::where('branch_id', $order->branch_id)->count() + 1;

        return Invoice::create([
            'uuid' => (string) Str::uuid(),
            'branch_id' => $order->branch_id,
            'order_id' => $order->id,
            'invoice_number' => sprintf('INV-%s-%04d', now()->format('ymd'), $seq),
            'currency_code' => $order->currency_code,
            'subtotal' => $order->subtotal,
            'discount_total' => $order->discount_total,
            'tax_total' => $order->tax_total,
            'service_charge_total' => $order->service_charge_total,
            'grand_total' => $order->grand_total,
            'paid_total' => $paidTotal,
            'snapshot_payload' => [
                'restaurant_name' => $restaurant?->name,
                'address' => trim(($restaurant?->address_line_1 ?? '') . ', ' . ($restaurant?->city ?? ''), ', '),
                'phone' => $restaurant?->phone,
                'receipt_header' => $settings?->receipt_header,
                'receipt_footer' => $settings?->receipt_footer,
                'order_number' => $order->order_number,
                'order_type' => $order->order_type,
                'table_number' => $order->table?->table_number,
                'cashier_name' => $cashierName,
                'items' => $order->items->where('status', '!=', 'cancelled')->values()->toArray(),
            ],
            'issued_at' => now(),
        ]);
    }
}
