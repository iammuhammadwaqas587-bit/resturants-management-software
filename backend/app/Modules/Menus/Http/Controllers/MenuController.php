<?php

namespace App\Modules\Menus\Http\Controllers;

use App\Modules\Menus\Models\Menu;
use App\Modules\Menus\Models\MenuCategory;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class MenuController
{
    public function index(Request $request): JsonResponse
    {
        $menus = Menu::query()
            ->where('restaurant_id', $request->user()->restaurant_id)
            ->with(['categories' => function ($q) {
                $q->orderBy('sort_order');
            }])
            ->orderBy('sort_order')
            ->get();

        return ApiResponse::ok($menus);
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:255'],
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $actor = $request->user();
        $menu = Menu::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'branch_id' => $validated['branch_id'] ?? null,
            'name' => $validated['name'],
            'description' => $validated['description'] ?? null,
            'is_active' => $validated['is_active'] ?? true,
            'sort_order' => Menu::where('restaurant_id', $actor->restaurant_id)->count() + 1,
        ]);

        AuditLogger::record('menu.created', $actor->id, $menu->branch_id, Menu::class, $menu->id, null, $menu->toArray(), $request);

        return ApiResponse::ok($menu->load('categories'), [], 201);
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'menu_id' => ['required', 'integer', 'exists:menus,id'],
            'parent_id' => ['nullable', 'integer', 'exists:menu_categories,id'],
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:255'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
        ]);

        $actor = $request->user();
        $menu = Menu::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['menu_id']);

        $category = MenuCategory::create([
            'uuid' => (string) Str::uuid(),
            'menu_id' => $menu->id,
            'parent_id' => $validated['parent_id'] ?? null,
            'name' => $validated['name'],
            'description' => $validated['description'] ?? null,
            'sort_order' => $validated['sort_order'] ?? (MenuCategory::where('menu_id', $menu->id)->count() + 1),
            'is_active' => true,
        ]);

        AuditLogger::record('menu_category.created', $actor->id, $menu->branch_id, MenuCategory::class, $category->id, null, $category->toArray(), $request);

        return ApiResponse::ok($category, [], 201);
    }

    public function catalog(Request $request): JsonResponse
    {
        $restaurantId = $request->user()->restaurant_id;
        $stations = DB::table('kitchen_stations')->get();
        $menus = Menu::query()
            ->where('restaurant_id', $restaurantId)
            ->where('is_active', true)
            ->with([
                'categories' => fn ($q) => $q->where('is_active', true)->orderBy('sort_order'),
                'categories.products' => fn ($q) => $q->orderBy('sort_order'),
                'categories.products.variations',
                'categories.products.modifierGroups.modifiers',
                'categories.products.allergens',
                'categories.products.schedules',
            ])
            ->orderBy('sort_order')
            ->get();

        return ApiResponse::ok([
            'menus' => $menus,
            'kitchen_stations' => $stations,
        ]);
    }
}
