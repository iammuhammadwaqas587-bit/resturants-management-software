<?php

namespace App\Modules\Products\Http\Controllers;

use App\Modules\Menus\Models\MenuCategory;
use App\Modules\Products\Models\Allergen;
use App\Modules\Products\Models\Product;
use App\Modules\Products\Models\ProductSchedule;
use App\Modules\Products\Models\ProductVariation;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ProductController
{
    public function index(Request $request): JsonResponse
    {
        $query = Product::query()
            ->where('restaurant_id', $request->user()->restaurant_id)
            ->with(['category', 'variations', 'modifierGroups.modifiers', 'allergens', 'schedules', 'images'])
            ->orderBy('sort_order')
            ->orderBy('name');

        if ($request->filled('category_id')) {
            $query->where('category_id', (int) $request->input('category_id'));
        }

        if ($request->filled('search')) {
            $term = '%' . trim((string) $request->input('search')) . '%';
            $query->where(fn ($q) => $q->where('name', 'like', $term)->orWhere('sku', 'like', $term));
        }

        return ApiResponse::ok($query->get());
    }

    public function allergens(): JsonResponse
    {
        return ApiResponse::ok(Allergen::orderBy('id')->get());
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $this->validateProductPayload($request);
        $actor = $request->user();

        MenuCategory::whereHas('menu', fn ($q) => $q->where('restaurant_id', $actor->restaurant_id))
            ->findOrFail($validated['category_id']);

        $product = DB::transaction(function () use ($validated, $actor) {
            $product = Product::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'category_id' => $validated['category_id'],
                'name' => $validated['name'],
                'description' => $validated['description'] ?? null,
                'sku' => strtoupper($validated['sku']),
                'base_price' => $validated['base_price'],
                'dine_in_price' => $validated['dine_in_price'] ?? $validated['base_price'],
                'takeaway_price' => $validated['takeaway_price'] ?? $validated['base_price'],
                'delivery_price' => $validated['delivery_price'] ?? $validated['base_price'],
                'tax_rate_override' => $validated['tax_rate_override'] ?? null,
                'prep_time_minutes' => $validated['prep_time_minutes'] ?? 12,
                'is_available' => $validated['is_available'] ?? true,
                'is_sold_out' => $validated['is_sold_out'] ?? false,
                'dietary_tags' => $validated['dietary_tags'] ?? [],
                'spice_level' => $validated['spice_level'] ?? 0,
            ]);

            $this->syncRelations($product, $validated);
            return $product;
        });

        AuditLogger::record('product.created', $actor->id, $actor->default_branch_id, Product::class, $product->id, null, [
            'name' => $product->name,
            'sku' => $product->sku,
            'base_price' => $product->base_price,
        ], $request);

        return ApiResponse::ok(
            $product->load(['category', 'variations', 'modifierGroups.modifiers', 'allergens', 'schedules']),
            [],
            201
        );
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $actor = $request->user();
        $product = Product::where('restaurant_id', $actor->restaurant_id)->findOrFail($id);
        $validated = $this->validateProductPayload($request, $product->id);

        $old = ['name' => $product->name, 'base_price' => $product->base_price];

        DB::transaction(function () use ($product, $validated) {
            $product->update([
                'category_id' => $validated['category_id'],
                'name' => $validated['name'],
                'description' => $validated['description'] ?? null,
                'sku' => strtoupper($validated['sku']),
                'base_price' => $validated['base_price'],
                'dine_in_price' => $validated['dine_in_price'] ?? $validated['base_price'],
                'takeaway_price' => $validated['takeaway_price'] ?? $validated['base_price'],
                'delivery_price' => $validated['delivery_price'] ?? $validated['base_price'],
                'tax_rate_override' => $validated['tax_rate_override'] ?? null,
                'prep_time_minutes' => $validated['prep_time_minutes'] ?? $product->prep_time_minutes,
                'is_available' => $validated['is_available'] ?? $product->is_available,
                'is_sold_out' => $validated['is_sold_out'] ?? $product->is_sold_out,
                'dietary_tags' => $validated['dietary_tags'] ?? [],
                'spice_level' => $validated['spice_level'] ?? 0,
            ]);

            $this->syncRelations($product, $validated, true);
        });

        AuditLogger::record('product.updated', $actor->id, $actor->default_branch_id, Product::class, $product->id, $old, [
            'name' => $product->name,
            'base_price' => $product->base_price,
        ], $request);

        return ApiResponse::ok($product->fresh(['category', 'variations', 'modifierGroups.modifiers', 'allergens', 'schedules']));
    }

    public function toggleAvailability(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'is_available' => ['sometimes', 'boolean'],
            'is_sold_out' => ['sometimes', 'boolean'],
        ]);

        $actor = $request->user();
        $product = Product::where('restaurant_id', $actor->restaurant_id)->findOrFail($id);
        $product->update($validated);

        AuditLogger::record('product.availability_updated', $actor->id, $actor->default_branch_id, Product::class, $product->id, null, $validated, $request);

        return ApiResponse::ok($product);
    }

    private function validateProductPayload(Request $request, ?int $ignoreId = null): array
    {
        return $request->validate([
            'category_id' => ['required', 'integer', 'exists:menu_categories,id'],
            'name' => ['required', 'string', 'max:160'],
            'description' => ['nullable', 'string'],
            'sku' => ['required', 'string', 'max:64'],
            'base_price' => ['required', 'numeric', 'min:0'],
            'dine_in_price' => ['nullable', 'numeric', 'min:0'],
            'takeaway_price' => ['nullable', 'numeric', 'min:0'],
            'delivery_price' => ['nullable', 'numeric', 'min:0'],
            'tax_rate_override' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'prep_time_minutes' => ['nullable', 'integer', 'min:1', 'max:240'],
            'is_available' => ['sometimes', 'boolean'],
            'is_sold_out' => ['sometimes', 'boolean'],
            'dietary_tags' => ['nullable', 'array'],
            'dietary_tags.*' => ['string', 'max:32'],
            'spice_level' => ['nullable', 'integer', 'min:0', 'max:5'],
            'allergen_ids' => ['nullable', 'array'],
            'allergen_ids.*' => ['integer', 'exists:allergens,id'],
            'modifier_group_ids' => ['nullable', 'array'],
            'modifier_group_ids.*' => ['integer', 'exists:modifier_groups,id'],
            'kitchen_station_ids' => ['nullable', 'array'],
            'kitchen_station_ids.*' => ['integer', 'exists:kitchen_stations,id'],
            'variations' => ['nullable', 'array'],
            'variations.*.name' => ['required_with:variations', 'string', 'max:100'],
            'variations.*.sku' => ['nullable', 'string', 'max:64'],
            'variations.*.price' => ['required_with:variations', 'numeric', 'min:0'],
            'variations.*.is_default' => ['sometimes', 'boolean'],
            'schedules' => ['nullable', 'array'],
            'schedules.*.day_of_week' => ['required_with:schedules', 'integer', 'min:0', 'max:6'],
            'schedules.*.start_time' => ['required_with:schedules', 'string'],
            'schedules.*.end_time' => ['required_with:schedules', 'string'],
        ]);
    }

    private function syncRelations(Product $product, array $validated, bool $replacing = false): void
    {
        if (array_key_exists('allergen_ids', $validated)) {
            $product->allergens()->sync($validated['allergen_ids'] ?? []);
        }

        if (array_key_exists('modifier_group_ids', $validated)) {
            $syncData = [];
            foreach (($validated['modifier_group_ids'] ?? []) as $idx => $groupId) {
                $syncData[$groupId] = ['sort_order' => $idx + 1];
            }
            $product->modifierGroups()->sync($syncData);
        }

        if (array_key_exists('kitchen_station_ids', $validated)) {
            DB::table('product_station_assignments')->where('product_id', $product->id)->delete();
            foreach (($validated['kitchen_station_ids'] ?? []) as $stationId) {
                DB::table('product_station_assignments')->insert([
                    'product_id' => $product->id,
                    'kitchen_station_id' => $stationId,
                ]);
            }
        }

        if (array_key_exists('variations', $validated)) {
            if ($replacing) {
                $product->variations()->delete();
            }
            foreach (($validated['variations'] ?? []) as $idx => $v) {
                ProductVariation::create([
                    'uuid' => (string) Str::uuid(),
                    'product_id' => $product->id,
                    'name' => $v['name'],
                    'sku' => $v['sku'] ?? null,
                    'price' => $v['price'],
                    'is_default' => $v['is_default'] ?? ($idx === 0),
                    'is_available' => true,
                    'sort_order' => $idx + 1,
                ]);
            }
        }

        if (array_key_exists('schedules', $validated)) {
            if ($replacing) {
                $product->schedules()->delete();
            }
            foreach (($validated['schedules'] ?? []) as $sch) {
                ProductSchedule::create([
                    'product_id' => $product->id,
                    'day_of_week' => $sch['day_of_week'],
                    'start_time' => $sch['start_time'],
                    'end_time' => $sch['end_time'],
                ]);
            }
        }
    }
}
