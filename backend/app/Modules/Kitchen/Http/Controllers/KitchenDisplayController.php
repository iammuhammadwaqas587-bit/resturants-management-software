<?php

namespace App\Modules\Kitchen\Http\Controllers;

use App\Events\KitchenTicketUpdatedEvent;
use App\Events\OrderUpdatedEvent;
use App\Modules\Kitchen\Models\KitchenTicket;
use App\Modules\Kitchen\Models\KitchenTicketItem;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Models\OrderItem;
use App\Modules\Orders\Services\OrderEngineService;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class KitchenDisplayController
{
    public function __construct(private readonly OrderEngineService $engine)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);
        $stationId = $request->query('station_id') ? (int) $request->query('station_id') : null;
        $status = $request->query('status');
        $includeServed = $request->boolean('include_served', false);

        $stationsById = DB::table('kitchen_stations')
            ->where('branch_id', $branchId)
            ->pluck('name', 'id');

        $tickets = KitchenTicket::query()
            ->where('branch_id', $branchId)
            ->whereHas('order', fn ($q) => $q->where('restaurant_id', $actor->restaurant_id))
            ->when($stationId, fn ($q) => $q->where('kitchen_station_id', $stationId))
            ->when($status, fn ($q) => $q->where('status', $status))
            ->when(! $status && ! $includeServed, fn ($q) => $q->whereIn('status', ['queued', 'preparing', 'ready']))
            ->with(['order.table', 'order.session', 'items.orderItem.modifiers'])
            ->orderByDesc('priority')
            ->orderBy('id')
            ->limit(120)
            ->get()
            ->map(function (KitchenTicket $ticket) use ($stationsById) {
                $order = $ticket->order;
                return [
                    'id' => $ticket->id,
                    'uuid' => $ticket->uuid,
                    'branch_id' => $ticket->branch_id,
                    'order_id' => $ticket->order_id,
                    'order_uuid' => $order?->uuid,
                    'order_number' => $order?->order_number,
                    'order_type' => $order?->order_type,
                    'order_source' => $order?->source,
                    'customer_name' => $order?->customer_name,
                    'order_notes' => $order?->notes,
                    'table' => $order?->table ? [
                        'id' => $order->table->id,
                        'table_number' => $order->table->table_number,
                        'name' => $order->table->name,
                    ] : null,
                    'kitchen_station_id' => $ticket->kitchen_station_id,
                    'station_name' => $ticket->kitchen_station_id ? ($stationsById[$ticket->kitchen_station_id] ?? 'Kitchen') : 'Main Kitchen',
                    'ticket_number' => $ticket->ticket_number,
                    'status' => $ticket->status,
                    'priority' => $ticket->priority,
                    'started_at' => $ticket->started_at,
                    'ready_at' => $ticket->ready_at,
                    'served_at' => $ticket->served_at,
                    'bumped_at' => $ticket->bumped_at,
                    'recalled_at' => $ticket->recalled_at,
                    'created_at' => $ticket->created_at,
                    'items' => $ticket->items->map(function (KitchenTicketItem $ti) {
                        $oi = $ti->orderItem;
                        return [
                            'id' => $ti->id,
                            'order_item_id' => $ti->order_item_id,
                            'status' => $ti->status,
                            'product_name' => $oi?->product_name ?? 'Item',
                            'variation_name' => $oi?->variation_name,
                            'quantity' => $oi?->quantity ?? 1,
                            'notes' => $oi?->notes,
                            'cancellation_reason' => $oi?->cancellation_reason,
                            'modifiers' => $oi ? $oi->modifiers->map(fn ($m) => [
                                'modifier_group_name' => $m->modifier_group_name,
                                'modifier_name' => $m->modifier_name,
                            ])->values() : [],
                        ];
                    })->values(),
                ];
            });

        return ApiResponse::ok($tickets->values());
    }

    public function updateStatus(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'status' => ['required', 'in:queued,preparing,ready,served'],
            'recall' => ['nullable', 'boolean'],
        ]);

        $ticket = KitchenTicket::where('uuid', $uuid)
            ->whereHas('order', fn ($q) => $q->where('restaurant_id', $actor->restaurant_id))
            ->with(['order.session', 'items'])
            ->firstOrFail();

        if ($ticket->status === 'cancelled') {
            return ApiResponse::error('TICKET_CANCELLED', 'Cancelled kitchen tickets cannot change state.', [], 422);
        }

        $nextStatus = $validated['status'];
        $isRecall = (bool) ($validated['recall'] ?? false);
        $now = now();

        DB::transaction(function () use ($ticket, $nextStatus, $isRecall, $actor, $now) {
            $updates = [
                'status' => $nextStatus,
                'assigned_to_user_id' => $actor->id,
            ];
            if ($nextStatus === 'preparing' && ! $ticket->started_at) {
                $updates['started_at'] = $now;
            }
            if ($nextStatus === 'ready') {
                $updates['ready_at'] = $now;
                $updates['bumped_at'] = $now;
            }
            if ($nextStatus === 'served') {
                $updates['served_at'] = $now;
                $updates['bumped_at'] = $now;
            }
            if ($isRecall) {
                $updates['recalled_at'] = $now;
            }

            $ticket->update($updates);

            KitchenTicketItem::where('kitchen_ticket_id', $ticket->id)
                ->where('status', '!=', 'cancelled')
                ->update(['status' => $nextStatus]);

            $itemIds = $ticket->items->where('status', '!=', 'cancelled')->pluck('order_item_id')->all();
            if (! empty($itemIds)) {
                OrderItem::whereIn('id', $itemIds)
                    ->where('status', '!=', 'cancelled')
                    ->update(['status' => $nextStatus]);
            }

            $this->syncParentOrderStatus($ticket->order, $actor->id);
        });

        $freshOrder = $ticket->order->fresh(['session']);

        event(new KitchenTicketUpdatedEvent(
            $ticket->branch_id,
            $ticket->uuid,
            $ticket->ticket_number,
            $freshOrder->uuid,
            $nextStatus,
            $ticket->priority,
            $ticket->kitchen_station_id
        ));

        event(new OrderUpdatedEvent(
            $freshOrder->branch_id,
            $freshOrder->uuid,
            $freshOrder->order_number,
            $freshOrder->status,
            $freshOrder->payment_status,
            $freshOrder->session?->uuid
        ));

        AuditLogger::record('kitchen_ticket.status_updated', $actor->id, $ticket->branch_id, KitchenTicket::class, $ticket->id, null, [
            'status' => $nextStatus,
            'recalled' => $isRecall,
        ], $request);

        return ApiResponse::ok($ticket->fresh(['items']));
    }

    public function updateItemStatus(Request $request, string $uuid, int $itemId): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'status' => ['required', 'in:queued,preparing,ready,served'],
        ]);

        $ticket = KitchenTicket::where('uuid', $uuid)
            ->whereHas('order', fn ($q) => $q->where('restaurant_id', $actor->restaurant_id))
            ->with(['order.session', 'items'])
            ->firstOrFail();

        $ticketItem = KitchenTicketItem::where('kitchen_ticket_id', $ticket->id)
            ->where('id', $itemId)
            ->firstOrFail();

        if ($ticketItem->status === 'cancelled') {
            return ApiResponse::error('ITEM_CANCELLED', 'Cancelled item cannot be updated.', [], 422);
        }

        $nextStatus = $validated['status'];

        DB::transaction(function () use ($ticket, $ticketItem, $nextStatus, $actor) {
            $ticketItem->update(['status' => $nextStatus]);
            OrderItem::where('id', $ticketItem->order_item_id)
                ->where('status', '!=', 'cancelled')
                ->update(['status' => $nextStatus]);

            $activeItems = KitchenTicketItem::where('kitchen_ticket_id', $ticket->id)
                ->where('status', '!=', 'cancelled')
                ->get();

            if ($activeItems->isNotEmpty()) {
                $statuses = $activeItems->pluck('status');
                $ticketStatus = $ticket->status;
                $now = now();

                if ($statuses->every(fn ($s) => $s === 'served')) {
                    $ticketStatus = 'served';
                    $ticket->update(['status' => 'served', 'served_at' => $now, 'bumped_at' => $now]);
                } elseif ($statuses->every(fn ($s) => in_array($s, ['ready', 'served'], true))) {
                    $ticketStatus = 'ready';
                    $ticket->update(['status' => 'ready', 'ready_at' => $now]);
                } elseif ($statuses->contains('preparing') || $statuses->contains('ready')) {
                    $ticketStatus = 'preparing';
                    $ticket->update(['status' => 'preparing', 'started_at' => $ticket->started_at ?? $now]);
                }
            }

            $this->syncParentOrderStatus($ticket->order, $actor->id);
        });

        $freshTicket = $ticket->fresh(['items']);
        $freshOrder = $ticket->order->fresh(['session']);

        event(new KitchenTicketUpdatedEvent(
            $freshTicket->branch_id,
            $freshTicket->uuid,
            $freshTicket->ticket_number,
            $freshOrder->uuid,
            $freshTicket->status,
            $freshTicket->priority,
            $freshTicket->kitchen_station_id
        ));

        event(new OrderUpdatedEvent(
            $freshOrder->branch_id,
            $freshOrder->uuid,
            $freshOrder->order_number,
            $freshOrder->status,
            $freshOrder->payment_status,
            $freshOrder->session?->uuid
        ));

        return ApiResponse::ok($freshTicket);
    }

    public function updatePriority(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'priority' => ['required', 'integer', 'min:0', 'max:5'],
        ]);

        $ticket = KitchenTicket::where('uuid', $uuid)
            ->whereHas('order', fn ($q) => $q->where('restaurant_id', $actor->restaurant_id))
            ->with('order')
            ->firstOrFail();

        $ticket->update(['priority' => $validated['priority']]);

        event(new KitchenTicketUpdatedEvent(
            $ticket->branch_id,
            $ticket->uuid,
            $ticket->ticket_number,
            $ticket->order->uuid,
            $ticket->status,
            $ticket->priority,
            $ticket->kitchen_station_id
        ));

        return ApiResponse::ok($ticket->fresh());
    }

    private function syncParentOrderStatus(Order $order, int $actorId): void
    {
        if (in_array($order->status, ['completed', 'cancelled'], true)) {
            return;
        }

        $activeTickets = KitchenTicket::where('order_id', $order->id)
            ->where('status', '!=', 'cancelled')
            ->get();

        if ($activeTickets->isEmpty()) {
            return;
        }

        $statuses = $activeTickets->pluck('status');
        $target = $order->status;

        if ($statuses->every(fn ($s) => $s === 'served')) {
            $target = 'served';
        } elseif ($statuses->every(fn ($s) => in_array($s, ['ready', 'served'], true))) {
            $target = 'ready';
        } elseif ($statuses->contains('preparing') || $statuses->contains('ready') || $statuses->contains('served')) {
            $target = 'preparing';
        } else {
            $target = 'confirmed';
        }

        if ($target !== $order->status) {
            $previous = $order->status;
            $timestamps = [];
            if ($target === 'ready') $timestamps['ready_at'] = now();
            if ($target === 'served') $timestamps['served_at'] = now();
            $order->update(array_merge(['status' => $target], $timestamps));
            $this->engine->recordStatusChange($order, $previous, $target, $actorId, 'Synchronized from Kitchen Display');
        }
    }
}
