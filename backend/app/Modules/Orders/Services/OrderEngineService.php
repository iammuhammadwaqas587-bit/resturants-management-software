<?php

namespace App\Modules\Orders\Services;

use App\Modules\Inventory\Services\InventoryService;
use App\Modules\Kitchen\Models\KitchenTicket;
use App\Modules\Kitchen\Models\KitchenTicketItem;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Models\OrderItem;
use App\Modules\Orders\Models\OrderItemModifier;
use App\Modules\Orders\Models\OrderStatusHistory;
use App\Modules\Products\Models\Product;
use App\Modules\Restaurants\Models\Restaurant;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class OrderEngineService
{
    public function __construct(private readonly InventoryService $inventory)
    {
    }

    public function appendOrderItemsAndCreateTickets(
        Order $order,
        Restaurant $restaurant,
        array $rawItems,
        ?int $sessionGuestId = null
    ): array {
        $defaultStationId = DB::table('kitchen_stations')
            ->where('branch_id', $order->branch_id)
            ->orderBy('id')
            ->value('id');

        $createdItems = [];
        $itemsByStation = [];

        foreach ($rawItems as $index => $rawItem) {
            $product = Product::with(['variations', 'modifierGroups.modifiers'])
                ->where('restaurant_id', $restaurant->id)
                ->find($rawItem['product_id'] ?? 0);

            if (! $product) {
                throw ValidationException::withMessages([
                    "items.$index.product_id" => ['Selected product was not found.'],
                ]);
            }

            if (! $product->is_available || $product->is_sold_out) {
                throw ValidationException::withMessages([
                    "items.$index.product_id" => ["{$product->name} is currently unavailable or sold out."],
                ]);
            }

            $quantity = max(1, (int) ($rawItem['quantity'] ?? 1));
            $variation = null;
            if (! empty($rawItem['variation_id'])) {
                $variation = $product->variations->firstWhere('id', (int) $rawItem['variation_id']);
                if (! $variation || ! $variation->is_available) {
                    throw ValidationException::withMessages([
                        "items.$index.variation_id" => ["Selected variation for {$product->name} is invalid or unavailable."],
                    ]);
                }
            } elseif ($product->variations->isNotEmpty()) {
                $variation = $product->variations->firstWhere('is_default', true) ?? $product->variations->first();
            }

            $unitPrice = $this->resolveChannelPrice($product, $variation, $order->order_type);

            $requestedModifierIds = collect($rawItem['modifier_ids'] ?? [])
                ->map(fn ($id) => (int) $id)
                ->unique()
                ->values();

            $modifierSnapshots = [];
            $modifiersTotal = 0.0;

            foreach ($product->modifierGroups as $group) {
                if (! $group->is_active) {
                    continue;
                }
                $groupModIds = $group->modifiers->pluck('id')->all();
                $selectedInGroup = $requestedModifierIds->filter(fn ($id) => in_array($id, $groupModIds, true));

                $min = $group->is_required ? max(1, (int) $group->min_selections) : (int) $group->min_selections;
                $max = max(1, (int) $group->max_selections);

                if ($selectedInGroup->count() < $min || $selectedInGroup->count() > $max) {
                    throw ValidationException::withMessages([
                        "items.$index.modifier_ids" => [
                            "{$product->name}: {$group->name} requires between {$min} and {$max} selection(s).",
                        ],
                    ]);
                }

                foreach ($selectedInGroup as $modId) {
                    $mod = $group->modifiers->firstWhere('id', $modId);
                    if ($mod && $mod->is_available) {
                        $delta = round((float) $mod->price_delta, 2);
                        $modifiersTotal += $delta;
                        $modifierSnapshots[] = [
                            'modifier_id' => $mod->id,
                            'modifier_group_name' => $group->name,
                            'modifier_name' => $mod->name,
                            'price_delta' => $delta,
                        ];
                    }
                }
            }

            $stationId = DB::table('product_station_assignments')
                ->where('product_id', $product->id)
                ->value('kitchen_station_id') ?? $defaultStationId;

            $taxRate = $product->tax_rate_override !== null
                ? (float) $product->tax_rate_override
                : (float) $restaurant->default_tax_rate;

            $lineSubtotal = round(($unitPrice + $modifiersTotal) * $quantity, 2);
            $taxAmount = $restaurant->tax_inclusive
                ? round($lineSubtotal - ($lineSubtotal / (1 + ($taxRate / 100))), 2)
                : round($lineSubtotal * ($taxRate / 100), 2);

            $orderItem = OrderItem::create([
                'uuid' => (string) Str::uuid(),
                'order_id' => $order->id,
                'product_id' => $product->id,
                'variation_id' => $variation?->id,
                'kitchen_station_id' => $stationId,
                'session_guest_id' => $sessionGuestId,
                'product_name' => $product->name,
                'product_sku' => $variation?->sku ?? $product->sku,
                'variation_name' => $variation?->name,
                'quantity' => $quantity,
                'unit_price' => $unitPrice,
                'modifiers_total' => round($modifiersTotal, 2),
                'tax_rate' => $taxRate,
                'tax_amount' => $taxAmount,
                'line_total' => $lineSubtotal,
                'notes' => isset($rawItem['notes']) ? substr(trim((string) $rawItem['notes']), 0, 300) : null,
                'status' => 'queued',
            ]);

            foreach ($modifierSnapshots as $snap) {
                OrderItemModifier::create(array_merge($snap, ['order_item_id' => $orderItem->id]));
            }

            $createdItems[] = $orderItem;
            $stationKey = (string) ($stationId ?? 0);
            $itemsByStation[$stationKey][] = $orderItem;
        }

        foreach ($itemsByStation as $stationKey => $stationItems) {
            $stationId = $stationKey === '0' ? null : (int) $stationKey;
            $ticketCount = KitchenTicket::where('branch_id', $order->branch_id)->count() + 1;

            $ticket = KitchenTicket::create([
                'uuid' => (string) Str::uuid(),
                'branch_id' => $order->branch_id,
                'order_id' => $order->id,
                'kitchen_station_id' => $stationId,
                'ticket_number' => sprintf('KT-%04d', $ticketCount),
                'status' => 'queued',
                'priority' => 0,
            ]);

            foreach ($stationItems as $item) {
                KitchenTicketItem::create([
                    'kitchen_ticket_id' => $ticket->id,
                    'order_item_id' => $item->id,
                    'status' => 'queued',
                ]);
            }
        }

        $this->recalculateOrderTotals($order, $restaurant);
        $this->inventory->deductForOrderItems($order, $createdItems, $order->created_by_user_id);

        return $createdItems;
    }

    public function recalculateOrderTotals(Order $order, Restaurant $restaurant): Order
    {
        $activeItems = OrderItem::where('order_id', $order->id)
            ->where('status', '!=', 'cancelled')
            ->get();

        $subtotal = round((float) $activeItems->sum('line_total'), 2);
        $taxTotal = round((float) $activeItems->sum('tax_amount'), 2);

        $serviceChargeRate = $order->order_type === 'dine_in' ? (float) $restaurant->service_charge_rate : 0.0;
        $serviceCharge = round($subtotal * ($serviceChargeRate / 100), 2);
        $discountTotal = round((float) $order->discount_total, 2);

        $grandTotal = $restaurant->tax_inclusive
            ? max(0.0, round($subtotal + $serviceCharge - $discountTotal, 2))
            : max(0.0, round($subtotal + $taxTotal + $serviceCharge - $discountTotal, 2));

        $order->update([
            'subtotal' => $subtotal,
            'tax_total' => $taxTotal,
            'service_charge_total' => $serviceCharge,
            'grand_total' => $grandTotal,
        ]);

        return $order->fresh();
    }

    public function recordStatusChange(Order $order, ?string $fromStatus, string $toStatus, ?int $userId = null, ?string $notes = null): void
    {
        OrderStatusHistory::create([
            'order_id' => $order->id,
            'changed_by_user_id' => $userId,
            'from_status' => $fromStatus,
            'to_status' => $toStatus,
            'notes' => $notes,
            'created_at' => now(),
        ]);
    }

    public function nextOrderNumber(int $branchId): string
    {
        $seq = Order::where('branch_id', $branchId)->count() + 1;
        return sprintf('ORD-%s-%04d', now()->format('ymd'), $seq);
    }

    private function resolveChannelPrice(Product $product, ?object $variation, string $orderType): float
    {
        if ($variation) {
            if ($orderType === 'takeaway' && $variation->takeaway_price !== null) {
                return round((float) $variation->takeaway_price, 2);
            }
            if ($orderType === 'delivery' && $variation->delivery_price !== null) {
                return round((float) $variation->delivery_price, 2);
            }
            return round((float) $variation->price, 2);
        }

        if ($orderType === 'takeaway' && $product->takeaway_price !== null) {
            return round((float) $product->takeaway_price, 2);
        }
        if ($orderType === 'delivery' && $product->delivery_price !== null) {
            return round((float) $product->delivery_price, 2);
        }
        if ($orderType === 'dine_in' && $product->dine_in_price !== null) {
            return round((float) $product->dine_in_price, 2);
        }
        return round((float) $product->base_price, 2);
    }
}
