<?php

namespace App\Modules\Waiters\Http\Controllers;

use App\Events\KitchenTicketUpdatedEvent;
use App\Events\OrderUpdatedEvent;
use App\Modules\Kitchen\Models\KitchenTicket;
use App\Modules\Kitchen\Models\KitchenTicketItem;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Models\OrderItem;
use App\Modules\Orders\Services\OrderEngineService;
use App\Modules\Tables\Models\Floor;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class WaiterDashboardController
{
    public function __construct(private readonly OrderEngineService $engine)
    {
    }

    public function overview(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $readyOrders = Order::query()
            ->where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->where('status', 'ready')
            ->with(['table', 'items.modifiers', 'kitchenTickets'])
            ->orderBy('ready_at')
            ->get();

        $requests = DB::table('customer_requests')
            ->join('restaurant_tables', 'customer_requests.table_id', '=', 'restaurant_tables.id')
            ->where('customer_requests.branch_id', $branchId)
            ->whereIn('customer_requests.status', ['pending', 'acknowledged'])
            ->orderByDesc('customer_requests.id')
            ->get([
                'customer_requests.*',
                'restaurant_tables.table_number',
                'restaurant_tables.name as table_name',
            ]);

        $floors = Floor::where('branch_id', $branchId)
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->with(['tables' => fn ($q) => $q->where('is_active', true)->orderBy('id')->with('activeSession.guests')])
            ->get();

        $activeOrdersByTable = Order::query()
            ->where('branch_id', $branchId)
            ->whereNotIn('status', ['completed', 'cancelled'])
            ->get()
            ->groupBy('table_id');

        $floorSnapshot = $floors->map(function ($floor) use ($activeOrdersByTable) {
            return [
                'id' => $floor->id,
                'name' => $floor->name,
                'tables' => $floor->tables->map(function ($t) use ($activeOrdersByTable) {
                    $tableOrders = $activeOrdersByTable->get($t->id, collect());
                    return [
                        'id' => $t->id,
                        'uuid' => $t->uuid,
                        'table_number' => $t->table_number,
                        'name' => $t->name,
                        'capacity' => $t->capacity,
                        'status' => $t->status,
                        'guest_count' => $t->activeSession?->guests?->count() ?? 0,
                        'active_orders_count' => $tableOrders->count(),
                        'unpaid_total' => round((float) $tableOrders->where('payment_status', '!=', 'paid')->sum('grand_total'), 2),
                    ];
                })->values(),
            ];
        });

        return ApiResponse::ok([
            'ready_orders' => $readyOrders,
            'pending_requests' => $requests,
            'floors' => $floorSnapshot,
        ]);
    }

    public function markServed(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $order = Order::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->with(['session', 'kitchenTickets'])
            ->firstOrFail();

        if (in_array($order->status, ['completed', 'cancelled'], true)) {
            return ApiResponse::error('ORDER_LOCKED', 'Completed or cancelled orders cannot be marked served.', [], 422);
        }

        $previous = $order->status;
        $now = now();

        DB::transaction(function () use ($order, $previous, $actor, $now) {
            $order->update(['status' => 'served', 'served_at' => $now]);

            OrderItem::where('order_id', $order->id)
                ->where('status', '!=', 'cancelled')
                ->update(['status' => 'served']);

            $tickets = KitchenTicket::where('order_id', $order->id)
                ->where('status', '!=', 'cancelled')
                ->get();

            foreach ($tickets as $kt) {
                $kt->update(['status' => 'served', 'served_at' => $now]);
                KitchenTicketItem::where('kitchen_ticket_id', $kt->id)
                    ->where('status', '!=', 'cancelled')
                    ->update(['status' => 'served']);
            }

            $this->engine->recordStatusChange($order, $previous, 'served', $actor->id, 'Picked up & served by waiter');
        });

        $freshOrder = $order->fresh(['table', 'session', 'items.modifiers', 'kitchenTickets']);

        foreach ($freshOrder->kitchenTickets as $kt) {
            event(new KitchenTicketUpdatedEvent(
                $kt->branch_id,
                $kt->uuid,
                $kt->ticket_number,
                $freshOrder->uuid,
                $kt->status,
                $kt->priority,
                $kt->kitchen_station_id
            ));
        }

        event(new OrderUpdatedEvent(
            $freshOrder->branch_id,
            $freshOrder->uuid,
            $freshOrder->order_number,
            $freshOrder->status,
            $freshOrder->payment_status,
            $freshOrder->session?->uuid
        ));

        AuditLogger::record('order.served_by_waiter', $actor->id, $freshOrder->branch_id, Order::class, $freshOrder->id, ['from' => $previous], ['to' => 'served'], $request);

        return ApiResponse::ok($freshOrder);
    }
}
