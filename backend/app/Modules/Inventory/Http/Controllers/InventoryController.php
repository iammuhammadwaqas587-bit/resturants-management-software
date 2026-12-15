<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Inventory\Models\Ingredient;
use App\Modules\Inventory\Models\Recipe;
use App\Modules\Inventory\Models\RecipeItem;
use App\Modules\Inventory\Models\StockMovement;
use App\Modules\Inventory\Models\WastageLog;
use App\Modules\Inventory\Services\InventoryService;
use App\Modules\Products\Models\Product;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class InventoryController
{
    public function __construct(private readonly InventoryService $inventory)
    {
    }

    public function ingredients(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $rows = Ingredient::where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->orderBy('name')
            ->get()
            ->map(function (Ingredient $ing) {
                $stock = (float) $ing->current_stock;
                $reorder = (float) $ing->reorder_point;
                return array_merge($ing->toArray(), [
                    'stock_status' => $stock <= 0 ? 'out_of_stock' : ($stock <= $reorder ? 'low_stock' : 'in_stock'),
                    'stock_value' => round(max(0, $stock) * (float) $ing->unit_cost, 2),
                ]);
            });

        return ApiResponse::ok($rows);
    }

    public function storeIngredient(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'name' => ['required', 'string', 'max:160'],
            'sku' => ['required', 'string', 'max:64'],
            'category' => ['required', 'in:produce,meat,dairy,dry_goods,beverage,packaging,other'],
            'base_unit' => ['required', 'in:kg,g,l,ml,pcs'],
            'current_stock' => ['nullable', 'numeric', 'min:0'],
            'par_level' => ['nullable', 'numeric', 'min:0'],
            'reorder_point' => ['nullable', 'numeric', 'min:0'],
            'unit_cost' => ['required', 'numeric', 'min:0'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        $sku = strtoupper(trim($validated['sku']));
        if (Ingredient::where('branch_id', $branchId)->where('sku', $sku)->exists()) {
            return ApiResponse::error('DUPLICATE_SKU', 'An ingredient with this SKU already exists on this branch.', [], 422);
        }

        $initialStock = round((float) ($validated['current_stock'] ?? 0), 4);
        $unitCost = round((float) $validated['unit_cost'], 4);

        $ingredient = DB::transaction(function () use ($actor, $branchId, $validated, $sku, $initialStock, $unitCost) {
            $ing = Ingredient::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'branch_id' => $branchId,
                'name' => trim($validated['name']),
                'sku' => $sku,
                'category' => $validated['category'],
                'base_unit' => $validated['base_unit'],
                'current_stock' => 0,
                'par_level' => round((float) ($validated['par_level'] ?? 0), 4),
                'reorder_point' => round((float) ($validated['reorder_point'] ?? 0), 4),
                'unit_cost' => $unitCost,
                'is_active' => true,
            ]);

            if ($initialStock > 0) {
                $this->inventory->recordMovement(
                    $ing,
                    'opening_balance',
                    $initialStock,
                    $actor->id,
                    $unitCost,
                    Ingredient::class,
                    $ing->id,
                    'Opening inventory balance'
                );
            }

            return $ing->fresh();
        });

        AuditLogger::record('ingredient.created', $actor->id, $branchId, Ingredient::class, $ingredient->id, null, ['sku' => $sku], $request);

        return ApiResponse::ok($ingredient, [], 201);
    }

    public function adjustStock(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'adjustment_type' => ['required', 'in:adjustment_in,adjustment_out'],
            'quantity' => ['required', 'numeric', 'gt:0'],
            'notes' => ['required', 'string', 'max:300'],
        ]);

        $ingredient = Ingredient::where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        $delta = $validated['adjustment_type'] === 'adjustment_in'
            ? (float) $validated['quantity']
            : -(float) $validated['quantity'];

        $movement = DB::transaction(fn () => $this->inventory->recordMovement(
            $ingredient,
            $validated['adjustment_type'],
            $delta,
            $actor->id,
            (float) $ingredient->unit_cost,
            Ingredient::class,
            $ingredient->id,
            $validated['notes']
        ));

        AuditLogger::record('ingredient.adjusted', $actor->id, $ingredient->branch_id, Ingredient::class, $ingredient->id, null, [
            'type' => $validated['adjustment_type'],
            'delta' => $delta,
        ], $request);

        return ApiResponse::ok([
            'ingredient' => $ingredient->fresh(),
            'movement' => $movement,
        ]);
    }

    public function movements(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);
        $ingredientId = $request->query('ingredient_id') ? (int) $request->query('ingredient_id') : null;

        $rows = StockMovement::with('ingredient')
            ->where('branch_id', $branchId)
            ->when($ingredientId, fn ($q) => $q->where('ingredient_id', $ingredientId))
            ->orderByDesc('id')
            ->limit(150)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function recipes(Request $request): JsonResponse
    {
        $actor = $request->user();
        $recipes = Recipe::with(['product', 'items.ingredient'])
            ->where('restaurant_id', $actor->restaurant_id)
            ->orderByDesc('id')
            ->get()
            ->map(function (Recipe $recipe) {
                $totalCost = 0.0;
                $yield = max(0.001, (float) $recipe->yield_quantity);
                $items = $recipe->items->map(function (RecipeItem $ri) use (&$totalCost, $yield) {
                    $ing = $ri->ingredient;
                    $lineCost = 0.0;
                    if ($ing) {
                        $convertedQty = $this->inventory->convertUnits(
                            (float) $ri->quantity_required * (1 + ((float) $ri->wastage_factor_pct / 100.0)),
                            $ri->unit,
                            $ing->base_unit
                        );
                        $lineCost = round(($convertedQty * (float) $ing->unit_cost) / $yield, 4);
                        $totalCost += $lineCost;
                    }
                    return array_merge($ri->toArray(), ['unit_line_cost' => $lineCost]);
                });

                $sellingPrice = (float) ($recipe->product?->base_price ?? 0);
                $costPerServing = round($totalCost, 2);
                $marginPct = $sellingPrice > 0
                    ? round((($sellingPrice - $costPerServing) / $sellingPrice) * 100, 1)
                    : 0.0;

                return [
                    'id' => $recipe->id,
                    'uuid' => $recipe->uuid,
                    'product_id' => $recipe->product_id,
                    'product_name' => $recipe->product?->name,
                    'product_price' => $sellingPrice,
                    'yield_quantity' => $recipe->yield_quantity,
                    'notes' => $recipe->notes,
                    'estimated_cost' => $costPerServing,
                    'gross_margin_pct' => $marginPct,
                    'items' => $items->values(),
                ];
            });

        return ApiResponse::ok($recipes);
    }

    public function upsertRecipe(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'product_id' => ['required', 'integer'],
            'yield_quantity' => ['nullable', 'numeric', 'gt:0'],
            'notes' => ['nullable', 'string', 'max:300'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.ingredient_id' => ['required', 'integer'],
            'items.*.quantity_required' => ['required', 'numeric', 'gt:0'],
            'items.*.unit' => ['required', 'in:kg,g,l,ml,pcs'],
            'items.*.wastage_factor_pct' => ['nullable', 'numeric', 'min:0', 'max:90'],
        ]);

        $product = Product::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['product_id']);

        $recipe = DB::transaction(function () use ($actor, $product, $validated) {
            $recipe = Recipe::updateOrCreate(
                ['product_id' => $product->id],
                [
                    'uuid' => Recipe::where('product_id', $product->id)->value('uuid') ?? (string) Str::uuid(),
                    'restaurant_id' => $actor->restaurant_id,
                    'yield_quantity' => round((float) ($validated['yield_quantity'] ?? 1), 3),
                    'notes' => $validated['notes'] ?? null,
                ]
            );

            RecipeItem::where('recipe_id', $recipe->id)->delete();
            foreach ($validated['items'] as $row) {
                Ingredient::where('restaurant_id', $actor->restaurant_id)->findOrFail($row['ingredient_id']);
                RecipeItem::create([
                    'recipe_id' => $recipe->id,
                    'ingredient_id' => (int) $row['ingredient_id'],
                    'quantity_required' => round((float) $row['quantity_required'], 4),
                    'unit' => $row['unit'],
                    'wastage_factor_pct' => round((float) ($row['wastage_factor_pct'] ?? 0), 2),
                ]);
            }

            return $recipe->fresh(['product', 'items.ingredient']);
        });

        AuditLogger::record('recipe.saved', $actor->id, $actor->default_branch_id, Recipe::class, $recipe->id, null, [
            'product_id' => $product->id,
        ], $request);

        return ApiResponse::ok($recipe, [], 201);
    }

    public function wastage(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $rows = WastageLog::with('ingredient')
            ->where('branch_id', $branchId)
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeWastage(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'ingredient_id' => ['required', 'integer'],
            'quantity' => ['required', 'numeric', 'gt:0'],
            'reason' => ['required', 'in:spoiled,expired,spill,prep_trim,burnt,other'],
            'notes' => ['nullable', 'string', 'max:300'],
        ]);

        $ingredient = Ingredient::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['ingredient_id']);
        $qty = round((float) $validated['quantity'], 4);
        $estimatedCost = round($qty * (float) $ingredient->unit_cost, 2);

        $log = DB::transaction(function () use ($actor, $ingredient, $validated, $qty, $estimatedCost) {
            $log = WastageLog::create([
                'uuid' => (string) Str::uuid(),
                'branch_id' => $ingredient->branch_id,
                'ingredient_id' => $ingredient->id,
                'logged_by_user_id' => $actor->id,
                'quantity' => $qty,
                'reason' => $validated['reason'],
                'estimated_cost' => $estimatedCost,
                'notes' => $validated['notes'] ?? null,
                'logged_at' => now(),
            ]);

            $this->inventory->recordMovement(
                $ingredient,
                'wastage',
                -$qty,
                $actor->id,
                (float) $ingredient->unit_cost,
                WastageLog::class,
                $log->id,
                "Wastage ({$validated['reason']}): " . ($validated['notes'] ?? $ingredient->name)
            );

            return $log->fresh('ingredient');
        });

        AuditLogger::record('wastage.logged', $actor->id, $ingredient->branch_id, WastageLog::class, $log->id, null, [
            'ingredient_id' => $ingredient->id,
            'quantity' => $qty,
            'estimated_cost' => $estimatedCost,
        ], $request);

        return ApiResponse::ok($log, [], 201);
    }
}
