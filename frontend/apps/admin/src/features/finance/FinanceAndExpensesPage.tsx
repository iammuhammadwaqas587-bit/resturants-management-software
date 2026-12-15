import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type {
  Expense,
  ExpenseCategory,
  PayrollRun,
  ReportsSummaryResponse,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency, formatTimestamp } from '@frontend/packages/utilities/index';
import { CheckCircle2, Plus, Receipt, Wallet } from 'lucide-react';

type FinanceTab = 'expenses' | 'categories' | 'payroll-approvals';

const PAYMENT_METHOD_LABELS: Record<Expense['payment_method'], string> = {
  bank_transfer: 'Bank Transfer',
  card: 'Corporate Card',
  cash: 'Petty Cash',
  mobile_wallet: 'Mobile Wallet',
};

export function FinanceAndExpensesPage() {
  const { restaurant, user } = useAuth();
  const queryClient = useQueryClient();
  const currency = restaurant?.currency_code ?? 'USD';
  const timezone = restaurant?.timezone ?? 'UTC';
  const branches = restaurant?.branches ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<number>(
    user?.default_branch_id ?? branches[0]?.id ?? 1
  );

  const [activeTab, setActiveTab] = useState<FinanceTab>('expenses');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [expenseForm, setExpenseForm] = useState({
    expense_category_id: '',
    vendor_name: '',
    description: '',
    amount: '',
    payment_method: 'bank_transfer' as Expense['payment_method'],
    reference_number: '',
    incurred_at: new Date().toISOString().slice(0, 10),
  });

  const [catForm, setCatForm] = useState({ name: '', code: '' });

  const dateQuery = useMemo(() => {
    const params = new URLSearchParams({ branch_id: String(selectedBranchId) });
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    return params.toString();
  }, [selectedBranchId, fromDate, toDate]);

  const { data: categories = [] } = useQuery({
    queryKey: ['finance-categories'],
    queryFn: () => apiRequest<ExpenseCategory[]>('/api/v1/finance/categories'),
  });

  const { data: expenses = [], isLoading: loadingExpenses } = useQuery({
    queryKey: ['finance-expenses', dateQuery],
    queryFn: () => apiRequest<Expense[]>(`/api/v1/finance/expenses?${dateQuery}`),
  });

  const { data: payrollRuns = [] } = useQuery({
    queryKey: ['hr-payroll', selectedBranchId],
    queryFn: () => apiRequest<PayrollRun[]>(`/api/v1/hr/payroll?branch_id=${selectedBranchId}`),
  });

  const { data: summary } = useQuery({
    queryKey: ['reports-summary-finance', dateQuery],
    queryFn: () => apiRequest<ReportsSummaryResponse>(`/api/v1/reports/summary?${dateQuery}`),
  });

  const invalidateFinance = () => {
    void queryClient.invalidateQueries({ queryKey: ['finance-categories'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-expenses'] });
    void queryClient.invalidateQueries({ queryKey: ['hr-payroll'] });
    void queryClient.invalidateQueries({ queryKey: ['reports-summary-finance'] });
    void queryClient.invalidateQueries({ queryKey: ['reports-summary'] });
  };

  const addExpenseMutation = useMutation({
    mutationFn: () =>
      apiRequest<Expense>('/api/v1/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          expense_category_id: Number(expenseForm.expense_category_id),
          vendor_name: expenseForm.vendor_name,
          description: expenseForm.description,
          amount: Number(expenseForm.amount),
          payment_method: expenseForm.payment_method,
          reference_number: expenseForm.reference_number || null,
          incurred_at: expenseForm.incurred_at || null,
        }),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', message: `Expense of ${formatCurrency(created.amount, currency)} posted to ledger.` });
      setExpenseForm({
        expense_category_id: '',
        vendor_name: '',
        description: '',
        amount: '',
        payment_method: 'bank_transfer',
        reference_number: '',
        incurred_at: new Date().toISOString().slice(0, 10),
      });
      invalidateFinance();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const addCategoryMutation = useMutation({
    mutationFn: () =>
      apiRequest<ExpenseCategory>('/api/v1/finance/categories', {
        method: 'POST',
        body: JSON.stringify(catForm),
      }),
    onSuccess: (cat) => {
      setFeedback({ type: 'ok', message: `Category ${cat.name} (${cat.code}) created.` });
      setCatForm({ name: '', code: '' });
      invalidateFinance();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const payPayrollMutation = useMutation({
    mutationFn: (uuid: string) =>
      apiRequest<PayrollRun>(`/api/v1/hr/payroll/${uuid}/pay`, { method: 'POST' }),
    onSuccess: (run) => {
      setFeedback({
        type: 'ok',
        message: `Payroll ${run.period_label} marked Paid (${formatCurrency(run.total_net, currency)}) and posted to Expenses.`,
      });
      invalidateFinance();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const totalExpensesShown = useMemo(
    () => expenses.reduce((sum, e) => sum + e.amount, 0),
    [expenses]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Finance &amp; Expense Ledger</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Operating expenses, cost center categories, payroll disbursements, and live branch profit snapshot.
          </p>
        </div>

        {branches.length > 1 && (
          <div className="w-full sm:w-56">
            <Label htmlFor="fin-branch">Active Branch</Label>
            <Select
              id="fin-branch"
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
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
              : 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs font-medium underline shrink-0 cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Sales (Period)</p>
            <p className="text-2xl font-bold tabular-nums mt-1">
              {formatCurrency(summary?.sales.net_sales ?? 0, currency)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Operating Expenses</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{formatCurrency(totalExpensesShown, currency)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Payroll Paid</p>
            <p className="text-2xl font-bold tabular-nums mt-1">
              {formatCurrency(summary?.costs.payroll_paid ?? 0, currency)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Profit</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1 ${
                (summary?.pnl.net_profit ?? 0) >= 0
                  ? 'text-teal-700 dark:text-teal-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {formatCurrency(summary?.pnl.net_profit ?? 0, currency)}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap gap-2">
          <Button
            variant={activeTab === 'expenses' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('expenses')}
          >
            <Receipt className="h-4 w-4 shrink-0" />
            <span>Expense Ledger</span>
          </Button>
          <Button
            variant={activeTab === 'payroll-approvals' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('payroll-approvals')}
          >
            <Wallet className="h-4 w-4 shrink-0" />
            <span>Payroll Disbursements</span>
          </Button>
          <Button
            variant={activeTab === 'categories' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('categories')}
          >
            <span>Expense Categories</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-36 h-9"
          />
          <span className="text-slate-400">to</span>
          <Input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-36 h-9"
          />
        </div>
      </div>

      {activeTab === 'expenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Record Branch Expense</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addExpenseMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label htmlFor="exp-cat">Category</Label>
                  <Select
                    id="exp-cat"
                    required
                    value={expenseForm.expense_category_id}
                    onChange={(e) => setExpenseForm({ ...expenseForm, expense_category_id: e.target.value })}
                  >
                    <option value="">Select category...</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="exp-vendor">Vendor / Payee</Label>
                  <Input
                    id="exp-vendor"
                    required
                    value={expenseForm.vendor_name}
                    onChange={(e) => setExpenseForm({ ...expenseForm, vendor_name: e.target.value })}
                    placeholder="City Electric Utility"
                  />
                </div>
                <div>
                  <Label htmlFor="exp-desc">Description</Label>
                  <Input
                    id="exp-desc"
                    required
                    value={expenseForm.description}
                    onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                    placeholder="Monthly power & fiber service"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="exp-amt">Amount ({currency})</Label>
                    <Input
                      id="exp-amt"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={expenseForm.amount}
                      onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="exp-method">Payment Method</Label>
                    <Select
                      id="exp-method"
                      value={expenseForm.payment_method}
                      onChange={(e) =>
                        setExpenseForm({ ...expenseForm, payment_method: e.target.value as Expense['payment_method'] })
                      }
                    >
                      {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="exp-date">Date</Label>
                    <Input
                      id="exp-date"
                      type="date"
                      value={expenseForm.incurred_at}
                      onChange={(e) => setExpenseForm({ ...expenseForm, incurred_at: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="exp-ref">Reference #</Label>
                    <Input
                      id="exp-ref"
                      value={expenseForm.reference_number}
                      onChange={(e) => setExpenseForm({ ...expenseForm, reference_number: e.target.value })}
                      placeholder="BILL-204"
                    />
                  </div>
                </div>
                <Button type="submit" className="w-full" disabled={addExpenseMutation.isPending}>
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>{addExpenseMutation.isPending ? 'Posting...' : 'Post Expense'}</span>
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader>
              <CardTitle>Posted Expenses ({expenses.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Vendor &amp; Description</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {loadingExpenses ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        Loading expenses...
                      </td>
                    </tr>
                  ) : expenses.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No expenses posted for this period.
                      </td>
                    </tr>
                  ) : (
                    expenses.map((exp) => (
                      <tr key={exp.uuid}>
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatTimestamp(exp.incurred_at, timezone)}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium">{exp.vendor_name}</p>
                          <p className="text-xs text-slate-500">
                            {exp.description}
                            {exp.reference_number ? ` · Ref ${exp.reference_number}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs">{exp.category?.name ?? 'Uncategorized'}</td>
                        <td className="py-3 px-4 text-xs">{PAYMENT_METHOD_LABELS[exp.payment_method]}</td>
                        <td className="py-3 px-4 text-right font-semibold tabular-nums">
                          {formatCurrency(exp.amount, currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'payroll-approvals' && (
        <Card>
          <CardHeader>
            <CardTitle>Payroll Runs Ready for Disbursement ({payrollRuns.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {payrollRuns.length === 0 ? (
              <p className="text-sm text-slate-500">
                No payroll runs generated yet. Generate a payroll run under HR &amp; Payroll first.
              </p>
            ) : (
              payrollRuns.map((run) => (
                <div
                  key={run.uuid}
                  className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-sm">{run.period_label}</p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {run.period_start} to {run.period_end} · {run.items.length} staff member(s)
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-base font-bold tabular-nums">
                        {formatCurrency(run.total_net, currency)}
                      </span>
                      {run.status === 'paid' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Paid
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          disabled={payPayrollMutation.isPending}
                          onClick={() => payPayrollMutation.mutate(run.uuid)}
                        >
                          Mark Paid &amp; Post Expense
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Add Cost Category</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addCategoryMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label htmlFor="cat-name">Category Name</Label>
                  <Input
                    id="cat-name"
                    required
                    value={catForm.name}
                    onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                    placeholder="Linen & Uniforms"
                  />
                </div>
                <div>
                  <Label htmlFor="cat-code">Ledger Code</Label>
                  <Input
                    id="cat-code"
                    required
                    value={catForm.code}
                    onChange={(e) => setCatForm({ ...catForm, code: e.target.value.toUpperCase() })}
                    placeholder="LINEN"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={addCategoryMutation.isPending}>
                  Add Category
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader>
              <CardTitle>Chart of Expense Categories ({categories.length})</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              {categories.map((cat) => (
                <div key={cat.uuid} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div>
                    <p className="font-medium">{cat.name}</p>
                    <p className="text-xs font-mono text-slate-500">{cat.code}</p>
                  </div>
                  <span className="text-xs text-slate-500">{cat.is_system ? 'System' : 'Custom'}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
