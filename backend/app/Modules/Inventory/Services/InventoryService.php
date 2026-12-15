<?php

namespace App\Modules\Inventory\Services;

use App\Modules\Inventory\Models\Ingredient;
use App\Modules\Inventory\Models\Recipe;
use App\Modules\Inventory\Models\StockMovement;
use App\Modules\Orders\Models\Order;
use App\Modules\Orders\Models\OrderItem;
use Illuminate\Support\Str;

class InventoryService
{
    public function convertUnits(float $quantity, string $fromUnit, string $toUnit): float
    {
        if ($fromUnit === $toUnit) {
            return $quantity;
        }
        if ($fromUnit === 'g' && $toUnit === 'kg') {
            return $quantity / 1000.0;
        }
        if ($fromUnit === 'kg' && $toUnit === 'g') {
            return $quantity * 1000.0;
        }
        if ($fromUnit === 'ml' && $toUnit === 'l') {
            return $quantity / 1000.0;
        }
        if ($fromUnit === 'l' && $toUnit === 'ml') {
            return $quantity * 1000.0;
        }

        return $quantity;
    }

    public function recordMovement(
        Ingredient $ingredient,
        string $movementType,
        float $quantityDelta,
        ?int $userId = null,
        ?float $unitCost = null,
        ?string $referenceType = null,
        ?int $referenceId = null,
        ?string $notes = null
    ): StockMovement {
        $locked = Ingredient::where('id', $ingredient->id)->lockForUpdate()->firstOrFail();
        $nextBalance = round((float) $locked->current_stock + $quantityDelta, 4);
        $locked->update(['current_stock' => $nextBalance]);

        return StockMovement::create([
            'uuid' => (string) Str::uuid(),
            'branch_id' => $locked->branch_id,
            'ingredient_id' => $locked->id,
            'user_id' => $userId,
            'movement_type' => $movementType,
            'quantity_delta' => round($quantityDelta, 4),
            'balance_after' => $nextBalance,
            'unit_cost' => round($unitCost ?? (float) $locked->unit_cost, 4),
            'reference_type' => $referenceType,
            'reference_id' => $referenceId,
            'notes' => $notes ? substr(trim($notes), 0, 300) : null,
            'created_at' => now(),
        ]);
    }

    /**
     * @param OrderItem[] $orderItems
     */
    public function deductForOrderItems(Order $order, array $orderItems, ?int $userId = null): void
    {
        $productIds = collect($orderItems)->pluck('product_id')->filter()->unique()->values()->all();
        if (empty($productIds)) {
            return;
        }

        $recipesByProduct = Recipe::with('items.ingredient')
            ->where('restaurant_id', $order->restaurant_id)
            ->whereIn('product_id', $productIds)
            ->get()
            ->keyBy('product_id');

        foreach ($orderItems as $item) {
            if (! $item->product_id || $item->status === 'cancelled') {
                continue;
            }
            $recipe = $recipesByProduct->get($item->product_id);
            if (! $recipe) {
                continue;
            }
            $yieldQty = max(0.001, (float) $recipe->yield_quantity);
            foreach ($recipe->items as $ri) {
                $ingredient = Ingredient::where('branch_id', $order->branch_id)
                    ->where(function ($q) use ($ri) {
                        $q->where('id', $ri->ingredient_id);
                        if ($ri->ingredient?->sku) {
                            $q->orWhere('sku', $ri->ingredient->sku);
                        }
                    })
                    ->first();

                if (! $ingredient) {
                    continue;
                }

                $wastageMultiplier = 1.0 + ((float) $ri->wastage_factor_pct / 100.0);
                $rawNeed = ((float) $ri->quantity_required * $wastageMultiplier * (int) $item->quantity) / $yieldQty;
                $converted = round($this->convertUnits($rawNeed, $ri->unit, $ingredient->base_unit), 4);
                if ($converted > 0) {
                    $this->recordMovement(
                        $ingredient,
                        'order_deduction',
                        -$converted,
                        $userId,
                        (float) $ingredient->unit_cost,
                        Order::class,
                        $order->id,
                        "Order {$order->order_number}: {$item->quantity}x {$item->product_name}"
                    );
                }
            }
        }
    }

    /**
     * @param OrderItem[] $orderItems
     */
    public function restoreForCancelledItems(Order $order, array $orderItems, ?int $userId = null): void
    {
        $productIds = collect($orderItems)->pluck('product_id')->filter()->unique()->values()->all();
        if (empty($productIds)) {
            return;
        }

        $recipesByProduct = Recipe::with('items.ingredient')
            ->where('restaurant_id', $order->restaurant_id)
            ->whereIn('product_id', $productIds)
            ->get()
            ->keyBy('product_id');

        foreach ($orderItems as $item) {
            if (! $item->product_id) {
                continue;
            }
            $recipe = $recipesByProduct->get($item->product_id);
            if (! $recipe) {
                continue;
            }
            $yieldQty = max(0.001, (float) $recipe->yield_quantity);
            foreach ($recipe->items as $ri) {
                $ingredient = Ingredient::where('branch_id', $order->branch_id)
                    ->where(function ($q) use ($ri) {
                        $q->where('id', $ri->ingredient_id);
                        if ($ri->ingredient?->sku) {
                            $q->orWhere('sku', $ri->ingredient->sku);
                        }
                    })
                    ->first();

                if (! $ingredient) {
                    continue;
                }

                $wastageMultiplier = 1.0 + ((float) $ri->wastage_factor_pct / 100.0);
                $rawNeed = ((float) $ri->quantity_required * $wastageMultiplier * (int) $item->quantity) / $yieldQty;
                $converted = round($this->convertUnits($rawNeed, $ri->unit, $ingredient->base_unit), 4);
                if ($converted > 0) {
                    $this->recordMovement(
                        $ingredient,
                        'order_void_return',
                        $converted,
                        $userId,
                        (float) $ingredient->unit_cost,
                        Order::class,
                        $order->id,
                        "Void return {$order->order_number}: {$item->quantity}x {$item->product_name}"
                    );
                }
            }
        }
    }
}
