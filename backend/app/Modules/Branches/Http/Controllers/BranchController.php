<?php

namespace App\Modules\Branches\Http\Controllers;

use App\Modules\Restaurants\Models\Branch;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class BranchController
{
    public function index(Request $request): JsonResponse
    {
        $branches = Branch::where('restaurant_id', $request->user()->restaurant_id)
            ->orderByDesc('is_primary')
            ->orderBy('name')
            ->get();

        return ApiResponse::ok($branches);
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['required', 'string', 'max:24'],
            'address' => ['nullable', 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40'],
            'timezone' => ['nullable', 'timezone'],
        ]);

        $actor = $request->user();
        $branch = Branch::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'name' => $validated['name'],
            'code' => strtoupper($validated['code']),
            'address' => $validated['address'] ?? null,
            'phone' => $validated['phone'] ?? null,
            'timezone' => $validated['timezone'] ?? null,
            'is_primary' => false,
            'is_active' => true,
        ]);

        AuditLogger::record('branch.created', $actor->id, $branch->id, Branch::class, $branch->id, null, $branch->toArray(), $request);

        return ApiResponse::ok($branch, [], 201);
    }
}
