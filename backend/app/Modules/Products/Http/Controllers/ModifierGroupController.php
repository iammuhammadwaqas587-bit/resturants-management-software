<?php

namespace App\Modules\Products\Http\Controllers;

use App\Modules\Products\Models\Modifier;
use App\Modules\Products\Models\ModifierGroup;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ModifierGroupController
{
    public function index(Request $request): JsonResponse
    {
        $groups = ModifierGroup::query()
            ->where('restaurant_id', $request->user()->restaurant_id)
            ->with('modifiers')
            ->orderBy('name')
            ->get();

        return ApiResponse::ok($groups);
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'is_required' => ['required', 'boolean'],
            'min_selections' => ['required', 'integer', 'min:0'],
            'max_selections' => ['required', 'integer', 'min:1'],
            'modifiers' => ['required', 'array', 'min:1'],
            'modifiers.*.name' => ['required', 'string', 'max:120'],
            'modifiers.*.price_delta' => ['required', 'numeric', 'min:0'],
            'modifiers.*.is_default' => ['sometimes', 'boolean'],
            'modifiers.*.is_available' => ['sometimes', 'boolean'],
        ]);

        if ($validated['min_selections'] > $validated['max_selections']) {
            return ApiResponse::error('INVALID_MODIFIER_BOUNDS', 'Minimum selections cannot exceed maximum selections.', [], 422);
        }

        $actor = $request->user();
        $group = DB::transaction(function () use ($validated, $actor) {
            $group = ModifierGroup::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'name' => $validated['name'],
                'is_required' => $validated['is_required'],
                'min_selections' => $validated['min_selections'],
                'max_selections' => $validated['max_selections'],
                'is_active' => true,
            ]);

            foreach ($validated['modifiers'] as $idx => $mod) {
                Modifier::create([
                    'uuid' => (string) Str::uuid(),
                    'modifier_group_id' => $group->id,
                    'name' => $mod['name'],
                    'price_delta' => $mod['price_delta'],
                    'is_default' => $mod['is_default'] ?? false,
                    'is_available' => $mod['is_available'] ?? true,
                    'sort_order' => $idx + 1,
                ]);
            }

            return $group;
        });

        AuditLogger::record('modifier_group.created', $actor->id, $actor->default_branch_id, ModifierGroup::class, $group->id, null, [
            'name' => $group->name,
        ], $request);

        return ApiResponse::ok($group->load('modifiers'), [], 201);
    }
}
