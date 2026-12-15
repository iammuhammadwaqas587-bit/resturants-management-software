<?php

namespace App\Modules\Reports\Http\Controllers;

use App\Modules\Finance\Models\Expense;
use App\Modules\HR\Models\PayrollRun;
use App\Modules\Inventory\Models\Ingredient;
use App\Modules\Inventory\Models\Recipe;
use App\Modules\Inventory\Models\WastageLog;
use App\Modules\Inventory\Services\InventoryService;
use App\Modules\Orders\Models\Order;
use App\Modules\Payments\Models\Payment;
use App\Modules\Payments\Models\Refund;
use App\Services\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ReportController
{
    public function __construct(private readonly InventoryService $inventory)
    {
    }

    public function summary(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->buildSummaryPayload($request));
    }

    public function exportCsv(Request $request): StreamedResponse
    {
        $dataset = (string) $request->query('dataset', 'sales');
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);
        $from = $request->query('from');
        $to = $request->query('to');

        $filename = sprintf('%s-report-b%d-%s.csv', preg_replace('/[^a-z]/', '', $dataset) ?: 'sales', $branchId, now()->format('Ymd'));

        return response()->streamDownload(function () use ($dataset, $actor, $branchId, $from, $to, $request) {
            $out = fopen('php://output', 'w');

            if ($dataset === 'expenses') {
                $this->writeCsvRow($out, ['Date', 'Vendor', 'Category', 'Description', 'Payment Method', 'Amount', 'Reference']);
                $rows = Expense::with('category')
                    ->where('restaurant_id', $actor->restaurant_id)
                    ->where('branch_id', $branchId)
                    ->when($from, fn ($q) => $q->whereDate('incurred_at', '>=', $from))
                    ->when($to, fn ($q) => $q->whereDate('incurred_at', '<=', $to))
                    ->orderByDesc('incurred_at')
                    ->get();
                foreach ($rows as $r) {
                    $this->writeCsvRow($out, [
                        $r->incurred_at?->toDateTimeString() ?? '',
                        $r->vendor_name,
                        $r->category?->name ?? '',
                        $r->description,
                        $r->payment_method,
                        number_format((float) $r->amount, 2, '.', ''),
                        $r->reference_number ?? '',
                    ]);
                }
            } elseif ($dataset === 'inventory') {
                $this->writeCsvRow($out, ['SKU', 'Ingredient', 'Category', 'Base Unit', 'Current Stock', 'Reorder Point', 'Unit Cost', 'Valuation']);
                $rows = Ingredient::where('restaurant_id', $actor->restaurant_id)
                    ->where('branch_id', $branchId)
                    ->orderBy('name')
                    ->get();
                foreach ($rows as $ing) {
                    $this->writeCsvRow($out, [
                        $ing->sku,
                        $ing->name,
                        $ing->category,
                        $ing->base_unit,
                        number_format((float) $ing->current_stock, 4, '.', ''),
                        number_format((float) $ing->reorder_point, 4, '.', ''),
                        number_format((float) $ing->unit_cost, 4, '.', ''),
                        number_format(max(0, (float) $ing->current_stock) * (float) $ing->unit_cost, 2, '.', ''),
                    ]);
                }
            } elseif ($dataset === 'pnl') {
                $summary = $this->buildSummaryPayload($request);
                $this->writeCsvRow($out, ['Metric', 'Amount']);
                foreach ([
                    ['Net Sales', $summary['sales']['net_sales']],
                    ['Estimated Recipe COGS', -$summary['costs']['recipe_cogs']],
                    ['Wastage Cost', -$summary['costs']['wastage_cost']],
                    ['Operating Expenses (incl. Paid Payroll)', -$summary['costs']['operating_expenses']],
                    ['Net Profit', $summary['pnl']['net_profit']],
                ] as [$label, $val]) {
                    $this->writeCsvRow($out, [$label, number_format((float) $val, 2, '.', '')]);
                }
            } else {
                $this->writeCsvRow($out, ['Order Number', 'Type', 'Status', 'Payment Status', 'Subtotal', 'Discount', 'Tax', 'Service Charge', 'Grand Total', 'Created At']);
                $orders = Order::where('restaurant_id', $actor->restaurant_id)
                    ->where('branch_id', $branchId)
                    ->when($from, fn ($q) => $q->whereDate('created_at', '>=', $from))
                    ->when($to, fn ($q) => $q->whereDate('created_at', '<=', $to))
                    ->orderByDesc('id')
                    ->get();
                foreach ($orders as $o) {
                    $this->writeCsvRow($out, [
                        $o->order_number,
                        $o->order_type,
                        $o->status,
                        $o->payment_status,
                        number_format((float) $o->subtotal, 2, '.', ''),
                        number_format((float) $o->discount_total, 2, '.', ''),
                        number_format((float) $o->tax_total, 2, '.', ''),
                        number_format((float) $o->service_charge_total, 2, '.', ''),
                        number_format((float) $o->grand_total, 2, '.', ''),
                        $o->created_at?->toDateTimeString() ?? '',
                    ]);
                }
            }

            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
        ]);
    }

    private function writeCsvRow($handle, array $fields): void
    {
        $sanitized = array_map(function ($val) {
            $str = (string) ($val ?? '');
            if ($str !== '' && in_array($str[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
                return "'" . $str;
            }
            return $str;
        }, $fields);
        fputcsv($handle, $sanitized);
    }

    private function buildSummaryPayload(Request $request): array
    {
        $actor = $request->user();
        $branchId = (int) $request->query('branch_id', $actor->default_branch_id ?? 1);
        $from = $request->query('from');
        $to = $request->query('to');

        $orders = Order::with('items')
            ->where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->where('status', '!=', 'cancelled')
            ->when($from, fn ($q) => $q->whereDate('created_at', '>=', $from))
            ->when($to, fn ($q) => $q->whereDate('created_at', '<=', $to))
            ->get();

        $orderIds = $orders->pluck('id')->all();
        $payments = empty($orderIds) ? collect() : Payment::whereIn('order_id', $orderIds)->get();
        $refunds = empty($orderIds) ? collect() : Refund::whereIn('order_id', $orderIds)->get();

        $grossSales = round((float) $orders->sum('subtotal') + (float) $orders->sum('tax_total') + (float) $orders->sum('service_charge_total'), 2);
        $discountsTotal = round((float) $orders->sum('discount_total'), 2);
        $refundsTotal = round((float) $refunds->sum('amount'), 2);
        $netSales = round(max(0.0, (float) $orders->sum('grand_total') - $refundsTotal), 2);
        $orderCount = $orders->count();

        $tenders = $payments->groupBy('payment_method')->map(function ($rows, $method) {
            return [
                'payment_method' => $method,
                'count' => $rows->count(),
                'amount' => round((float) $rows->sum('amount'), 2),
                'tips' => round((float) $rows->sum('tip_amount'), 2),
            ];
        })->values();

        $recipes = Recipe::with('items.ingredient')
            ->where('restaurant_id', $actor->restaurant_id)
            ->get()
            ->keyBy('product_id');

        $productRollup = [];
        $recipeCogs = 0.0;

        foreach ($orders as $order) {
            foreach ($order->items as $item) {
                if ($item->status === 'cancelled') {
                    continue;
                }
                $key = $item->product_name;
                if (! isset($productRollup[$key])) {
                    $productRollup[$key] = ['product_name' => $item->product_name, 'qty_sold' => 0, 'revenue' => 0.0];
                }
                $productRollup[$key]['qty_sold'] += (int) $item->quantity;
                $productRollup[$key]['revenue'] = round($productRollup[$key]['revenue'] + (float) $item->line_total, 2);

                $recipe = $item->product_id ? $recipes->get($item->product_id) : null;
                if ($recipe) {
                    $yield = max(0.001, (float) $recipe->yield_quantity);
                    foreach ($recipe->items as $ri) {
                        if (! $ri->ingredient) {
                            continue;
                        }
                        $need = ((float) $ri->quantity_required * (1 + (float) $ri->wastage_factor_pct / 100.0) * (int) $item->quantity) / $yield;
                        $converted = $this->inventory->convertUnits($need, $ri->unit, $ri->ingredient->base_unit);
                        $recipeCogs += $converted * (float) $ri->ingredient->unit_cost;
                    }
                }
            }
        }

        usort($productRollup, fn ($a, $b) => $b['revenue'] <=> $a['revenue']);

        $operatingExpenses = round((float) Expense::where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->when($from, fn ($q) => $q->whereDate('incurred_at', '>=', $from))
            ->when($to, fn ($q) => $q->whereDate('incurred_at', '<=', $to))
            ->sum('amount'), 2);

        $payrollPaid = round((float) PayrollRun::where('restaurant_id', $actor->restaurant_id)
            ->where('branch_id', $branchId)
            ->where('status', 'paid')
            ->when($from, fn ($q) => $q->whereDate('paid_at', '>=', $from))
            ->when($to, fn ($q) => $q->whereDate('paid_at', '<=', $to))
            ->sum('total_net'), 2);

        $wastageCost = round((float) WastageLog::where('branch_id', $branchId)
            ->when($from, fn ($q) => $q->whereDate('logged_at', '>=', $from))
            ->when($to, fn ($q) => $q->whereDate('logged_at', '<=', $to))
            ->sum('estimated_cost'), 2);

        $recipeCogs = round($recipeCogs, 2);
        $totalCosts = round($recipeCogs + $wastageCost + $operatingExpenses, 2);
        $netProfit = round($netSales - $totalCosts, 2);
        $netMarginPct = $netSales > 0 ? round(($netProfit / $netSales) * 100, 1) : 0.0;

        return [
            'period' => ['branch_id' => $branchId, 'from' => $from, 'to' => $to],
            'sales' => [
                'order_count' => $orderCount,
                'gross_sales' => $grossSales,
                'discounts_total' => $discountsTotal,
                'tax_collected' => round((float) $orders->sum('tax_total'), 2),
                'service_charge_collected' => round((float) $orders->sum('service_charge_total'), 2),
                'refunds_total' => $refundsTotal,
                'net_sales' => $netSales,
                'avg_order_value' => $orderCount > 0 ? round($netSales / $orderCount, 2) : 0.0,
            ],
            'tenders' => $tenders,
            'top_products' => array_slice($productRollup, 0, 10),
            'costs' => [
                'recipe_cogs' => $recipeCogs,
                'wastage_cost' => $wastageCost,
                'operating_expenses' => $operatingExpenses,
                'payroll_paid' => $payrollPaid,
            ],
            'pnl' => [
                'net_sales' => $netSales,
                'total_costs' => $totalCosts,
                'net_profit' => $netProfit,
                'net_margin_pct' => $netMarginPct,
            ],
        ];
    }
}
