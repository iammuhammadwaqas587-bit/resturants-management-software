import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest, getApiAccessToken, resolveApiUrl } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { ReportsSummaryResponse } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency } from '@frontend/packages/utilities/index';
import { Download, FileSpreadsheet } from 'lucide-react';

export function ReportsAndExportsPage() {
  const { restaurant, user } = useAuth();
  const currency = restaurant?.currency_code ?? 'USD';
  const branches = restaurant?.branches ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<number>(
    user?.default_branch_id ?? branches[0]?.id ?? 1
  );
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [downloadingDataset, setDownloadingDataset] = useState<string | null>(null);

  const queryStr = useMemo(() => {
    const params = new URLSearchParams({ branch_id: String(selectedBranchId) });
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    return params.toString();
  }, [selectedBranchId, fromDate, toDate]);

  const { data: summary, isLoading } = useQuery({
    queryKey: ['reports-summary', queryStr],
    queryFn: () => apiRequest<ReportsSummaryResponse>(`/api/v1/reports/summary?${queryStr}`),
  });

  const downloadCsv = async (dataset: 'sales' | 'expenses' | 'inventory' | 'pnl') => {
    setExportError(null);
    setDownloadingDataset(dataset);
    try {
      const token = getApiAccessToken();
      const response = await fetch(resolveApiUrl(`/api/v1/reports/export?dataset=${dataset}&${queryStr}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) {
        throw new Error(`Export failed with HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${dataset}-report-b${selectedBranchId}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export CSV.');
    } finally {
      setDownloadingDataset(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Reports, P&amp;L &amp; CSV Exports</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Consolidated sales performance, tender reconciliation, estimated recipe COGS, operating expenses, and net profit margin.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {branches.length > 1 && (
            <div className="w-48">
              <Label htmlFor="rep-branch">Branch</Label>
              <Select
                id="rep-branch"
                value={String(selectedBranchId)}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="w-40">
            <Label htmlFor="rep-from">From</Label>
            <Input id="rep-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div className="w-40">
            <Label htmlFor="rep-to">To</Label>
            <Input id="rep-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
        </div>
      </div>

      {exportError && (
        <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          {exportError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Sales</p>
            <p className="text-2xl font-bold tabular-nums mt-1">
              {formatCurrency(summary?.sales.net_sales ?? 0, currency)}
            </p>
            <p className="text-xs text-slate-500 tabular-nums mt-1">
              {summary?.sales.order_count ?? 0} orders · Avg {formatCurrency(summary?.sales.avg_order_value ?? 0, currency)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Recipe COGS + Wastage</p>
            <p className="text-2xl font-bold tabular-nums mt-1">
              {formatCurrency((summary?.costs.recipe_cogs ?? 0) + (summary?.costs.wastage_cost ?? 0), currency)}
            </p>
            <p className="text-xs text-slate-500 tabular-nums mt-1">
              Wastage: {formatCurrency(summary?.costs.wastage_cost ?? 0, currency)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Operating Expenses</p>
            <p className="text-2xl font-bold tabular-nums mt-1">
              {formatCurrency(summary?.costs.operating_expenses ?? 0, currency)}
            </p>
            <p className="text-xs text-slate-500 tabular-nums mt-1">
              Incl. Payroll Paid: {formatCurrency(summary?.costs.payroll_paid ?? 0, currency)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Profit &amp; Margin</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                (summary?.pnl.net_profit ?? 0) >= 0
                  ? 'text-teal-700 dark:text-teal-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {formatCurrency(summary?.pnl.net_profit ?? 0, currency)}
            </p>
            <p className="text-xs text-slate-500 tabular-nums mt-1">
              Net Margin: {summary?.pnl.net_margin_pct ?? 0}%
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-teal-600" />
            <span>Authenticated CSV Accounting Exports</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          {(
            [
              { id: 'sales', label: 'Export Sales Ledger (.csv)' },
              { id: 'expenses', label: 'Export Expenses (.csv)' },
              { id: 'inventory', label: 'Export Stock Valuation (.csv)' },
              { id: 'pnl', label: 'Export P&L Summary (.csv)' },
            ] as const
          ).map((btn) => (
            <Button
              key={btn.id}
              variant="outline"
              size="sm"
              disabled={downloadingDataset !== null}
              onClick={() => void downloadCsv(btn.id)}
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{downloadingDataset === btn.id ? 'Downloading...' : btn.label}</span>
            </Button>
          ))}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Profit &amp; Loss Breakdown</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {isLoading ? (
              <p className="text-slate-500">Computing P&amp;L report...</p>
            ) : (
              <>
                <div className="flex justify-between tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">Gross Sales</span>
                  <span>{formatCurrency(summary?.sales.gross_sales ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">Discounts &amp; Coupons</span>
                  <span className="text-red-600">-{formatCurrency(summary?.sales.discounts_total ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">Refunds Issued</span>
                  <span className="text-red-600">-{formatCurrency(summary?.sales.refunds_total ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between font-semibold border-t border-slate-200 dark:border-slate-800 pt-2 tabular-nums">
                  <span>Net Revenue</span>
                  <span>{formatCurrency(summary?.sales.net_sales ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">Estimated Recipe COGS</span>
                  <span className="text-red-600">-{formatCurrency(summary?.costs.recipe_cogs ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">Kitchen Wastage</span>
                  <span className="text-red-600">-{formatCurrency(summary?.costs.wastage_cost ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">Operating Expenses &amp; Payroll</span>
                  <span className="text-red-600">-{formatCurrency(summary?.costs.operating_expenses ?? 0, currency)}</span>
                </div>
                <div className="flex justify-between text-base font-bold border-t border-slate-200 dark:border-slate-800 pt-2 tabular-nums">
                  <span>Net Operating Profit</span>
                  <span className={(summary?.pnl.net_profit ?? 0) >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-red-700 dark:text-red-400'}>
                    {formatCurrency(summary?.pnl.net_profit ?? 0, currency)}
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment Method Mix &amp; Top Items</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Collected Tenders</p>
              {!summary || summary.tenders.length === 0 ? (
                <p className="text-sm text-slate-500">No payments settled in this period.</p>
              ) : (
                <div className="space-y-1.5 text-sm">
                  {summary.tenders.map((t) => (
                    <div key={t.payment_method} className="flex justify-between tabular-nums">
                      <span className="capitalize">
                        {t.payment_method.replace('_', ' ')} ({t.count})
                      </span>
                      <span className="font-medium">
                        {formatCurrency(t.amount, currency)}
                        {t.tips > 0 ? ` (+${formatCurrency(t.tips, currency)} tip)` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Top Selling Dishes</p>
              {!summary || summary.top_products.length === 0 ? (
                <p className="text-sm text-slate-500">No sold items recorded in this period.</p>
              ) : (
                <div className="space-y-1.5 text-sm">
                  {summary.top_products.map((p) => (
                    <div key={p.product_name} className="flex justify-between tabular-nums">
                      <span>
                        {p.product_name} ({p.qty_sold}x)
                      </span>
                      <span className="font-medium">{formatCurrency(p.revenue, currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
