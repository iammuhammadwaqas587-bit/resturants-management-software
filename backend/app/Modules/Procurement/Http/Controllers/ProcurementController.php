<?php

namespace App\Modules\Procurement\Http\Controllers;

use App\Modules\Inventory\Models\Ingredient;
use App\Modules\Inventory\Services\InventoryService;
use App\Modules\Procurement\Models\GoodsReceipt;
use App\Modules\Procurement\Models\GoodsReceiptItem;
use App\Modules\Procurement\Models\PurchaseOrder;
use App\Modules\Procurement\Models\PurchaseOrderItem;
use App\Modules\Procurement\Models\Supplier;
use App\Services\ApiResponse;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ProcurementController
{
    public function __construct(private readonly InventoryService $inventory)
    {
    }

    public function suppliers(Request $request): JsonResponse
    {
        $rows = Supplier::where('restaurant_id', $request->user()->restaurant_id)
            ->orderBy('name')
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeSupplier(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'contact_name' => ['nullable', 'string', 'max:120'],
            'phone' => ['nullable', 'string', 'max:40'],
            'email' => ['nullable', 'email', 'max:160'],
            'address' => ['nullable', 'string', 'max:255'],
            'payment_terms' => ['nullable', 'string', 'max:80'],
        ]);

        $supplier = Supplier::create([
            'uuid' => (string) Str::uuid(),
            'restaurant_id' => $actor->restaurant_id,
            'name' => trim($validated['name']),
            'contact_name' => $validated['contact_name'] ?? null,
            'phone' => $validated['phone'] ?? null,
            'email' => $validated['email'] ?? null,
            'address' => $validated['address'] ?? null,
            'payment_terms' => $validated['payment_terms'] ?? null,
            'is_active' => true,
        ]);

        AuditLogger::record('supplier.created', $actor->id, $actor->default_branch_id, Supplier::class, $supplier->id, null, ['name' => $supplier->name], $request);

        return ApiResponse::ok($supplier, [], 201);
    }

    public function purchaseOrders(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $rows = PurchaseOrder::with(['supplier', 'items.ingredient', 'receipts.items'])
            ->where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storePurchaseOrder(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'branch_id' => ['nullable', 'integer', 'exists:branches,id'],
            'supplier_id' => ['required', 'integer'],
            'expected_date' => ['nullable', 'date'],
            'tax_total' => ['nullable', 'numeric', 'min:0'],
            'notes' => ['nullable', 'string', 'max:500'],
            'submit_now' => ['nullable', 'boolean'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.ingredient_id' => ['required', 'integer'],
            'items.*.quantity_ordered' => ['required', 'numeric', 'gt:0'],
            'items.*.unit_cost' => ['required', 'numeric', 'min:0'],
        ]);

        $branchId = (int) ($validated['branch_id'] ?? $actor->default_branch_id ?? 1);
        $supplier = Supplier::where('restaurant_id', $actor->restaurant_id)->findOrFail($validated['supplier_id']);

        $po = DB::transaction(function () use ($actor, $branchId, $supplier, $validated) {
            $seq = PurchaseOrder::where('branch_id', $branchId)->count() + 1;
            $poNumber = sprintf('PO-%s-%04d', now()->format('ymd'), $seq);

            $subtotal = 0.0;
            $linePayloads = [];
            foreach ($validated['items'] as $row) {
                $ing = Ingredient::where('restaurant_id', $actor->restaurant_id)->findOrFail($row['ingredient_id']);
                $qty = round((float) $row['quantity_ordered'], 4);
                $cost = round((float) $row['unit_cost'], 4);
                $lineTotal = round($qty * $cost, 2);
                $subtotal += $lineTotal;
                $linePayloads[] = [
                    'ingredient_id' => $ing->id,
                    'quantity_ordered' => $qty,
                    'quantity_received' => 0,
                    'unit_cost' => $cost,
                    'line_total' => $lineTotal,
                ];
            }

            $taxTotal = round((float) ($validated['tax_total'] ?? 0), 2);
            $submitNow = (bool) ($validated['submit_now'] ?? true);

            $po = PurchaseOrder::create([
                'uuid' => (string) Str::uuid(),
                'restaurant_id' => $actor->restaurant_id,
                'branch_id' => $branchId,
                'supplier_id' => $supplier->id,
                'created_by_user_id' => $actor->id,
                'po_number' => $poNumber,
                'status' => $submitNow ? 'ordered' : 'draft',
                'expected_date' => $validated['expected_date'] ?? null,
                'subtotal' => round($subtotal, 2),
                'tax_total' => $taxTotal,
                'grand_total' => round($subtotal + $taxTotal, 2),
                'notes' => $validated['notes'] ?? null,
                'ordered_at' => $submitNow ? now() : null,
            ]);

            foreach ($linePayloads as $lp) {
                PurchaseOrderItem::create(array_merge($lp, ['purchase_order_id' => $po->id]));
            }

            return $po->fresh(['supplier', 'items.ingredient', 'receipts']);
        });

        AuditLogger::record('purchase_order.created', $actor->id, $branchId, PurchaseOrder::class, $po->id, null, ['po_number' => $po->po_number], $request);

        return ApiResponse::ok($po, [], 201);
    }

    public function updatePurchaseOrderStatus(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'status' => ['required', 'in:ordered,cancelled'],
        ]);

        $po = PurchaseOrder::where('restaurant_id', $actor->restaurant_id)->where('uuid', $uuid)->firstOrFail();
        if (in_array($po->status, ['received', 'cancelled'], true)) {
            return ApiResponse::error('PO_LOCKED', 'Completed or cancelled purchase orders cannot change state.', [], 422);
        }

        $updates = ['status' => $validated['status']];
        if ($validated['status'] === 'ordered' && ! $po->ordered_at) {
            $updates['ordered_at'] = now();
        }
        $po->update($updates);

        AuditLogger::record('purchase_order.status_updated', $actor->id, $po->branch_id, PurchaseOrder::class, $po->id, null, $updates, $request);

        return ApiResponse::ok($po->fresh(['supplier', 'items.ingredient', 'receipts']));
    }

    public function receiveGoods(Request $request, string $uuid): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'supplier_invoice_number' => ['nullable', 'string', 'max:80'],
            'notes' => ['nullable', 'string', 'max:500'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.purchase_order_item_id' => ['required', 'integer'],
            'items.*.quantity_received' => ['required', 'numeric', 'gt:0'],
            'items.*.unit_cost' => ['nullable', 'numeric', 'min:0'],
            'items.*.batch_number' => ['nullable', 'string', 'max:80'],
            'items.*.expiry_date' => ['nullable', 'date'],
        ]);

        $po = PurchaseOrder::with('items')
            ->where('restaurant_id', $actor->restaurant_id)
            ->where('uuid', $uuid)
            ->firstOrFail();

        if (in_array($po->status, ['received', 'cancelled'], true)) {
            return ApiResponse::error('PO_LOCKED', 'This purchase order is already closed.', [], 422);
        }

        $grn = DB::transaction(function () use ($actor, $po, $validated) {
            $seq = GoodsReceipt::where('branch_id', $po->branch_id)->count() + 1;
            $grnNumber = sprintf('GRN-%s-%04d', now()->format('ymd'), $seq);

            $grn = GoodsReceipt::create([
                'uuid' => (string) Str::uuid(),
                'branch_id' => $po->branch_id,
                'purchase_order_id' => $po->id,
                'received_by_user_id' => $actor->id,
                'grn_number' => $grnNumber,
                'supplier_invoice_number' => $validated['supplier_invoice_number'] ?? null,
                'notes' => $validated['notes'] ?? null,
                'received_at' => now(),
            ]);

            foreach ($validated['items'] as $row) {
                $poItem = $po->items->firstWhere('id', (int) $row['purchase_order_item_id']);
                if (! $poItem) {
                    continue;
                }
                $qty = round((float) $row['quantity_received'], 4);
                $unitCost = isset($row['unit_cost']) ? round((float) $row['unit_cost'], 4) : (float) $poItem->unit_cost;

                GoodsReceiptItem::create([
                    'goods_receipt_id' => $grn->id,
                    'purchase_order_item_id' => $poItem->id,
                    'ingredient_id' => $poItem->ingredient_id,
                    'quantity_received' => $qty,
                    'unit_cost' => $unitCost,
                    'batch_number' => $row['batch_number'] ?? null,
                    'expiry_date' => $row['expiry_date'] ?? null,
                ]);

                $poItem->update([
                    'quantity_received' => round((float) $poItem->quantity_received + $qty, 4),
                ]);

                // Update moving average cost on ingredient before posting movement
                $ing = Ingredient::where('id', $poItem->ingredient_id)->lockForUpdate()->firstOrFail();
                $existingStock = max(0.0, (float) $ing->current_stock);
                $totalQty = $existingStock + $qty;
                if ($totalQty > 0) {
                    $weightedCost = (($existingStock * (float) $ing->unit_cost) + ($qty * $unitCost)) / $totalQty;
                    $ing->update(['unit_cost' => round($weightedCost, 4)]);
                }

                $this->inventory->recordMovement(
                    $ing,
                    'purchase_receipt',
                    $qty,
                    $actor->id,
                    $unitCost,
                    GoodsReceipt::class,
                    $grn->id,
                    "GRN {$grnNumber} (PO {$po->po_number})"
                );
            }

            $freshItems = PurchaseOrderItem::where('purchase_order_id', $po->id)->get();
            $allReceived = $freshItems->every(fn ($i) => (float) $i->quantity_received + 0.0001 >= (float) $i->quantity_ordered);
            $po->update([
                'status' => $allReceived ? 'received' : 'partially_received',
                'received_at' => $allReceived ? now() : null,
            ]);

            return $grn->fresh(['purchaseOrder.supplier', 'items.ingredient']);
        });

        AuditLogger::record('goods_receipt.posted', $actor->id, $po->branch_id, GoodsReceipt::class, $grn->id, null, [
            'grn_number' => $grn->grn_number,
            'po_number' => $po->po_number,
        ], $request);

        return ApiResponse::ok([
            'goods_receipt' => $grn,
            'purchase_order' => $po->fresh(['supplier', 'items.ingredient', 'receipts.items']),
        ], [], 201);
    }

    public function goodsReceipts(Request $request): JsonResponse
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);

        $rows = GoodsReceipt::with(['purchaseOrder.supplier', 'items.ingredient'])
            ->where('branch_id', $branchId)
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        return ApiResponse::ok($rows);
    }
}
