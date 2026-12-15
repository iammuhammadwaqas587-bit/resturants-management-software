import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import { useLocalRealtime } from '@frontend/packages/realtime/index';
import type {
  Branch,
  CustomerServiceRequest,
  Order,
  OrderStatus,
  OrderType,
  Product,
  RestaurantFloor,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency } from '@frontend/packages/utilities/index';
import { Bell, CheckCircle2, ClipboardList, Plus, RefreshCw, Trash2, Utensils } from 'lucide-react';

const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const STATUS_DOT: Record<OrderStatus, string> = {
  pending: 'bg-slate-400',
  confirmed: 'bg-teal-600',
  preparing: 'bg-amber-500',
  ready: 'bg-green-600',
  served: 'bg-emerald-700',
  completed: 'bg-slate-900 dark:bg-slate-200',
  cancelled: 'bg-red-600',
};

const NEXT_STATUS_ACTION: Partial<Record<OrderStatus, { next: OrderStatus; label: string }>> = {
  pending: { next: 'confirmed', label: 'Confirm Order' },
  confirmed: { next: 'preparing', label: 'Start Preparing' },
  preparing: { next: 'ready', label: 'Mark Ready' },
  ready: { next: 'served', label: 'Mark Served' },
  served: { next: 'completed', label: 'Complete Order' },
};

const REQUEST_LABEL: Record<string, string> = {
  waiter: 'Call Waiter',
  water: 'Refill Water',
  cutlery: 'Extra Cutlery',
  cleaning: 'Table Cleanup',
  bill: 'Request Bill',
  split_bill: 'Split Bill',
};

interface DraftItem {
  product_id: number;
  product_name: string;
  variation_id: number | null;
  variation_name: string | null;
  modifier_ids: number[];
  modifier_summary: string;
  quantity: number;
  unit_estimate: number;
  notes: string;
}

