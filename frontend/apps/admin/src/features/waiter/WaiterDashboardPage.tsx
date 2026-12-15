import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import { useLocalRealtime } from '@frontend/packages/realtime/index';
import type { Branch, TableStatus, WaiterOverviewResponse } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Select } from '@frontend/packages/ui/index';
import { formatCurrency } from '@frontend/packages/utilities/index';
import { Bell, CheckCircle2, ClipboardList, RefreshCw, Sparkles, Utensils } from 'lucide-react';

const TABLE_STATUS_TEXT: Record<TableStatus, { label: string; className: string }> = {
  available: { label: 'Available', className: 'text-green-700 dark:text-green-400' },
  occupied: { label: 'Occupied', className: 'text-amber-700 dark:text-amber-400' },
  bill_requested: { label: 'Bill Requested', className: 'text-red-700 dark:text-red-400 font-semibold' },
  cleaning: { label: 'Cleaning', className: 'text-slate-600 dark:text-slate-300' },
  reserved: { label: 'Reserved', className: 'text-teal-700 dark:text-teal-400' },
};

const REQUEST_LABEL: Record<string, string> = {
  waiter: 'Call Waiter',
  water: 'Refill Water',
  cutlery: 'Extra Cutlery',
  cleaning: 'Table Cleanup',
  bill: 'Request Bill',
  split_bill: 'Split Bill',
};

