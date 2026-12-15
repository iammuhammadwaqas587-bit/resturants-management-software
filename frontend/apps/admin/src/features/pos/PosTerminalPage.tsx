import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import type {
  Branch,
  CashierShift,
  Invoice,
  Order,
  PayOrderResponse,
  Payment,
  PaymentMethod,
  Product,
  RestaurantFloor,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency, generateIdempotencyKey } from '@frontend/packages/utilities/index';
import {
  Banknote,
  CreditCard,
  FileText,
  Lock,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Trash2,
  Unlock,
  Wallet,
} from 'lucide-react';

type PosTab = 'checkout' | 'shifts' | 'payments' | 'invoices';

interface TenderDraft {
  id: string;
  payment_method: PaymentMethod;
  amount: string;
  tendered_amount: string;
  reference_number: string;
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  mobile_wallet: 'Mobile Wallet',
  bank_transfer: 'Bank Transfer',
  voucher: 'Voucher',
};

export function PosTerminalPage() {
  const { restaurant, user } = useAuth();
  const canPay = useCan('payments.manage');
  const canRefund = useCan('orders.refund');
  const canCreateOrder = useCan('orders.create');
  const queryClient = useQueryClient();

  const branches: Branch[] = restaurant?.branches ?? [];
  const defaultBranchId = user?.default_branch_id ?? branches[0]?.id ?? 1;
  const currencyCode = restaurant?.currency_code ?? 'USD';

  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId);
  const [activeTab, setActiveTab] = useState<PosTab>('checkout');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [checkoutMode, setCheckoutMode] = useState<'open-orders' | 'quick-sale'>('open-orders');
  const [selectedOrderUuid, setSelectedOrderUuid] = useState<string | null>(null);
  const [tenders, setTenders] = useState<TenderDraft[]>([]);
  const [payIdempotencyKey, setPayIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [lastIssuedInvoice, setLastIssuedInvoice] = useState<Invoice | null>(null);

  // Quick Counter Sale state
  const [quickCart, setQuickCart] = useState<Array<{ product: Product; quantity: number }>>([]);
  const [quickTableId, setQuickTableId] = useState<string>('');
  const [quickCustomer, setQuickCustomer] = useState('');

  // Shift form state
  const [openingFloat, setOpeningFloat] = useState('100');
  const [terminalName, setTerminalName] = useState('POS-01');
  const [movementForm, setMovementForm] = useState<{ type: 'cash_in' | 'cash_out'; amount: string; reason: string }>({
    type: 'cash_out',
    amount: '',
    reason: '',
  });
  const [closeCountedCash, setCloseCountedCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  // Refund inline state
  const [refundTargetUuid, setRefundTargetUuid] = useState<string | null>(null);
  const [refundForm, setRefundForm] = useState<{ amount: string; refund_method: 'cash' | 'original_method'; reason: string }>({
    amount: '',
    refund_method: 'original_method',
    reason: '',
  });

  const [selectedInvoiceUuid, setSelectedInvoiceUuid] = useState<string | null>(null);
  const [couponCodeInput, setCouponCodeInput] = useState('');

  const { data: orders = [] } = useQuery({
    queryKey: ['pos-orders', selectedBranchId],
    queryFn: () => apiRequest<Order[]>(`/api/v1/orders?branch_id=${selectedBranchId}`),
    refetchInterval: 10000,
  });

  const { data: shifts = [] } = useQuery({
    queryKey: ['pos-shifts', selectedBranchId],
    queryFn: () => apiRequest<CashierShift[]>(`/api/v1/pos/shifts?branch_id=${selectedBranchId}`),
  });

  const { data: payments = [] } = useQuery({
    queryKey: ['pos-payments', selectedBranchId],
    queryFn: () => apiRequest<Payment[]>(`/api/v1/payments?branch_id=${selectedBranchId}`),
    enabled: activeTab === 'payments',
  });

  const { data: invoices = [] } = useQuery({
    queryKey: ['pos-invoices', selectedBranchId],
    queryFn: () => apiRequest<Invoice[]>(`/api/v1/invoices?branch_id=${selectedBranchId}`),
    enabled: activeTab === 'invoices',
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-list'],
    queryFn: () => apiRequest<Product[]>('/api/v1/products'),
  });

  const { data: floors = [] } = useQuery({
    queryKey: ['tables-floors', selectedBranchId],
    queryFn: () => apiRequest<RestaurantFloor[]>(`/api/v1/tables/floors?branch_id=${selectedBranchId}`),
  });

  const openOrders = useMemo(
    () => orders.filter((o) => o.status !== 'cancelled' && o.payment_status !== 'paid'),
    [orders]
  );

  const selectedOrder = useMemo(
    () => openOrders.find((o) => o.uuid === selectedOrderUuid) ?? openOrders[0] ?? null,
    [openOrders, selectedOrderUuid]
  );

  const myOpenShift = useMemo(
    () => shifts.find((s) => s.status === 'open' && s.user_id === user?.id) ?? shifts.find((s) => s.status === 'open') ?? null,
    [shifts, user?.id]
  );

  const availableProducts = useMemo(
    () => products.filter((p) => p.is_available && !p.is_sold_out),
    [products]
  );
  const branchTables = useMemo(() => floors.flatMap((f) => f.tables), [floors]);

  useEffect(() => {
    if (selectedOrder) {
      const due = selectedOrder.balance_due ?? selectedOrder.grand_total;
      setTenders([
        {
          id: 't-1',
          payment_method: 'cash',
          amount: due.toFixed(2),
          tendered_amount: due.toFixed(2),
          reference_number: '',
        },
      ]);
      setPayIdempotencyKey(generateIdempotencyKey());
    } else {
      setTenders([]);
    }
  }, [selectedOrder?.uuid, selectedOrder?.balance_due]);

  const invalidatePos = () => {
    void queryClient.invalidateQueries({ queryKey: ['pos-orders', selectedBranchId] });
    void queryClient.invalidateQueries({ queryKey: ['pos-shifts', selectedBranchId] });
    void queryClient.invalidateQueries({ queryKey: ['pos-payments', selectedBranchId] });
    void queryClient.invalidateQueries({ queryKey: ['pos-invoices', selectedBranchId] });
    void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
  };

  const payOrder = useMutation({
    mutationFn: () =>
      apiRequest<PayOrderResponse>(`/api/v1/orders/${selectedOrder!.uuid}/pay`, {
        method: 'POST',
        headers: { 'Idempotency-Key': payIdempotencyKey },
        body: JSON.stringify({
          complete_order: true,
          tenders: tenders.map((t) => ({
            payment_method: t.payment_method,
            amount: Number(t.amount),
            tendered_amount: t.payment_method === 'cash' ? Number(t.tendered_amount || t.amount) : undefined,
            reference_number: t.reference_number.trim() || undefined,
          })),
        }),
      }),
    onSuccess: (res) => {
      invalidatePos();
      setPayIdempotencyKey(generateIdempotencyKey());
      if (res.invoice) {
        setLastIssuedInvoice(res.invoice);
      }
      setFeedback({
        type: 'success',
        message:
          res.order.payment_status === 'paid'
            ? `Order ${res.order.order_number} settled and invoice ${res.invoice?.invoice_number ?? ''} issued.`
            : `Partial payment recorded on ${res.order.order_number}. Remaining balance: ${formatCurrency(res.order.balance_due ?? 0, currencyCode)}.`,
      });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to process payment.' });
    },
  });

  const createQuickSaleOrder = useMutation({
    mutationFn: () =>
      apiRequest<Order>('/api/v1/orders', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          order_type: quickTableId ? 'dine_in' : 'takeaway',
          table_id: quickTableId ? Number(quickTableId) : null,
          source: 'pos',
          customer_name: quickCustomer.trim() || 'Counter Guest',
          items: quickCart.map((c) => ({ product_id: c.product.id, quantity: c.quantity })),
        }),
      }),
    onSuccess: (created) => {
      invalidatePos();
      setQuickCart([]);
      setQuickCustomer('');
      setQuickTableId('');
      setCheckoutMode('open-orders');
      setSelectedOrderUuid(created.uuid);
      setFeedback({ type: 'success', message: `Counter order ${created.order_number} ready for checkout.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to create counter order.' });
    },
  });

  const openShift = useMutation({
    mutationFn: () =>
      apiRequest<CashierShift>('/api/v1/pos/shifts/open', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          terminal_name: terminalName.trim() || 'POS-01',
          opening_float: Number(openingFloat) || 0,
        }),
      }),
    onSuccess: () => {
      invalidatePos();
      setFeedback({ type: 'success', message: 'Cashier shift opened.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to open shift.' });
    },
  });

  const recordMovement = useMutation({
    mutationFn: () =>
      apiRequest<CashierShift>(`/api/v1/pos/shifts/${myOpenShift!.uuid}/movements`, {
        method: 'POST',
        body: JSON.stringify({
          movement_type: movementForm.type,
          amount: Number(movementForm.amount),
          reason: movementForm.reason,
        }),
      }),
    onSuccess: () => {
      invalidatePos();
      setMovementForm({ type: 'cash_out', amount: '', reason: '' });
      setFeedback({ type: 'success', message: 'Cash drawer movement recorded.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to record cash movement.' });
    },
  });

  const closeShift = useMutation({
    mutationFn: () =>
      apiRequest<CashierShift>(`/api/v1/pos/shifts/${myOpenShift!.uuid}/close`, {
        method: 'POST',
        body: JSON.stringify({
          counted_cash: Number(closeCountedCash),
          closing_notes: closeNotes.trim() || undefined,
        }),
      }),
    onSuccess: (closed) => {
      invalidatePos();
      setCloseCountedCash('');
      setCloseNotes('');
      setFeedback({
        type: 'success',
        message: `Shift closed. Variance: ${formatCurrency(closed.cash_variance ?? 0, currencyCode)}.`,
      });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to close shift.' });
    },
  });

  const applyCoupon = useMutation({
    mutationFn: () =>
      apiRequest<Order>(`/api/v1/orders/${selectedOrderUuid}/apply-coupon`, {
        method: 'POST',
        body: JSON.stringify({ code: couponCodeInput }),
      }),
    onSuccess: (updated) => {
      invalidatePos();
      setCouponCodeInput('');
      setFeedback({
        type: 'success',
        message: `Applied coupon ${updated.coupon_code} (-${formatCurrency(updated.discount_total, currencyCode)}).`,
      });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Invalid coupon code.' });
    },
  });

  const submitRefund = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/payments/${refundTargetUuid}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(refundForm.amount),
          refund_method: refundForm.refund_method,
          reason: refundForm.reason,
        }),
      }),
    onSuccess: () => {
      invalidatePos();
      setRefundTargetUuid(null);
      setRefundForm({ amount: '', refund_method: 'original_method', reason: '' });
      setFeedback({ type: 'success', message: 'Refund processed and logged to audit trail.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to process refund.' });
    },
  });

  const tendersSum = tenders.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const cashChangePreview = tenders.reduce((s, t) => {
    if (t.payment_method !== 'cash') return s;
    const amt = Number(t.amount) || 0;
    const tend = Number(t.tendered_amount) || amt;
    return s + Math.max(0, tend - amt);
  }, 0);

  const selectedInvoice = useMemo(
    () => invoices.find((inv) => inv.uuid === selectedInvoiceUuid) ?? lastIssuedInvoice ?? invoices[0] ?? null,
    [invoices, selectedInvoiceUuid, lastIssuedInvoice]
  );

  const applySplitEqual = (ways: number) => {
    if (!selectedOrder) return;
    const due = selectedOrder.balance_due ?? selectedOrder.grand_total;
    const part = Math.floor((due / ways) * 100) / 100;
    const remainder = Math.round((due - part * (ways - 1)) * 100) / 100;
    const list: TenderDraft[] = [];
    for (let i = 0; i < ways; i++) {
      const amt = i === ways - 1 ? remainder : part;
      list.push({
        id: `split-${i}-${Date.now()}`,
        payment_method: i === 0 ? 'cash' : 'card',
        amount: amt.toFixed(2),
        tendered_amount: amt.toFixed(2),
        reference_number: '',
      });
    }
    setTenders(list);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">POS Terminal & Cashier Register</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Settle checks with split or partial tenders, reconcile cashier shifts, process refunds, and print immutable invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {branches.length > 1 && (
            <Select
              aria-label="POS Branch"
              value={String(selectedBranchId)}
              onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              className="w-44"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
            {myOpenShift ? (
              <span className="inline-flex items-center gap-2 font-medium">
                <Unlock className="h-3.5 w-3.5 text-green-600" />
                <span>
                  {myOpenShift.terminal_name} · Drawer Expected:{' '}
                  <span className="font-mono tabular-nums">
                    {formatCurrency(myOpenShift.expected_cash, currencyCode)}
                  </span>
                </span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('shifts')}
                className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>No Shift Open (Open Shift)</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-4 print:hidden ${
            feedback.type === 'success'
              ? 'border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline whitespace-nowrap shrink-0 cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800 print:hidden">
        {(
          [
            { id: 'checkout', label: `POS Checkout (${openOrders.length})`, icon: CreditCard },
            { id: 'shifts', label: 'Cashier Shifts', icon: Wallet },
            { id: 'payments', label: 'Payments & Refunds', icon: Banknote },
            { id: 'invoices', label: 'Invoices & Receipts', icon: FileText },
          ] as Array<{ id: PosTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-teal-600 text-teal-700 dark:text-teal-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'checkout' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center gap-2">
              <Button
                variant={checkoutMode === 'open-orders' ? 'primary' : 'outline'}
                size="sm"
                onClick={() => setCheckoutMode('open-orders')}
              >
                Open Checks ({openOrders.length})
              </Button>
              {canCreateOrder && (
                <Button
                  variant={checkoutMode === 'quick-sale' ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setCheckoutMode('quick-sale')}
                >
                  <Plus className="h-4 w-4" />
                  Quick Counter Sale
                </Button>
              )}
            </div>

            {checkoutMode === 'open-orders' ? (
              openOrders.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center space-y-2">
                    <Receipt className="h-7 w-7 text-slate-400 mx-auto" />
                    <p className="text-sm font-medium">No unpaid open orders right now.</p>
                    <p className="text-xs text-slate-500">
                      Use Quick Counter Sale or place an order from a QR table to settle it here.
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {openOrders.map((o) => {
                    const active = selectedOrder?.uuid === o.uuid;
                    const due = o.balance_due ?? o.grand_total;
                    return (
                      <button
                        key={o.uuid}
                        type="button"
                        onClick={() => {
                          setSelectedOrderUuid(o.uuid);
                          setLastIssuedInvoice(null);
                        }}
                        className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                          active
                            ? 'border-teal-600 bg-teal-50/40 dark:bg-teal-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-sm font-bold tabular-nums">{o.order_number}</p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {o.table ? `Table ${o.table.table_number}` : o.order_type.toUpperCase()}
                              {o.customer_name ? ` · ${o.customer_name}` : ''}
                            </p>
                          </div>
                          <span className="font-bold text-sm tabular-nums">{formatCurrency(due, o.currency_code)}</span>
                        </div>
                        <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                          <span className="capitalize">{o.payment_status.replace('_', ' ')}</span>
                          <span className="tabular-nums">{o.items.filter((i) => i.status !== 'cancelled').length} items</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle>Quick Counter Register</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="qs-cust">Guest Name</Label>
                      <Input
                        id="qs-cust"
                        placeholder="Walk-in Guest"
                        value={quickCustomer}
                        onChange={(e) => setQuickCustomer(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="qs-tbl">Assign Table (Optional)</Label>
                      <Select id="qs-tbl" value={quickTableId} onChange={(e) => setQuickTableId(e.target.value)}>
                        <option value="">Takeaway / Counter</option>
                        {branchTables.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.table_number} · {t.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {availableProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setQuickCart((prev) => {
                            const ex = prev.find((c) => c.product.id === p.id);
                            if (ex) return prev.map((c) => (c.product.id === p.id ? { ...c, quantity: c.quantity + 1 } : c));
                            return [...prev, { product: p, quantity: 1 }];
                          })
                        }
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-teal-600 text-left transition-colors cursor-pointer"
                      >
                        <p className="text-xs font-semibold truncate">{p.name}</p>
                        <p className="text-xs font-mono text-teal-700 dark:text-teal-400 tabular-nums mt-1">
                          {formatCurrency(p.base_price, currencyCode)}
                        </p>
                      </button>
                    ))}
                  </div>

                  {quickCart.length > 0 && (
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
                      {quickCart.map((c) => (
                        <div key={c.product.id} className="flex items-center justify-between text-xs">
                          <span>
                            {c.quantity}x {c.product.name}
                          </span>
                          <div className="flex items-center gap-3">
                            <span className="font-mono tabular-nums">
                              {formatCurrency(c.product.base_price * c.quantity, currencyCode)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setQuickCart((prev) => prev.filter((x) => x.product.id !== c.product.id))}
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                      <div className="flex justify-end pt-2">
                        <Button
                          variant="secondary"
                          disabled={createQuickSaleOrder.isPending}
                          onClick={() => createQuickSaleOrder.mutate()}
                        >
                          Create Check & Proceed to Pay
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          <div className="lg:col-span-5 space-y-4">
            {lastIssuedInvoice && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                  <CardTitle className="text-base">Invoice {lastIssuedInvoice.invoice_number}</CardTitle>
                  <Button variant="outline" size="sm" onClick={() => window.print()}>
                    <Printer className="h-4 w-4" />
                    Print
                  </Button>
                </CardHeader>
                <CardContent className="text-xs space-y-1.5">
                  <p className="font-medium">{lastIssuedInvoice.snapshot_payload.restaurant_name}</p>
                  <p className="text-slate-500">
                    Order {lastIssuedInvoice.snapshot_payload.order_number} · Paid{' '}
                    <span className="font-mono tabular-nums font-semibold">
                      {formatCurrency(lastIssuedInvoice.paid_total, lastIssuedInvoice.currency_code)}
                    </span>
                  </p>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                <CardTitle>
                  {selectedOrder ? `Checkout · ${selectedOrder.order_number}` : 'Select an Open Check'}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                {!selectedOrder ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    Choose an open order from the left panel to collect cash, card, or split-tender payment.
                  </p>
                ) : (
                  <>
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between text-slate-500">
                        <span>Subtotal</span>
                        <span className="tabular-nums">{formatCurrency(selectedOrder.subtotal, currencyCode)}</span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>Tax + Service</span>
                        <span className="tabular-nums">
                          {formatCurrency(selectedOrder.tax_total + selectedOrder.service_charge_total, currencyCode)}
                        </span>
                      </div>
                      {selectedOrder.discount_total > 0 && (
                        <div className="flex justify-between text-teal-700 dark:text-teal-400">
                          <span>Discount {selectedOrder.coupon_code ? `(${selectedOrder.coupon_code})` : ''}</span>
                          <span className="tabular-nums">-{formatCurrency(selectedOrder.discount_total, currencyCode)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-500">
                        <span>Paid So Far</span>
                        <span className="tabular-nums">{formatCurrency(selectedOrder.paid_total ?? 0, currencyCode)}</span>
                      </div>
                      <div className="flex justify-between text-base font-bold pt-1 border-t border-slate-200 dark:border-slate-800">
                        <span>Balance Due</span>
                        <span className="tabular-nums">
                          {formatCurrency(selectedOrder.balance_due ?? selectedOrder.grand_total, currencyCode)}
                        </span>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <Input
                        value={couponCodeInput}
                        onChange={(e) => setCouponCodeInput(e.target.value.toUpperCase())}
                        placeholder="Promo coupon code..."
                        className="h-9 text-xs"
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!couponCodeInput.trim() || applyCoupon.isPending}
                        onClick={() => applyCoupon.mutate()}
                      >
                        Apply Promo
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => applySplitEqual(2)}>
                        Split 2 Ways
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => applySplitEqual(3)}>
                        Split 3 Ways
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setTenders((prev) => [
                            ...prev,
                            {
                              id: `t-${Date.now()}`,
                              payment_method: 'card',
                              amount: '0.00',
                              tendered_amount: '0.00',
                              reference_number: '',
                            },
                          ])
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Tender
                      </Button>
                    </div>

                    <div className="space-y-3">
                      {tenders.map((t, idx) => (
                        <div
                          key={t.id}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold">Tender #{idx + 1}</span>
                            {tenders.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setTenders((prev) => prev.filter((x) => x.id !== t.id))}
                                className="text-xs text-red-600 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <Label>Method</Label>
                              <Select
                                value={t.payment_method}
                                onChange={(e) =>
                                  setTenders((prev) =>
                                    prev.map((x) =>
                                      x.id === t.id ? { ...x, payment_method: e.target.value as PaymentMethod } : x
                                    )
                                  )
                                }
                              >
                                {Object.entries(METHOD_LABEL).map(([val, lbl]) => (
                                  <option key={val} value={val}>
                                    {lbl}
                                  </option>
                                ))}
                              </Select>
                            </div>
                            <div>
                              <Label>Apply Amount</Label>
                              <Input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={t.amount}
                                onChange={(e) =>
                                  setTenders((prev) =>
                                    prev.map((x) => (x.id === t.id ? { ...x, amount: e.target.value } : x))
                                  )
                                }
                              />
                            </div>
                          </div>

                          {t.payment_method === 'cash' ? (
                            <div className="space-y-1.5">
                              <Label>Cash Tendered (for change)</Label>
                              <div className="flex gap-2">
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={t.tendered_amount}
                                  onChange={(e) =>
                                    setTenders((prev) =>
                                      prev.map((x) => (x.id === t.id ? { ...x, tendered_amount: e.target.value } : x))
                                    )
                                  }
                                />
                                {[20, 50, 100].map((bill) => (
                                  <Button
                                    key={bill}
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                      setTenders((prev) =>
                                        prev.map((x) => (x.id === t.id ? { ...x, tendered_amount: String(bill) } : x))
                                      )
                                    }
                                  >
                                    {bill}
                                  </Button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <Label>Card / Reference # (Optional)</Label>
                              <Input
                                placeholder="AUTH-1234"
                                value={t.reference_number}
                                onChange={(e) =>
                                  setTenders((prev) =>
                                    prev.map((x) => (x.id === t.id ? { ...x, reference_number: e.target.value } : x))
                                  )
                                }
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                      <div className="flex justify-between">
                        <span>Total Applying Now</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatCurrency(tendersSum, currencyCode)}
                        </span>
                      </div>
                      {cashChangePreview > 0 && (
                        <div className="flex justify-between text-teal-700 dark:text-teal-400 font-semibold">
                          <span>Cash Change Due</span>
                          <span className="font-mono tabular-nums">{formatCurrency(cashChangePreview, currencyCode)}</span>
                        </div>
                      )}
                    </div>

                    {canPay ? (
                      <Button
                        variant="secondary"
                        size="lg"
                        className="w-full"
                        disabled={tenders.length === 0 || tendersSum <= 0 || payOrder.isPending}
                        onClick={() => payOrder.mutate()}
                      >
                        {payOrder.isPending ? 'Processing Payment...' : 'Confirm & Record Payment'}
                      </Button>
                    ) : (
                      <p className="text-xs text-slate-500">Your role has view-only access to POS payments.</p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'shifts' && (
        <div className="space-y-6">
          {!myOpenShift ? (
            canPay && (
              <Card>
                <CardHeader>
                  <CardTitle>Open Cashier Shift</CardTitle>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      openShift.mutate();
                    }}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end"
                  >
                    <div>
                      <Label htmlFor="sh-term">POS Terminal Name</Label>
                      <Input
                        id="sh-term"
                        value={terminalName}
                        onChange={(e) => setTerminalName(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="sh-float">Opening Cash Float</Label>
                      <Input
                        id="sh-float"
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={openingFloat}
                        onChange={(e) => setOpeningFloat(e.target.value)}
                      />
                    </div>
                    <Button type="submit" variant="secondary" disabled={openShift.isPending}>
                      {openShift.isPending ? 'Opening...' : 'Open Shift'}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            )
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>
                    Active Shift · {myOpenShift.terminal_name}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <p className="text-slate-500">Opening Float</p>
                      <p className="text-base font-bold tabular-nums mt-0.5">
                        {formatCurrency(myOpenShift.opening_float, currencyCode)}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <p className="text-slate-500">Expected Drawer Cash</p>
                      <p className="text-base font-bold tabular-nums mt-0.5 text-teal-700 dark:text-teal-400">
                        {formatCurrency(myOpenShift.expected_cash, currencyCode)}
                      </p>
                    </div>
                  </div>

                  {canPay && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        recordMovement.mutate();
                      }}
                      className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3"
                    >
                      <p className="text-xs font-semibold">Record Cash In / Petty Cash Out</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Select
                          value={movementForm.type}
                          onChange={(e) =>
                            setMovementForm((f) => ({ ...f, type: e.target.value as 'cash_in' | 'cash_out' }))
                          }
                        >
                          <option value="cash_out">Cash Out / Drop</option>
                          <option value="cash_in">Cash In</option>
                        </Select>
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          placeholder="Amount"
                          value={movementForm.amount}
                          onChange={(e) => setMovementForm((f) => ({ ...f, amount: e.target.value }))}
                        />
                        <Input
                          required
                          placeholder="Reason (Safe drop, ice...)"
                          value={movementForm.reason}
                          onChange={(e) => setMovementForm((f) => ({ ...f, reason: e.target.value }))}
                        />
                      </div>
                      <Button type="submit" variant="outline" size="sm" disabled={recordMovement.isPending}>
                        Record Movement
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>

              {canPay && (
                <Card>
                  <CardHeader>
                    <CardTitle>End-of-Shift Cash Count & Close</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        closeShift.mutate();
                      }}
                      className="space-y-4"
                    >
                      <div>
                        <Label htmlFor="close-cash">Counted Cash in Drawer *</Label>
                        <Input
                          id="close-cash"
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          placeholder={String(myOpenShift.expected_cash)}
                          value={closeCountedCash}
                          onChange={(e) => setCloseCountedCash(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="close-notes">Closing Notes (Optional)</Label>
                        <Input
                          id="close-notes"
                          placeholder="Any drawer notes or discrepancies..."
                          value={closeNotes}
                          onChange={(e) => setCloseNotes(e.target.value)}
                        />
                      </div>
                      <Button type="submit" variant="destructive" disabled={closeShift.isPending}>
                        {closeShift.isPending ? 'Closing Shift...' : 'Close & Reconcile Shift'}
                      </Button>
                    </form>
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Shift History</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Terminal & Cashier</th>
                    <th className="py-2.5 px-4 font-medium">Opening</th>
                    <th className="py-2.5 px-4 font-medium">Expected Cash</th>
                    <th className="py-2.5 px-4 font-medium">Counted</th>
                    <th className="py-2.5 px-4 font-medium">Variance</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shifts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-xs text-slate-500">
                        No cashier shifts recorded yet.
                      </td>
                    </tr>
                  ) : (
                    shifts.map((sh) => (
                      <tr key={sh.uuid}>
                        <td className="py-3 px-4">
                          <p className="font-medium">{sh.terminal_name}</p>
                          <p className="text-xs text-slate-500">{sh.user?.name || 'Cashier'}</p>
                        </td>
                        <td className="py-3 px-4 tabular-nums">{formatCurrency(sh.opening_float, currencyCode)}</td>
                        <td className="py-3 px-4 tabular-nums">{formatCurrency(sh.expected_cash, currencyCode)}</td>
                        <td className="py-3 px-4 tabular-nums">
                          {sh.counted_cash !== null ? formatCurrency(sh.counted_cash, currencyCode) : '—'}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-medium">
                          {sh.cash_variance !== null ? formatCurrency(sh.cash_variance, currencyCode) : '—'}
                        </td>
                        <td className="py-3 px-4 text-xs capitalize font-medium">{sh.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'payments' && (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Order</th>
                  <th className="py-2.5 px-4 font-medium">Method</th>
                  <th className="py-2.5 px-4 font-medium">Amount</th>
                  <th className="py-2.5 px-4 font-medium">Change</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Refund</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-xs text-slate-500">
                      No payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <React.Fragment key={p.uuid}>
                      <tr>
                        <td className="py-3 px-4 font-mono text-xs">{p.order?.order_number ?? `#${p.order_id}`}</td>
                        <td className="py-3 px-4 text-xs">{METHOD_LABEL[p.payment_method]}</td>
                        <td className="py-3 px-4 font-semibold tabular-nums">
                          {formatCurrency(p.amount, currencyCode)}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-xs text-slate-500">
                          {p.change_given > 0 ? formatCurrency(p.change_given, currencyCode) : '—'}
                        </td>
                        <td className="py-3 px-4 text-xs capitalize font-medium">{p.status.replace('_', ' ')}</td>
                        <td className="py-3 px-4 text-right">
                          {canRefund && p.status !== 'refunded' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setRefundTargetUuid(p.uuid);
                                setRefundForm({
                                  amount: String(p.amount),
                                  refund_method: p.payment_method === 'cash' ? 'cash' : 'original_method',
                                  reason: '',
                                });
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Refund
                            </Button>
                          )}
                        </td>
                      </tr>
                      {refundTargetUuid === p.uuid && (
                        <tr>
                          <td colSpan={6} className="p-4 bg-slate-50 dark:bg-slate-950">
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                submitRefund.mutate();
                              }}
                              className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
                            >
                              <div>
                                <Label>Refund Amount</Label>
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  required
                                  value={refundForm.amount}
                                  onChange={(e) => setRefundForm((f) => ({ ...f, amount: e.target.value }))}
                                />
                              </div>
                              <div>
                                <Label>Method</Label>
                                <Select
                                  value={refundForm.refund_method}
                                  onChange={(e) =>
                                    setRefundForm((f) => ({
                                      ...f,
                                      refund_method: e.target.value as 'cash' | 'original_method',
                                    }))
                                  }
                                >
                                  <option value="original_method">Original Method</option>
                                  <option value="cash">Cash Drawer</option>
                                </Select>
                              </div>
                              <div>
                                <Label>Reason *</Label>
                                <Input
                                  required
                                  placeholder="Customer dissatisfaction, duplicate..."
                                  value={refundForm.reason}
                                  onChange={(e) => setRefundForm((f) => ({ ...f, reason: e.target.value }))}
                                />
                              </div>
                              <div className="flex gap-2">
                                <Button variant="outline" size="sm" onClick={() => setRefundTargetUuid(null)}>
                                  Cancel
                                </Button>
                                <Button type="submit" variant="destructive" size="sm" disabled={submitRefund.isPending}>
                                  Confirm Refund
                                </Button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'invoices' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-6 print:hidden">
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Invoice #</th>
                    <th className="py-2.5 px-4 font-medium">Order</th>
                    <th className="py-2.5 px-4 font-medium">Total</th>
                    <th className="py-2.5 px-4 font-medium">Issued</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoices.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-xs text-slate-500">
                        Invoices appear automatically once orders are paid in full.
                      </td>
                    </tr>
                  ) : (
                    invoices.map((inv) => (
                      <tr
                        key={inv.uuid}
                        onClick={() => setSelectedInvoiceUuid(inv.uuid)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <td className="py-3 px-4 font-mono text-xs font-semibold">{inv.invoice_number}</td>
                        <td className="py-3 px-4 font-mono text-xs">{inv.snapshot_payload.order_number}</td>
                        <td className="py-3 px-4 font-semibold tabular-nums">
                          {formatCurrency(inv.grand_total, inv.currency_code)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                          {new Date(inv.issued_at).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {selectedInvoice && (
            <Card className="lg:col-span-6">
              <CardHeader className="flex flex-row items-center justify-between border-b border-slate-100 dark:border-slate-800">
                <CardTitle className="font-mono text-base">{selectedInvoice.invoice_number}</CardTitle>
                <Button variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Print Receipt
                </Button>
              </CardHeader>
              <CardContent className="p-6 space-y-4 text-xs">
                <div className="text-center space-y-1">
                  <p className="text-base font-bold">{selectedInvoice.snapshot_payload.restaurant_name}</p>
                  {selectedInvoice.snapshot_payload.address && (
                    <p className="text-slate-500">{selectedInvoice.snapshot_payload.address}</p>
                  )}
                  {selectedInvoice.snapshot_payload.receipt_header && (
                    <p className="text-slate-600 dark:text-slate-400 pt-1">
                      {selectedInvoice.snapshot_payload.receipt_header}
                    </p>
                  )}
                </div>

                <div className="border-t border-b border-dashed border-slate-300 dark:border-slate-700 py-2.5 space-y-1">
                  <div className="flex justify-between">
                    <span>Order</span>
                    <span className="font-mono">{selectedInvoice.snapshot_payload.order_number}</span>
                  </div>
                  {selectedInvoice.snapshot_payload.table_number && (
                    <div className="flex justify-between">
                      <span>Table</span>
                      <span>{selectedInvoice.snapshot_payload.table_number}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Cashier</span>
                    <span>{selectedInvoice.snapshot_payload.cashier_name}</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {(selectedInvoice.snapshot_payload.items ?? []).map((item, idx) => (
                    <div key={idx} className="flex justify-between gap-3">
                      <span>
                        {item.quantity}x {item.product_name}
                        {item.variation_name ? ` (${item.variation_name})` : ''}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(item.line_total, selectedInvoice.currency_code)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-dashed border-slate-300 dark:border-slate-700 pt-2.5 space-y-1">
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal</span>
                    <span className="tabular-nums">
                      {formatCurrency(selectedInvoice.subtotal, selectedInvoice.currency_code)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Tax</span>
                    <span className="tabular-nums">
                      {formatCurrency(selectedInvoice.tax_total, selectedInvoice.currency_code)}
                    </span>
                  </div>
                  {selectedInvoice.service_charge_total > 0 && (
                    <div className="flex justify-between text-slate-500">
                      <span>Service Charge</span>
                      <span className="tabular-nums">
                        {formatCurrency(selectedInvoice.service_charge_total, selectedInvoice.currency_code)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold pt-1">
                    <span>Total Paid</span>
                    <span className="tabular-nums">
                      {formatCurrency(selectedInvoice.paid_total, selectedInvoice.currency_code)}
                    </span>
                  </div>
                </div>

                {selectedInvoice.snapshot_payload.receipt_footer && (
                  <p className="text-center text-slate-500 pt-2">
                    {selectedInvoice.snapshot_payload.receipt_footer}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