export function OrdersPage() {
  const { restaurant, user } = useAuth();
  const canCreate = useCan('orders.create');
  const canUpdate = useCan('orders.update');
  const canCancel = useCan('orders.cancel');
  const queryClient = useQueryClient();

  const branches: Branch[] = restaurant?.branches ?? [];
  const defaultBranchId = user?.default_branch_id ?? branches[0]?.id ?? 1;
  const currencyCode = restaurant?.currency_code ?? 'USD';

  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId);
  const [activeTab, setActiveTab] = useState<'orders' | 'requests'>('orders');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrderUuid, setSelectedOrderUuid] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [orderForm, setOrderForm] = useState<{
    order_type: OrderType;
    table_id: string;
    customer_name: string;
    customer_phone: string;
    notes: string;
  }>({
    order_type: 'dine_in',
    table_id: '',
    customer_name: '',
    customer_phone: '',
    notes: '',
  });
  const [draftProductId, setDraftProductId] = useState<string>('');
  const [draftVariationId, setDraftVariationId] = useState<string>('');
  const [draftModifierIds, setDraftModifierIds] = useState<number[]>([]);
  const [draftQty, setDraftQty] = useState('1');
  const [draftNote, setDraftNote] = useState('');
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);

  const [cancelOrderPrompt, setCancelOrderPrompt] = useState(false);
  const [cancelOrderReason, setCancelOrderReason] = useState('');
  const [cancelItemTarget, setCancelItemTarget] = useState<number | null>(null);
  const [cancelItemReason, setCancelItemReason] = useState('');

  const { data: orders = [], isLoading: loadingOrders, refetch: refetchOrders } = useQuery({
    queryKey: ['staff-orders', selectedBranchId, statusFilter, typeFilter, searchQuery],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('branch_id', String(selectedBranchId));
      if (statusFilter) params.set('status', statusFilter);
      if (typeFilter) params.set('order_type', typeFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      return apiRequest<Order[]>(`/api/v1/orders?${params.toString()}`);
    },
    refetchInterval: 15000,
  });

  const { data: serviceRequests = [], refetch: refetchRequests } = useQuery({
    queryKey: ['customer-requests', selectedBranchId],
    queryFn: () => apiRequest<CustomerServiceRequest[]>(`/api/v1/customer-requests?branch_id=${selectedBranchId}`),
    refetchInterval: 15000,
  });

  const realtimeChannels = useMemo(
    () => [`branch.${selectedBranchId}.orders`, `branch.${selectedBranchId}.waiters`],
    [selectedBranchId]
  );

  useLocalRealtime({
    channels: realtimeChannels,
    onEvent: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-requests'] });
    },
    onReconnect: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-requests'] });
    },
  });

  const { data: floors = [] } = useQuery({
    queryKey: ['tables-floors', selectedBranchId],
    queryFn: () => apiRequest<RestaurantFloor[]>(`/api/v1/tables/floors?branch_id=${selectedBranchId}`),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-list'],
    queryFn: () => apiRequest<Product[]>('/api/v1/products'),
  });

  const availableProducts = useMemo(
    () => products.filter((p) => p.is_available && !p.is_sold_out),
    [products]
  );

  const selectedDraftProduct = useMemo(
    () => availableProducts.find((p) => p.id === Number(draftProductId)) ?? null,
    [availableProducts, draftProductId]
  );

  const branchTables = useMemo(() => floors.flatMap((f) => f.tables), [floors]);
  const pendingRequestCount = useMemo(
    () => serviceRequests.filter((r) => r.status === 'pending').length,
    [serviceRequests]
  );

  const selectedOrder = useMemo(
    () => orders.find((o) => o.uuid === selectedOrderUuid) ?? orders[0] ?? null,
    [orders, selectedOrderUuid]
  );

  const invalidateOrders = () => {
    void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
    void queryClient.invalidateQueries({ queryKey: ['tables-floors'] });
  };

  const handleSelectDraftProduct = (idStr: string) => {
    setDraftProductId(idStr);
    const prod = availableProducts.find((p) => p.id === Number(idStr));
    if (prod) {
      const defVar = prod.variations.find((v) => v.is_default) ?? prod.variations[0];
      setDraftVariationId(defVar ? String(defVar.id) : '');
      const defMods = prod.modifier_groups.flatMap((g) =>
        g.modifiers.filter((m) => m.is_default && m.is_available).map((m) => m.id)
      );
      setDraftModifierIds(defMods);
    } else {
      setDraftVariationId('');
      setDraftModifierIds([]);
    }
  };

  const addDraftItem = () => {
    const prod = selectedDraftProduct;
    if (!prod) return;

    for (const group of prod.modifier_groups) {
      if (!group.is_active) continue;
      const gIds = group.modifiers.map((m) => m.id);
      const count = draftModifierIds.filter((id) => gIds.includes(id)).length;
      const min = group.is_required ? Math.max(1, group.min_selections) : group.min_selections;
      if (count < min || count > group.max_selections) {
        setFeedback({
          type: 'error',
          message: `"${group.name}" requires between ${min} and ${group.max_selections} option(s).`,
        });
        return;
      }
    }

    const variation = prod.variations.find((v) => v.id === Number(draftVariationId)) ?? null;
    const base = variation ? variation.price : prod.base_price;
    const mods = prod.modifier_groups.flatMap((g) =>
      g.modifiers.filter((m) => draftModifierIds.includes(m.id))
    );
    const modSum = mods.reduce((s, m) => s + m.price_delta, 0);

    setDraftItems((prev) => [
      ...prev,
      {
        product_id: prod.id,
        product_name: prod.name,
        variation_id: variation?.id ?? null,
        variation_name: variation?.name ?? null,
        modifier_ids: [...draftModifierIds],
        modifier_summary: mods.map((m) => m.name).join(', '),
        quantity: Math.max(1, Number(draftQty) || 1),
        unit_estimate: base + modSum,
        notes: draftNote.trim(),
      },
    ]);
    setDraftProductId('');
    setDraftVariationId('');
    setDraftModifierIds([]);
    setDraftQty('1');
    setDraftNote('');
    setFeedback(null);
  };

  const createOrder = useMutation({
    mutationFn: () =>
      apiRequest<Order>('/api/v1/orders', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          order_type: orderForm.order_type,
          table_id: orderForm.order_type === 'dine_in' && orderForm.table_id ? Number(orderForm.table_id) : null,
          source: 'waiter',
          customer_name: orderForm.customer_name.trim() || undefined,
          customer_phone: orderForm.customer_phone.trim() || undefined,
          notes: orderForm.notes.trim() || undefined,
          items: draftItems.map((it) => ({
            product_id: it.product_id,
            variation_id: it.variation_id,
            quantity: it.quantity,
            modifier_ids: it.modifier_ids,
            notes: it.notes || undefined,
          })),
        }),
      }),
    onSuccess: (created) => {
      invalidateOrders();
      setSelectedOrderUuid(created.uuid);
      setShowCreateForm(false);
      setDraftItems([]);
      setOrderForm({ order_type: 'dine_in', table_id: '', customer_name: '', customer_phone: '', notes: '' });
      setFeedback({ type: 'success', message: `Order ${created.order_number} created and routed to kitchen stations.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to create order.' });
    },
  });

  const updateOrderStatus = useMutation({
    mutationFn: ({ uuid, status, reason }: { uuid: string; status: OrderStatus; reason?: string }) =>
      apiRequest<Order>(`/api/v1/orders/${uuid}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
      }),
    onSuccess: (updated) => {
      invalidateOrders();
      setCancelOrderPrompt(false);
      setCancelOrderReason('');
      setFeedback({ type: 'success', message: `Order ${updated.order_number} updated to ${STATUS_LABEL[updated.status]}.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update order status.' });
    },
  });

  const cancelOrderItem = useMutation({
    mutationFn: ({ uuid, itemId, reason }: { uuid: string; itemId: number; reason: string }) =>
      apiRequest<Order>(`/api/v1/orders/${uuid}/items/${itemId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: (updated) => {
      invalidateOrders();
      setCancelItemTarget(null);
      setCancelItemReason('');
      setFeedback({ type: 'success', message: `Item cancelled and ${updated.order_number} totals recalculated.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to cancel item.' });
    },
  });

  const resolveRequest = useMutation({
    mutationFn: ({ uuid, status }: { uuid: string; status: 'acknowledged' | 'resolved' }) =>
      apiRequest(`/api/v1/customer-requests/${uuid}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void refetchRequests();
      setFeedback({ type: 'success', message: 'Guest request updated.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update request.' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Orders & Table Requests</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Track live QR menu, dine-in, takeaway, and delivery orders with immutable financial snapshots and station tickets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {branches.length > 1 && (
            <Select
              aria-label="Filter orders by branch"
              value={String(selectedBranchId)}
              onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              className="w-48"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </Select>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refetchOrders();
              void refetchRequests();
            }}
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          {canCreate && (
            <Button variant="primary" size="sm" onClick={() => setShowCreateForm((v) => !v)}>
              <Plus className="h-4 w-4" />
              New Order
            </Button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-4 ${
            feedback.type === 'success'
              ? 'border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {showCreateForm && (
        <Card>
          <CardHeader>
            <CardTitle>Create Staff Order</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <Label htmlFor="ord-type">Order Channel</Label>
                <Select
                  id="ord-type"
                  value={orderForm.order_type}
                  onChange={(e) => setOrderForm((f) => ({ ...f, order_type: e.target.value as OrderType }))}
                >
                  <option value="dine_in">Dine-In</option>
                  <option value="takeaway">Takeaway</option>
                  <option value="delivery">Delivery</option>
                </Select>
              </div>
              {orderForm.order_type === 'dine_in' && (
                <div>
                  <Label htmlFor="ord-table">Table</Label>
                  <Select
                    id="ord-table"
                    value={orderForm.table_id}
                    onChange={(e) => setOrderForm((f) => ({ ...f, table_id: e.target.value }))}
                  >
                    <option value="">No table assigned</option>
                    {branchTables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.table_number} · {t.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div>
                <Label htmlFor="ord-cust">Customer Name</Label>
                <Input
                  id="ord-cust"
                  placeholder="Walk-in / Table Host"
                  value={orderForm.customer_name}
                  onChange={(e) => setOrderForm((f) => ({ ...f, customer_name: e.target.value }))}
                />
              </div>
              <div>
                <Label htmlFor="ord-note">Order Notes</Label>
                <Input
                  id="ord-note"
                  placeholder="Allergy or pacing instructions"
                  value={orderForm.notes}
                  onChange={(e) => setOrderForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Add Menu Items</p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div className="sm:col-span-2">
                  <Label htmlFor="draft-prod">Product</Label>
                  <Select
                    id="draft-prod"
                    value={draftProductId}
                    onChange={(e) => handleSelectDraftProduct(e.target.value)}
                  >
                    <option value="">Select menu item...</option>
                    {availableProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {formatCurrency(p.base_price, currencyCode)}
                      </option>
                    ))}
                  </Select>
                </div>
                {selectedDraftProduct && selectedDraftProduct.variations.length > 0 && (
                  <div>
                    <Label htmlFor="draft-var">Variation</Label>
                    <Select
                      id="draft-var"
                      value={draftVariationId}
                      onChange={(e) => setDraftVariationId(e.target.value)}
                    >
                      {selectedDraftProduct.variations.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({formatCurrency(v.price, currencyCode)})
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                <div>
                  <Label htmlFor="draft-qty">Qty</Label>
                  <Input
                    id="draft-qty"
                    type="number"
                    min={1}
                    max={99}
                    value={draftQty}
                    onChange={(e) => setDraftQty(e.target.value)}
                  />
                </div>
              </div>

              {selectedDraftProduct && selectedDraftProduct.modifier_groups.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {selectedDraftProduct.modifier_groups.map((g) => (
                    <div key={g.id} className="space-y-1.5">
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        {g.name} ({g.is_required ? 'Required' : 'Optional'}, max {g.max_selections})
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {g.modifiers.map((m) => {
                          const checked = draftModifierIds.includes(m.id);
                          return (
                            <label
                              key={m.id}
                              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setDraftModifierIds((prev) =>
                                    e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id)
                                  )
                                }
                              />
                              <span>{m.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1">
                  <Label htmlFor="draft-note">Item Note</Label>
                  <Input
                    id="draft-note"
                    placeholder="Optional preparation note"
                    value={draftNote}
                    onChange={(e) => setDraftNote(e.target.value)}
                  />
                </div>
                <Button variant="outline" disabled={!selectedDraftProduct} onClick={addDraftItem}>
                  <Plus className="h-4 w-4" />
                  Add Item
                </Button>
              </div>

              {draftItems.length > 0 && (
                <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
                  {draftItems.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs">
                      <span>
                        <span className="font-semibold tabular-nums">{it.quantity}x</span> {it.product_name}
                        {it.variation_name ? ` (${it.variation_name})` : ''}
                        {it.modifier_summary ? ` · ${it.modifier_summary}` : ''}
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="font-mono tabular-nums">
                          {formatCurrency(it.unit_estimate * it.quantity, currencyCode)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowCreateForm(false)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                disabled={draftItems.length === 0 || createOrder.isPending}
                onClick={() => createOrder.mutate()}
              >
                {createOrder.isPending ? 'Submitting...' : 'Submit Order to Kitchen'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('orders')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'orders'
              ? 'border-teal-600 text-teal-700 dark:text-teal-400'
              : 'border-transparent text-slate-600 dark:text-slate-400'
          }`}
        >
          <ClipboardList className="h-4 w-4" />
          <span>Live Orders ({orders.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('requests')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'requests'
              ? 'border-teal-600 text-teal-700 dark:text-teal-400'
              : 'border-transparent text-slate-600 dark:text-slate-400'
          }`}
        >
          <Bell className="h-4 w-4" />
          <span>Table Requests ({pendingRequestCount} pending)</span>
        </button>
      </div>

      {activeTab === 'orders' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              placeholder="Search order #, table, or customer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              {(['confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled'] as OrderStatus[]).map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABEL[st]}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by order type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="">All Order Types</option>
              <option value="dine_in">Dine-In</option>
              <option value="takeaway">Takeaway</option>
              <option value="delivery">Delivery</option>
            </Select>
          </div>

          {loadingOrders ? (
            <Card>
              <CardContent className="p-6 text-sm text-slate-500">Loading orders...</CardContent>
            </Card>
          ) : orders.length === 0 ? (
            <Card>
              <CardContent className="p-10 text-center space-y-2">
                <Utensils className="h-7 w-7 text-slate-400 mx-auto" />
                <p className="text-sm font-medium">No orders found matching these filters.</p>
                <p className="text-xs text-slate-500">
                  Orders placed by QR table guests or floor staff appear here with automatic station routing.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-2.5">
                {orders.map((order) => {
                  const active = selectedOrder?.uuid === order.uuid;
                  return (
                    <button
                      key={order.uuid}
                      type="button"
                      onClick={() => {
                        setSelectedOrderUuid(order.uuid);
                        setCancelOrderPrompt(false);
                        setCancelItemTarget(null);
                      }}
                      className={`w-full text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                        active
                          ? 'border-teal-600 bg-teal-50/40 dark:bg-teal-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-sm font-bold tabular-nums">{order.order_number}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {order.table ? `${order.table.table_number} · ` : ''}
                            {order.order_type.replace('_', '-').toUpperCase()} ·{' '}
                            {order.source === 'qr_menu' ? 'QR Guest' : 'Staff'}
                            {order.customer_name ? ` · ${order.customer_name}` : ''}
                          </p>
                        </div>
                        <span className="font-bold text-sm tabular-nums">
                          {formatCurrency(order.grand_total, order.currency_code)}
                        </span>
                      </div>

                      <div className="mt-3 flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <span className={`h-2 w-2 rounded-full ${STATUS_DOT[order.status]}`} />
                          <span>{STATUS_LABEL[order.status]}</span>
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {order.items.filter((i) => i.status !== 'cancelled').length} item(s) ·{' '}
                          {new Date(order.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedOrder && (
                <Card className="lg:col-span-7 h-fit">
                  <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <CardTitle className="font-mono text-lg tabular-nums">
                          {selectedOrder.order_number}
                        </CardTitle>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {selectedOrder.table ? `Table ${selectedOrder.table.table_number} · ` : ''}
                          {selectedOrder.customer_name || 'Guest'} ·{' '}
                          {new Date(selectedOrder.created_at).toLocaleString()}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                        <span className={`h-2 w-2 rounded-full ${STATUS_DOT[selectedOrder.status]}`} />
                        <span>{STATUS_LABEL[selectedOrder.status]}</span>
                      </span>
                    </div>
                  </CardHeader>

                  <CardContent className="p-6 space-y-5">
                    {canUpdate && selectedOrder.status !== 'completed' && selectedOrder.status !== 'cancelled' && (
                      <div className="flex flex-wrap items-center gap-2">
                        {NEXT_STATUS_ACTION[selectedOrder.status] && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={updateOrderStatus.isPending}
                            onClick={() =>
                              updateOrderStatus.mutate({
                                uuid: selectedOrder.uuid,
                                status: NEXT_STATUS_ACTION[selectedOrder.status]!.next,
                              })
                            }
                          >
                            {NEXT_STATUS_ACTION[selectedOrder.status]!.label}
                          </Button>
                        )}
                        {canCancel && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCancelOrderPrompt((v) => !v)}
                          >
                            Cancel Order
                          </Button>
                        )}
                      </div>
                    )}

                    {cancelOrderPrompt && (
                      <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 space-y-2">
                        <Label htmlFor="cancel-ord-reason">Cancellation Reason *</Label>
                        <div className="flex gap-2">
                          <Input
                            id="cancel-ord-reason"
                            placeholder="Guest requested cancellation..."
                            value={cancelOrderReason}
                            onChange={(e) => setCancelOrderReason(e.target.value)}
                          />
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={!cancelOrderReason.trim() || updateOrderStatus.isPending}
                            onClick={() =>
                              updateOrderStatus.mutate({
                                uuid: selectedOrder.uuid,
                                status: 'cancelled',
                                reason: cancelOrderReason.trim(),
                              })
                            }
                          >
                            Confirm Cancel
                          </Button>
                        </div>
                      </div>
                    )}

                    {selectedOrder.notes && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                        Order Note: {selectedOrder.notes}
                      </div>
                    )}

                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Immutable Order Line Items
                      </p>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {selectedOrder.items.map((item) => (
                          <div key={item.id} className="py-2.5 space-y-1.5">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className={item.status === 'cancelled' ? 'line-through text-slate-400' : 'font-medium'}>
                                  {item.quantity}x {item.product_name}
                                  {item.variation_name ? ` (${item.variation_name})` : ''}
                                </p>
                                <p className="text-slate-500 font-mono text-[11px]">
                                  SKU {item.product_sku} · {formatCurrency(item.unit_price, selectedOrder.currency_code)} base
                                </p>
                                {item.modifiers.length > 0 && (
                                  <p className="text-slate-500">
                                    Modifiers:{' '}
                                    {item.modifiers
                                      .map((m) =>
                                        m.price_delta > 0
                                          ? `${m.modifier_name} (+${formatCurrency(m.price_delta, selectedOrder.currency_code)})`
                                          : m.modifier_name
                                      )
                                      .join(', ')}
                                  </p>
                                )}
                                {item.notes && <p className="text-slate-400 italic">Note: {item.notes}</p>}
                                {item.cancellation_reason && (
                                  <p className="text-red-600">Cancelled: {item.cancellation_reason}</p>
                                )}
                              </div>

                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <span className="font-mono font-semibold tabular-nums">
                                  {item.status === 'cancelled'
                                    ? 'Voided'
                                    : formatCurrency(item.line_total, selectedOrder.currency_code)}
                                </span>
                                {canCancel &&
                                  item.status !== 'cancelled' &&
                                  selectedOrder.status !== 'completed' &&
                                  selectedOrder.status !== 'cancelled' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCancelItemTarget(item.id);
                                        setCancelItemReason('');
                                      }}
                                      className="text-[11px] text-red-600 hover:underline cursor-pointer"
                                    >
                                      Cancel Item
                                    </button>
                                  )}
                              </div>
                            </div>

                            {cancelItemTarget === item.id && (
                              <div className="flex gap-2 pt-1">
                                <Input
                                  placeholder="Reason to cancel item..."
                                  value={cancelItemReason}
                                  onChange={(e) => setCancelItemReason(e.target.value)}
                                />
                                <Button
                                  variant="destructive"
                                  size="sm"
                                  disabled={!cancelItemReason.trim() || cancelOrderItem.isPending}
                                  onClick={() =>
                                    cancelOrderItem.mutate({
                                      uuid: selectedOrder.uuid,
                                      itemId: item.id,
                                      reason: cancelItemReason.trim(),
                                    })
                                  }
                                >
                                  Void
                                </Button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    {selectedOrder.kitchen_tickets.length > 0 && (
                      <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
                        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Station Kitchen Tickets
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {selectedOrder.kitchen_tickets.map((kt) => (
                            <div
                              key={kt.uuid}
                              className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 text-xs flex items-center justify-between"
                            >
                              <div>
                                <p className="font-mono font-semibold tabular-nums">{kt.ticket_number}</p>
                                <p className="text-slate-500">{kt.station_name || 'Main Kitchen'}</p>
                              </div>
                              <span className="capitalize font-medium text-slate-700 dark:text-slate-300">
                                {kt.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="border-t border-slate-200 dark:border-slate-800 pt-4 text-xs space-y-1">
                      <div className="flex justify-between text-slate-500">
                        <span>Subtotal</span>
                        <span className="tabular-nums">
                          {formatCurrency(selectedOrder.subtotal, selectedOrder.currency_code)}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>Tax</span>
                        <span className="tabular-nums">
                          {formatCurrency(selectedOrder.tax_total, selectedOrder.currency_code)}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-500">
                        <span>Service Charge</span>
                        <span className="tabular-nums">
                          {formatCurrency(selectedOrder.service_charge_total, selectedOrder.currency_code)}
                        </span>
                      </div>
                      <div className="flex justify-between text-base font-bold pt-1">
                        <span>Grand Total</span>
                        <span className="tabular-nums">
                          {formatCurrency(selectedOrder.grand_total, selectedOrder.currency_code)}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            {serviceRequests.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No guest assistance or bill requests recorded for this branch.
              </div>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Table</th>
                    <th className="py-2.5 px-4 font-medium">Request</th>
                    <th className="py-2.5 px-4 font-medium">Time</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {serviceRequests.map((req) => (
                    <tr key={req.uuid}>
                      <td className="py-3 px-4 font-medium tabular-nums">
                        {req.table_number} · {req.table_name}
                      </td>
                      <td className="py-3 px-4">{REQUEST_LABEL[req.request_type] ?? req.request_type}</td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                        {new Date(req.created_at).toLocaleTimeString()}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize font-medium">{req.status}</td>
                      <td className="py-3 px-4 text-right space-x-2">
                        {canUpdate && req.status === 'pending' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => resolveRequest.mutate({ uuid: req.uuid, status: 'acknowledged' })}
                          >
                            Acknowledge
                          </Button>
                        )}
                        {canUpdate && req.status !== 'resolved' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => resolveRequest.mutate({ uuid: req.uuid, status: 'resolved' })}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Resolve
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