export function WaiterDashboardPage() {
  const { restaurant, user } = useAuth();
  const canUpdateOrders = useCan('orders.update');
  const canManageTables = useCan('tables.manage');
  const queryClient = useQueryClient();

  const branches: Branch[] = restaurant?.branches ?? [];
  const defaultBranchId = user?.default_branch_id ?? branches[0]?.id ?? 1;
  const currencyCode = restaurant?.currency_code ?? 'USD';

  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const {
    data: overview,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['waiter-overview', selectedBranchId],
    queryFn: () => apiRequest<WaiterOverviewResponse>(`/api/v1/waiter/overview?branch_id=${selectedBranchId}`),
    refetchInterval: 20000,
  });

  const channels = useMemo(
    () => [
      `branch.${selectedBranchId}.waiters`,
      `branch.${selectedBranchId}.orders`,
      `branch.${selectedBranchId}.tables`,
    ],
    [selectedBranchId]
  );

  const { connectionState } = useLocalRealtime({
    channels,
    onEvent: () => {
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
    },
    onReconnect: () => {
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
    },
  });

  const markServed = useMutation({
    mutationFn: (orderUuid: string) =>
      apiRequest(`/api/v1/waiter/orders/${orderUuid}/mark-served`, {
        method: 'POST',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['kds-tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      setFeedback({ type: 'success', message: 'Order marked served to table.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to mark order served.' });
    },
  });

  const updateRequest = useMutation({
    mutationFn: ({ uuid, status }: { uuid: string; status: 'acknowledged' | 'resolved' }) =>
      apiRequest(`/api/v1/customer-requests/${uuid}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-requests'] });
      setFeedback({ type: 'success', message: 'Guest table request updated.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update request.' });
    },
  });

  const updateTableStatus = useMutation({
    mutationFn: ({ id, status }: { id: number; status: TableStatus }) =>
      apiRequest(`/api/v1/tables/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['tables-floors'] });
      setFeedback({ type: 'success', message: 'Table status updated.' });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update table status.' });
    },
  });

  const readyOrders = overview?.ready_orders ?? [];
  const pendingRequests = overview?.pending_requests ?? [];
  const floors = overview?.floors ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Waiter & Floor Service</h1>
          <div className="text-sm text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-2 mt-0.5">
            <span>Ready pass pickup, guest service calls, and live floor table status</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <span
                className={`h-2 w-2 rounded-full ${
                  connectionState === 'connected'
                    ? 'bg-green-600'
                    : connectionState === 'reconnecting'
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              <span>
                {connectionState === 'connected'
                  ? 'Live Socket Connected'
                  : connectionState === 'reconnecting'
                    ? 'Reconnecting Socket'
                    : 'Socket Offline'}
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {branches.length > 1 && (
            <Select
              aria-label="Filter waiter floor by branch"
              value={String(selectedBranchId)}
              onChange={(e) => setSelectedBranchId(Number(e.target.value))}
              className="w-44"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </Select>
          )}
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Link
            to="/orders"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
          >
            <ClipboardList className="h-4 w-4" />
            Open Order Console
          </Link>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <CardTitle>Ready for Pickup ({readyOrders.length})</CardTitle>
              <Utensils className="h-4 w-4 text-slate-400" />
            </div>
          </CardHeader>
          <CardContent className="p-4">
            {isLoading ? (
              <p className="text-xs text-slate-500 py-4">Loading expo pass...</p>
            ) : readyOrders.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No orders are currently waiting at the kitchen pass.
              </p>
            ) : (
              <div className="space-y-3">
                {readyOrders.map((order) => (
                  <div
                    key={order.uuid}
                    className="rounded-lg border border-green-300 dark:border-green-800 p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <p className="font-mono text-sm font-bold tabular-nums">
                        {order.order_number} · {order.table ? `Table ${order.table.table_number}` : order.order_type}
                      </p>
                      <p className="text-xs text-slate-500">
                        {order.items
                          .filter((i) => i.status !== 'cancelled')
                          .map((i) => `${i.quantity}x ${i.product_name}`)
                          .join(', ')}
                      </p>
                    </div>
                    {canUpdateOrders && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={markServed.isPending}
                        onClick={() => markServed.mutate(order.uuid)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Served
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <CardTitle>Guest Table Requests ({pendingRequests.length})</CardTitle>
              <Bell className="h-4 w-4 text-slate-400" />
            </div>
          </CardHeader>
          <CardContent className="p-4">
            {pendingRequests.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No pending waiter calls or bill requests.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingRequests.map((req) => (
                  <div
                    key={req.uuid}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold">
                        Table {req.table_number} · {REQUEST_LABEL[req.request_type] ?? req.request_type}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {req.status === 'acknowledged' ? 'Acknowledged' : 'Pending'} ·{' '}
                        {new Date(req.created_at).toLocaleTimeString()}
                      </p>
                    </div>
                    {canUpdateOrders && (
                      <div className="flex items-center gap-2 shrink-0">
                        {req.status === 'pending' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => updateRequest.mutate({ uuid: req.uuid, status: 'acknowledged' })}
                          >
                            Acknowledge
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => updateRequest.mutate({ uuid: req.uuid, status: 'resolved' })}
                        >
                          Resolve
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-5">
        {floors.map((floor) => (
          <Card key={floor.id}>
            <CardHeader className="border-b border-slate-100 dark:border-slate-800">
              <CardTitle>{floor.name}</CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                {floor.tables.map((t) => {
                  const meta = TABLE_STATUS_TEXT[t.status] ?? TABLE_STATUS_TEXT.available;
                  return (
                    <div
                      key={t.uuid}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono font-bold text-sm tabular-nums">{t.table_number}</p>
                          <p className="text-xs text-slate-500">{t.name} · {t.capacity} seats</p>
                        </div>
                        <span className={`text-xs ${meta.className}`}>{meta.label}</span>
                      </div>

                      <div className="text-xs text-slate-500 flex items-center justify-between tabular-nums">
                        <span>{t.guest_count} guest(s) · {t.active_orders_count} order(s)</span>
                        {t.unpaid_total > 0 && (
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {formatCurrency(t.unpaid_total, currencyCode)}
                          </span>
                        )}
                      </div>

                      {canManageTables && t.status === 'cleaning' && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full"
                          onClick={() => updateTableStatus.mutate({ id: t.id, status: 'available' })}
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Mark Clean & Available
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
