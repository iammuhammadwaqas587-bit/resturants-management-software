<?php

namespace App\Modules\Orders\Http\Controllers;

use App\Events\CustomerRequestUpdatedEvent;
use App\Events\KitchenTicketUpdatedEvent;
use App\Events\OrderUpdatedEvent;
use App\Modules\Inventory\Services\InventoryService;
use App\Modules\Kitchen\Models\KitchenTicket;
use App\Modules\Kitchen\Models\KitchenTicketItem;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Models\OrderItem;
use App\Modules\Orders\Services\OrderEngineService;
use App\Modules\Restaurants\Models\Restaurant;
use App\Modules\Tables\Models\RestaurantTable;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class OrderController
{
    public function __construct(
        private readonly OrderEngineService $engine,
        private readonly InventoryService $inventory
    ) {
    }

    public function index(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = $request->query('branch_id', $actor->default_branch_id);

        $query = Order::query()
            ->where('restaurant_id', $actor->restaurant_id)
            ->when($branchId, fn ($q) => $q->where('branch_id', (int) $branchId))
            ->when($request->query('status'), fn ($q, $status) => $q->where('status', $status))
            ->when($request->query('order_type'), fn ($q, $type) => $q->where('order_type', $type))
            ->with(['table', 'items.modifiers', 'kitchenTickets', 'statusHistory'])
            ->orderByDesc('id')
            ->limit(100);

        return ApiResponse::ok($query->get());
    }

    public function show(Request $request, string $uuid): JsonResponse
    {
        $order = Order::where('restaurant_id', $request->user()->restaurant_id)
            ->where('uuid', $uuid)
            ->with(['table', 'session.guests', 'items.modifiers', 'kitchenTickets.items', 'statusHistory'])
            ->firstOrFail();

        return ApiResponse::ok($order);
    }

    public function store(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'table_id' => ['nullable', 'integer', 'exists:restaurant_tables,id'],
            'order_type' => ['required', 'in:dine_in,takeaway,delivery'],
            'source' => ['nullable', 'in:pos,waiter,qr_menu'],
            'customer_name' => ['nullable', 'string', 'max:120'],
            'customer_phone' => ['nullable', 'string', 'max:40'],
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['required', 'array', 'min:1', 'max:50'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.variation_id' => ['nullable', 'integer'],
            'items.*.quantity' => ['required', 'integer', 'min:1', 'max:99'],
            'items.*.modifier_ids' => ['nullable', 'array'],
            'items.*.modifier_ids.*' => ['integer'],
            'items.*.notes' => ['nullable', 'string', 'max:300'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        $idempotencyKey = $request->header('Idempotency-Key');

        if ($idempotencyKey) {
            $existing = Order::where('branch_id', $branchId)
                ->where('idempotency_key', $idempotencyKey)
                ->with(['table', 'items.modifiers', 'kitchenTickets'])
                ->first();
            if ($existing) {
                return ApiResponse::ok($existing, ['idempotent_replay' => true], 200);
            }
        }

        $restaurant = Restaurant::findOrFail($actor->restaurant_id);
        $table = ! empty($validated['table_id']) ? RestaurantTable::find($validated['table_id']) : null;

        $order = DB::transaction(function () use ($actor, $restaurant, $branchId, $table, $validated, $idempotencyKey) {
            $order = Order::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $restaurant->id,
                'branch_id' => $branchId,
                'table_id' => $table?->id,
                'created_by_user_id' => $actor->id,
                'order_number' => $this->engine->nextOrderNumber($branchId),
                'order_type' => $validated['order_type'],
                'source' => $validated['source'] ?? 'waiter',
                'status' => 'confirmed',
                'payment_status' => 'unpaid',
                'customer_name' => $validated['customer_name'] ?? null,
                'customer_phone' => $validated['customer_phone'] ?? null,
                'notes' => $validated['notes'] ?? null,
                'currency_code' => $restaurant->currency_code,
                'idempotency_key' => $idempotencyKey,
                'confirmed_at' => now(),
            ]);

            if ($table && $table->status === 'available') {
                $table->update(['status' => 'occupied']);
            }

            $this->engine->appendOrderItemsAndCreateTickets($order, $restaurant, $validated['items']);
            $this->engine->recordStatusChange($order, null, 'confirmed', $actor->id, 'Created by staff');

            return $order->fresh(['table', 'items.modifiers', 'kitchenTickets', 'statusHistory']);
        });

        AuditLogger::record('order.created', $actor->id, $branchId, Order::class, $order->id, null, ['order_number' => $order->order_number], $request);

        event(new OrderUpdatedEvent($order->branch_id, $order->uuid, $order->order_number, $order->status, $order->payment_status, null, 'order.created'));
        foreach ($order->kitchenTickets as $kt) {
            event(new KitchenTicketUpdatedEvent($kt->branch_id, $kt->uuid, $kt->ticket_number, $order->uuid, $kt->status, $kt->priority, $kt->kitchen_station_id));
        }

        return ApiResponse::ok($order, [], 201);
    }

    public function addItems(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $order = Order::where('restaurant_id', $actor->restaurant_id)->where('uuid', $uuid)->firstOrFail();

        if (in_array($order->status, ['completed', 'cancelled'], true)) {
            return ApiResponse::error('ORDER_LOCKED', 'Cannot add items to a completed or cancelled order.', [], 422);
        }

        $validated = $request->validate([
            'items' => ['required', 'array', 'min:1', 'max:50'],
            'items.*.product_id' => ['required', 'integer'],
            'items.*.variation_id' => ['nullable', 'integer'],
            'items.*.quantity' => ['required', 'integer', 'min:1', 'max:99'],
            'items.*.modifier_ids' => ['nullable', 'array'],
            'items.*.modifier_ids.*' => ['integer'],
            'items.*.notes' => ['nullable', 'string', 'max:300'],
        ]);

        $restaurant = Restaurant::findOrFail($actor->restaurant_id);
        DB::transaction(function () use ($order, $restaurant, $validated) {
            $this->engine->appendOrderItemsAndCreateTickets($order, $restaurant, $validated['items']);
        });

        AuditLogger::record('order.items_added', $actor->id, $order->branch_id, Order::class, $order->id, null, null, $request);

        return ApiResponse::ok($order->fresh(['table', 'items.modifiers', 'kitchenTickets', 'statusHistory']));
    }

    public function updateStatus(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'status' => ['required', 'in:pending,confirmed,preparing,ready,served,completed,cancelled'],
            'reason' => ['nullable', 'string', 'max:255'],
        ]);

        $order = Order::where('restaurant_id', $actor->restaurant_id)->where('uuid', $uuid)->firstOrFail();
        $nextStatus = $validated['status'];

        if ($nextStatus === 'cancelled' && ! $actor->hasPermission('orders.cancel')) {
            return ApiResponse::error('FORBIDDEN', 'Cancelling orders requires orders.cancel permission.', [], 403);
        }

        $previous = $order->status;
        $timestamps = [];
        if ($nextStatus === 'confirmed' && ! $order->confirmed_at) $timestamps['confirmed_at'] = now();
        if ($nextStatus === 'ready') $timestamps['ready_at'] = now();
        if ($nextStatus === 'served') $timestamps['served_at'] = now();
        if ($nextStatus === 'completed') $timestamps['completed_at'] = now();
        if ($nextStatus === 'cancelled') {
            $timestamps['cancelled_at'] = now();
            $timestamps['cancellation_reason'] = $validated['reason'] ?? 'Cancelled by staff';
        }

        DB::transaction(function () use ($order, $nextStatus, $timestamps, $previous, $actor, $validated) {
            $order->update(array_merge(['status' => $nextStatus], $timestamps));

            if ($nextStatus === 'cancelled') {
                $activeItems = OrderItem::where('order_id', $order->id)->where('status', '!=', 'cancelled')->get()->all();
                OrderItem::where('order_id', $order->id)->where('status', '!=', 'cancelled')->update([
                    'status' => 'cancelled',
                    'cancellation_reason' => $validated['reason'] ?? 'Order cancelled',
                ]);
                KitchenTicket::where('order_id', $order->id)->update(['status' => 'cancelled']);
                if (! empty($activeItems)) {
                    $this->inventory->restoreForCancelledItems($order, $activeItems, $actor->id);
                }
            } elseif (in_array($nextStatus, ['preparing', 'ready', 'served'], true)) {
                KitchenTicket::where('order_id', $order->id)
                    ->where('status', '!=', 'cancelled')
                    ->update(['status' => $nextStatus]);
            }

            $this->engine->recordStatusChange($order, $previous, $nextStatus, $actor->id, $validated['reason'] ?? null);
        });

        AuditLogger::record('order.status_updated', $actor->id, $order->branch_id, Order::class, $order->id, ['status' => $previous], ['status' => $nextStatus], $request);

        $freshOrder = $order->fresh(['table', 'session', 'items.modifiers', 'kitchenTickets', 'statusHistory']);
        event(new OrderUpdatedEvent($freshOrder->branch_id, $freshOrder->uuid, $freshOrder->order_number, $freshOrder->status, $freshOrder->payment_status, $freshOrder->session?->uuid));

        return ApiResponse::ok($freshOrder);
    }

    public function cancelItem(Request $request, string $uuid, int $itemId): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'reason' => ['required', 'string', 'max:255'],
        ]);

        $order = Order::where('restaurant_id', $actor->restaurant_id)->where('uuid', $uuid)->firstOrFail();
        $item = OrderItem::where('order_id', $order->id)->findOrFail($itemId);
        $restaurant = Restaurant::findOrFail($actor->restaurant_id);

        DB::transaction(function () use ($item, $order, $restaurant, $actor, $validated) {
            if ($item->status !== 'cancelled') {
                $item->update([
                    'status' => 'cancelled',
                    'cancellation_reason' => $validated['reason'],
                ]);
                KitchenTicketItem::where('order_item_id', $item->id)->update(['status' => 'cancelled']);
                $this->engine->recalculateOrderTotals($order, $restaurant);
                $this->inventory->restoreForCancelledItems($order, [$item], $actor->id);
            }
        });

        AuditLogger::record('order.item_cancelled', $actor->id, $order->branch_id, OrderItem::class, $item->id, null, ['reason' => $validated['reason']], $request);

        return ApiResponse::ok($order->fresh(['table', 'items.modifiers', 'kitchenTickets', 'statusHistory']));
    }

    public function customerRequests(Request $request): JsonResponse
    {
        $branchId = (int) $request->query('branch_id', $request->user()->default_branch_id ?? 1);
        $rows = DB::table('customer_requests')
            ->join('restaurant_tables', 'customer_requests.table_id', '=', 'restaurant_tables.id')
            ->where('customer_requests.branch_id', $branchId)
            ->orderByDesc('customer_requests.id')
            ->limit(50)
            ->get([
                'customer_requests.*',
                'restaurant_tables.table_number',
                'restaurant_tables.name as table_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function resolveCustomerRequest(Request $request, string $uuid): JsonResponse
    {
        $validated = $request->validate([
            'status' => ['required', 'in:acknowledged,resolved'],
        ]);

        DB::table('customer_requests')->where('uuid', $uuid)->update([
            'status' => $validated['status'],
            'acknowledged_by_user_id' => $validated['status'] === 'acknowledged' ? $request->user()->id : DB::raw('acknowledged_by_user_id'),
            'resolved_by_user_id' => $validated['status'] === 'resolved' ? $request->user()->id : null,
            'acknowledged_at' => $validated['status'] === 'acknowledged' ? now() : DB::raw('acknowledged_at'),
            'resolved_at' => $validated['status'] === 'resolved' ? now() : null,
            'updated_at' => now(),
        ]);

        $row = DB::table('customer_requests')
            ->join('restaurant_tables', 'customer_requests.table_id', '=', 'restaurant_tables.id')
            ->where('customer_requests.uuid', $uuid)
            ->first(['customer_requests.*', 'restaurant_tables.table_number']);

        if ($row) {
            event(new CustomerRequestUpdatedEvent((int) $row->branch_id, $row->uuid, $row->request_type, $row->status, $row->table_number));
        }

        return ApiResponse::ok(['uuid' => $uuid, 'status' => $validated['status']]);
    }
}
